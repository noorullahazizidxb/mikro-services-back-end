const grpc = require('@grpc/grpc-js');
const { z } = require('zod');
const {
  AppError,
  checkHealth,
  createJwtAuthenticator,
  idSchema,
  loadProto,
  pageSizeSchema,
  pageTokenSchema,
  parseRequest,
  protoPath,
  unary,
} = require('@mikro/shared');

const userProto = loadProto(protoPath('user.proto')).user;
const orderProto = loadProto(protoPath('order.proto')).order;
const getUserRequest = z.object({
  user_id: idSchema,
  orders_page_size: pageSizeSchema,
  orders_page_token: pageTokenSchema,
});

// The default backoff grows to two minutes; a restarted service must be picked up much sooner.
const channelOptions = { 'grpc.initial_reconnect_backoff_ms': 500, 'grpc.max_reconnect_backoff_ms': 3000 };

function createClients({ userHost, orderHost }) {
  const credentials = grpc.credentials.createInsecure();
  const user = new userProto.UserService(userHost, credentials, channelOptions);
  const order = new orderProto.OrderService(orderHost, credentials, channelOptions);
  return {
    user,
    order,
    close() {
      user.close();
      order.close();
    },
  };
}

/** Only errors about the caller's own request are passed on; the rest stay internal. */
function toClientError(method, error) {
  const cause = new Error(`${method} failed with ${grpc.status[error.code]}: ${error.details}`);
  switch (error.code) {
    case grpc.status.NOT_FOUND:
    case grpc.status.INVALID_ARGUMENT:
      return new AppError(error.code, error.details, { cause });
    case grpc.status.UNAVAILABLE:
    case grpc.status.DEADLINE_EXCEEDED:
      return new AppError(grpc.status.UNAVAILABLE, 'Upstream unavailable', { cause });
    default:
      return cause;
  }
}

/**
 * @param {{
 *   clients: ReturnType<typeof createClients>,
 *   logger: import('@mikro/shared').Logger,
 *   jwtSecret: string,
 *   internalToken: string,
 *   timeoutMs?: number,
 * }} dependencies
 */
function gatewayServiceOptions({ clients, logger, jwtSecret, internalToken, timeoutMs = 3000 }) {
  const authenticate = createJwtAuthenticator({ secret: jwtSecret });

  /** Makes one upstream call that shares the request's deadline and is cancelled with it. */
  function callUpstream(client, method, request, { requestId, call, deadline, clientSetDeadline }) {
    const metadata = new grpc.Metadata();
    metadata.set('x-request-id', requestId);
    metadata.set('x-internal-token', internalToken);
    return new Promise((resolve, reject) => {
      if (call.cancelled) {
        reject(new AppError(grpc.status.CANCELLED, 'Cancelled by the client'));
        return;
      }
      const cancel = () => upstream.cancel();
      const upstream = client[method](request, metadata, { deadline }, (error, response) => {
        call.removeListener('cancelled', cancel);
        if (!error) resolve(response);
        // A caller giving up is not a failure of ours or of the upstream service.
        else if (call.cancelled) reject(new AppError(grpc.status.CANCELLED, 'Cancelled by the client'));
        else if (error.code === grpc.status.DEADLINE_EXCEEDED && clientSetDeadline) {
          reject(new AppError(grpc.status.DEADLINE_EXCEEDED, 'Deadline exceeded'));
        } else reject(toClientError(method, error));
      });
      call.once('cancelled', cancel);
    });
  }

  return {
    service: userProto.UserService.service,
    implementation: {
      GetUser: unary(
        async (request, { requestId, call, principal }) => {
          const { user_id, orders_page_size, orders_page_token } = parseRequest(getUserRequest, request);
          // Checked before any lookup, so a caller learns nothing about other users.
          if (principal.sub !== user_id && principal.role !== 'admin') {
            throw new AppError(grpc.status.PERMISSION_DENIED, 'Not allowed to read this user');
          }
          // One budget for the whole request, never longer than the client is willing to wait.
          const ours = Date.now() + timeoutMs;
          const theirs = Number(call.getDeadline());
          const context = { requestId, call, deadline: Math.min(ours, theirs), clientSetDeadline: theirs < ours };
          const user = await callUpstream(clients.user, 'GetUser', { user_id }, context);
          const page = { userId: user_id, pageSize: orders_page_size, pageToken: orders_page_token };
          const { orders, nextPageToken } = await callUpstream(clients.order, 'GetOrdersByUser', page, context);
          return { ...user, orders, next_orders_page_token: nextPageToken };
        },
        { service: 'gateway-service', logger, authenticate },
      ),
    },
  };
}

/**
 * Polls the upstream health services and reports when "all are serving" changes.
 * @param {{ addresses: string[], onChange: (serving: boolean) => void, intervalMs?: number }} options
 * @returns {() => void} stops polling
 */
function monitorUpstreams({ addresses, onChange, intervalMs = 5000 }) {
  let last;
  let timer;
  let stopped = false;

  async function poll() {
    const statuses = await Promise.all(addresses.map((address) => checkHealth(address).catch(() => 'NOT_SERVING')));
    if (stopped) return;
    const serving = statuses.every((status) => status === 'SERVING');
    if (serving !== last) {
      last = serving;
      onChange(serving);
    }
    timer = setTimeout(poll, intervalMs);
  }

  poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = { createClients, gatewayServiceOptions, monitorUpstreams };
