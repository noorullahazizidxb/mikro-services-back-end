const { randomUUID } = require('node:crypto');
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { HealthImplementation } = require('grpc-health-check');
const { toStatus } = require('./errors');

const MAX_REQUEST_BYTES = 64 * 1024;

/** Absolute path of a contract in the repository's proto directory. */
const protoPath = (name) => path.join(__dirname, '../../proto', name);

/**
 * Loads a contract with the same options everywhere, so field names match the .proto file.
 * @returns {any} the package tree; its shape comes from the .proto file
 */
function loadProto(file) {
  return grpc.loadPackageDefinition(
    protoLoader.loadSync(file, { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true }),
  );
}

function requestIdOf(call) {
  const given = String(call.metadata.get('x-request-id')[0] ?? '');
  return /^[A-Za-z0-9._-]{1,128}$/.test(given) ? given : randomUUID();
}

/**
 * Wraps an async handler: authentication, error mapping and one access line per request.
 * The callback is always answered.
 * @param {(request: any, context: {
 *   requestId: string,
 *   call: import('@grpc/grpc-js').ServerUnaryCall<any, any>,
 *   principal: any,
 * }) => Promise<object>} handler
 * @param {{
 *   service: string,
 *   logger: import('./logger').Logger,
 *   authenticate?: (call: import('@grpc/grpc-js').ServerUnaryCall<any, any>) => unknown,
 * }} options
 * @returns {import('@grpc/grpc-js').handleUnaryCall<any, any>}
 */
function unary(handler, { service, logger, authenticate }) {
  return async (call, callback) => {
    const started = process.hrtime.bigint();
    const requestId = requestIdOf(call);
    const header = new grpc.Metadata();
    header.set('x-request-id', requestId);
    let principal;
    const access = (code) => ({
      service,
      method: call.getPath(),
      code: grpc.status[code],
      requestId,
      caller: principal?.sub,
      durationMs: Number(process.hrtime.bigint() - started) / 1e6,
    });
    try {
      principal = authenticate?.(call);
      call.sendMetadata(header);
      const response = await handler(call.request, { requestId, call, principal });
      logger.info('request', access(grpc.status.OK));
      callback(null, response);
    } catch (error) {
      const { code, details } = toStatus(error);
      if (code === grpc.status.INTERNAL || code === grpc.status.UNAVAILABLE) {
        logger.error('request', { ...access(code), error });
      } else {
        logger.warn('request', { ...access(code), reason: details });
      }
      // The id is repeated in the trailers, which a failed authentication only has.
      callback({ code, details, metadata: header });
    }
  };
}

/**
 * A gRPC server exposing one service plus the standard `grpc.health.v1.Health` service.
 * @param {{
 *   service: import('@grpc/grpc-js').ServiceDefinition,
 *   implementation: import('@grpc/grpc-js').UntypedServiceImplementation,
 *   tls?: { cert: Buffer, key: Buffer },
 * }} options without `tls` the traffic is not encrypted
 */
function createServer({ service, implementation, tls }) {
  const credentials = tls
    ? grpc.ServerCredentials.createSsl(null, [{ cert_chain: tls.cert, private_key: tls.key }])
    : grpc.ServerCredentials.createInsecure();
  const server = new grpc.Server({ 'grpc.max_receive_message_length': MAX_REQUEST_BYTES });
  const health = new HealthImplementation({ '': 'NOT_SERVING' });
  server.addService(service, implementation);
  health.addToServer(server);

  const setServing = (serving) => health.setStatus('', serving ? 'SERVING' : 'NOT_SERVING');

  return {
    setServing,
    /** @returns {Promise<number>} the bound port */
    listen(port, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        server.bindAsync(`${host}:${port}`, credentials, (error, bound) => {
          if (error) reject(error);
          else resolve(bound);
        });
      });
    },
    /** Lets in-flight requests finish, then closes whatever is left after the grace period. */
    shutdown(graceMs = 10_000) {
      setServing(false);
      return new Promise((resolve) => {
        const timer = setTimeout(() => server.forceShutdown(), graceMs);
        server.tryShutdown(() => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
    },
  };
}

module.exports = { protoPath, loadProto, unary, createServer };
