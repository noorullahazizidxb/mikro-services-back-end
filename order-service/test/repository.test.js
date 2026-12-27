/** Runs against a real MongoDB. Set MONGO_TEST_URI to enable. */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Order = require('../src/order.model');
const { orderRepository } = require('../src/repository');
const { seedOrders } = require('../src/seed-data');

const uri = process.env.MONGO_TEST_URI;

test('orders against MongoDB', { skip: !uri && 'MONGO_TEST_URI not set' }, async (t) => {
  await mongoose.connect(uri, { dbName: `orders_test_${process.pid}` });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Order.init();
  await Order.create({ orderId: 'keep', userId: 'u9', product: 'Desk', quantity: 1, price: 10 });
  await seedOrders();
  await seedOrders();

  await t.test('returns only that user, in a stable order, as plain fields', async () => {
    assert.deepEqual(await orderRepository.findByUser('u1'), [
      { orderId: 'o1', userId: 'u1', product: 'Laptop', quantity: 1, price: 1000 },
      { orderId: 'o2', userId: 'u1', product: 'Mouse', quantity: 2, price: 50 },
    ]);
  });

  await t.test('continues after an order id and stops at the limit', async () => {
    const ids = async (options) => (await orderRepository.findByUser('u1', options)).map((o) => o.orderId);
    assert.deepEqual(await ids({ limit: 1 }), ['o1']);
    assert.deepEqual(await ids({ after: 'o1', limit: 5 }), ['o2']);
    assert.deepEqual(await ids({ after: 'o2' }), []);
  });

  await t.test('uses the userId index', async () => {
    const plan = await Order.find({ userId: 'u1' }).sort({ orderId: 1 }).explain('queryPlanner');
    // By name: the unique orderId index could also serve the sort, by scanning every user's orders.
    assert.match(JSON.stringify(plan), /"indexName":"userId_1_orderId_1"/);
  });

  await t.test('returns nothing for a missing id', async () => {
    assert.deepEqual(await orderRepository.findByUser(undefined), []);
  });

  await t.test('rejects impossible quantities and prices', async () => {
    const base = { userId: 'u1', product: 'x', quantity: 1, price: 1 };
    for (const [orderId, bad] of [['b1', { price: -1 }], ['b2', { quantity: 0 }], ['b3', { quantity: 1.5 }]]) {
      await assert.rejects(Order.create({ ...base, ...bad, orderId }), { name: 'ValidationError' });
    }
  });

  await t.test('seeding never removes existing orders unless reset', async () => {
    assert.equal(await Order.countDocuments(), 4);
    await seedOrders({ reset: true });
    assert.equal(await Order.countDocuments(), 3);
  });
});
