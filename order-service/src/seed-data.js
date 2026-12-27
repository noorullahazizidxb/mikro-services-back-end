const Order = require('./order.model');

const mockOrders = [
  { orderId: 'o1', userId: 'u1', product: 'Laptop', quantity: 1, price: 1000 },
  { orderId: 'o2', userId: 'u1', product: 'Mouse', quantity: 2, price: 50 },
  { orderId: 'o3', userId: 'u2', product: 'Keyboard', quantity: 1, price: 100 },
];

/** Inserts the mock orders that are missing. With `reset`, deletes every order first. */
async function seedOrders({ reset = false } = {}) {
  if (reset) await Order.deleteMany({});
  const result = await Order.bulkWrite(
    mockOrders.map((order) => ({
      updateOne: { filter: { orderId: order.orderId }, update: { $setOnInsert: order }, upsert: true },
    })),
  );
  return result.upsertedCount;
}

module.exports = { seedOrders };
