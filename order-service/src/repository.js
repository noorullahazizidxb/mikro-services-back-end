const Order = require('./order.model');

/** @typedef {{ orderId: string, userId: string, product: string, quantity: number, price: number }} OrderRecord */

/** @typedef {{ after?: string, limit?: number }} Page */

const orderRepository = {
  /**
   * Orders by orderId, starting after `after`.
   * @param {string} userId
   * @param {Page} [page]
   * @returns {Promise<OrderRecord[]>}
   */
  async findByUser(userId, { after, limit } = {}) {
    // An undefined filter value would match arbitrary documents.
    if (typeof userId !== 'string' || userId === '') return [];
    const filter = after ? { userId, orderId: { $gt: after } } : { userId };
    const query = Order.find(filter, { _id: 0, orderId: 1, userId: 1, product: 1, quantity: 1, price: 1 })
      .sort({ orderId: 1 })
      .lean();
    return limit ? query.limit(limit) : query;
  },
};

module.exports = { orderRepository };
