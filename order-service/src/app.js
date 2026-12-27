const { z } = require('zod');
const {
  createInternalAuthenticator,
  idSchema,
  loadProto,
  pageSizeSchema,
  pageTokenSchema,
  parseRequest,
  protoPath,
  unary,
} = require('@mikro/shared');

const orderProto = loadProto(protoPath('order.proto')).order;
const getOrdersRequest = z.object({ userId: idSchema, pageSize: pageSizeSchema, pageToken: pageTokenSchema });

// The token is the last order id of the page. It only narrows the caller's own list, so it is not signed.
const toToken = (orderId) => Buffer.from(orderId).toString('base64url');
const fromToken = (token) => Buffer.from(token, 'base64url').toString();

/**
 * @param {{
 *   repository: {
 *     findByUser(userId: string, page?: import('./repository').Page): Promise<import('./repository').OrderRecord[]>,
 *   },
 *   logger: import('@mikro/shared').Logger,
 *   internalToken: string,
 * }} dependencies
 */
function orderServiceOptions({ repository, logger, internalToken }) {
  const authenticate = createInternalAuthenticator({ token: internalToken });

  return {
    service: orderProto.OrderService.service,
    implementation: {
      GetOrdersByUser: unary(
        async (request) => {
          const { userId, pageSize, pageToken } = parseRequest(getOrdersRequest, request);
          // One extra row says whether another page exists.
          const found = await repository.findByUser(userId, {
            after: fromToken(pageToken),
            limit: pageSize ? pageSize + 1 : undefined,
          });
          if (!pageSize || found.length <= pageSize) return { orders: found, nextPageToken: '' };
          const orders = found.slice(0, pageSize);
          return { orders, nextPageToken: toToken(orders[orders.length - 1].orderId) };
        },
        { service: 'order-service', logger, authenticate },
      ),
    },
  };
}

module.exports = { orderProto, orderServiceOptions };
