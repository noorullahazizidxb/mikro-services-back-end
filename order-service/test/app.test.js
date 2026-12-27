const test = require('node:test');
const assert = require('node:assert/strict');
const grpc = require('@grpc/grpc-js');
const { call, startServer, silentLogger } = require('@mikro/shared/testing');
const { orderProto, orderServiceOptions } = require('../src/app');

const INTERNAL = 'i'.repeat(32);

async function setup(t, repository) {
  const server = await startServer(t, orderServiceOptions({ repository, logger: silentLogger, internalToken: INTERNAL }));
  const client = new orderProto.OrderService(server.address, grpc.credentials.createInsecure());
  t.after(() => client.close());
  return (request, options = { internalToken: INTERNAL }) => call(client, 'GetOrdersByUser', request, options);
}

const order = { orderId: 'o1', userId: 'u1', product: 'Laptop', quantity: 1, price: 1000 };

test('returns the orders of the requested user', async (t) => {
  const getOrders = await setup(t, { findByUser: async (id) => (id === 'u1' ? [order] : []) });
  assert.deepEqual((await getOrders({ userId: 'u1' })).orders, [order]);
  assert.deepEqual((await getOrders({ userId: 'u2' })).orders, []);
});

test('rejects a malformed id without touching the database', async (t) => {
  const getOrders = await setup(t, { findByUser: async () => assert.fail('must not query') });
  for (const userId of ['', 'has space', 'a'.repeat(10_000)]) {
    await assert.rejects(getOrders({ userId }), { code: grpc.status.INVALID_ARGUMENT });
  }
});

test('refuses callers without the internal token', async (t) => {
  const getOrders = await setup(t, { findByUser: async () => [order] });
  await assert.rejects(getOrders({ userId: 'u1' }, {}), { code: grpc.status.UNAUTHENTICATED });
});

const three = ['o1', 'o2', 'o3'].map((orderId) => ({ ...order, orderId }));
/** The repository contract: ordered by orderId, strictly after `after`, at most `limit`. */
const paged = {
  findByUser: async (_id, { after, limit } = {}) => three.filter((o) => !after || o.orderId > after).slice(0, limit),
};
const ids = (response) => response.orders.map((o) => o.orderId);

test('without a page size every order comes back, as before', async (t) => {
  const getOrders = await setup(t, paged);
  const response = await getOrders({ userId: 'u1' });
  assert.deepEqual(ids(response), ['o1', 'o2', 'o3']);
  assert.equal(response.nextPageToken, '');
});

test('pages through the orders until the token is empty', async (t) => {
  const getOrders = await setup(t, paged);
  const first = await getOrders({ userId: 'u1', pageSize: 2 });
  assert.deepEqual(ids(first), ['o1', 'o2']);
  assert.notEqual(first.nextPageToken, '');
  const second = await getOrders({ userId: 'u1', pageSize: 2, pageToken: first.nextPageToken });
  assert.deepEqual(ids(second), ['o3']);
  assert.equal(second.nextPageToken, '');
  assert.equal((await getOrders({ userId: 'u1', pageSize: 3 })).nextPageToken, '');
});

test('refuses a negative page size and a token it did not issue', async (t) => {
  const getOrders = await setup(t, { findByUser: async () => assert.fail('must not query') });
  for (const page of [{ pageSize: -1 }, { pageToken: 'not base64!' }, { pageToken: 'a'.repeat(2000) }]) {
    await assert.rejects(getOrders({ userId: 'u1', ...page }), { code: grpc.status.INVALID_ARGUMENT });
  }
});

test('never asks the database for more than one page of 500', async (t) => {
  const limits = [];
  const getOrders = await setup(t, { findByUser: async (_id, { limit }) => { limits.push(limit); return []; } });
  await getOrders({ userId: 'u1', pageSize: 1_000_000 });
  assert.deepEqual(limits, [501]);
});
