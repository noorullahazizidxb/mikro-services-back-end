/** Helpers shared by the test suites. */
const grpc = require('@grpc/grpc-js');
const { createServer, createLogger, checkHealth } = require('./src');

const silentLogger = createLogger('test', { silent: true });

/**
 * @param {any} client
 * @param {string} method
 * @param {object} request
 * @param {{ token?: string, internalToken?: string, requestId?: string, deadlineMs?: number }} [options]
 * @returns {Promise<any>}
 */
function call(client, method, request, options = {}) {
  const { token, internalToken, requestId, deadlineMs = 3000 } = options;
  const metadata = new grpc.Metadata();
  if (token) metadata.set('authorization', `Bearer ${token}`);
  if (internalToken) metadata.set('x-internal-token', internalToken);
  if (requestId) metadata.set('x-request-id', requestId);
  return new Promise((resolve, reject) => {
    client[method](request, metadata, { deadline: Date.now() + deadlineMs }, (error, response) => {
      if (error) reject(error);
      else resolve(response);
    });
  });
}

async function startServer(t, options) {
  const server = createServer(options);
  const port = await server.listen(0, '127.0.0.1');
  server.setServing(true);
  t.after(() => server.shutdown());
  return Object.assign(server, { address: `127.0.0.1:${port}` });
}

module.exports = { call, startServer, checkHealth, silentLogger };
