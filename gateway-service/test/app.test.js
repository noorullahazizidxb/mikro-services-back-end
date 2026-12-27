const test = require('node:test');
const assert = require('node:assert/strict');
const grpc = require('@grpc/grpc-js');
const { signToken } = require('@mikro/shared');
const { call, startServer, silentLogger } = require('@mikro/shared/testing');
const { gatewayServiceOptions, createClients, monitorUpstreams } = require('../src/app');
const { userProto, userServiceOptions } = require('../../user-service/src/app');
const { orderProto, orderServiceOptions } = require('../../order-service/src/app');

const JWT_SECRET = 'j'.repeat(32);
const INTERNAL = 'i'.repeat(32);
const order = (orderId, userId) => ({ orderId, userId, product: 'Laptop', quantity: 1, price: 1000 });
const people = { u1: 'Alice', u2: 'Bob', u3: 'Carol' };
const users = {
  findById: async (id) => (people[id] ? { id, name: people[id], email: `${id}@example.com` } : null),
};
const allOrders = [order('o1', 'u1'), order('o2', 'u1'), order('o3', 'u2')];
const orders = {
  findByUser: async (id, { after, limit } = {}) =>
    allOrders.filter((o) => o.userId === id && (!after || o.orderId > after)).slice(0, limit),
};

const as = (sub, role) => ({ token: signToken({ sub, role }, JWT_SECRET) });

/** Runs the three real services against each other over loopback. */
async function stack(t, options = {}) {
  const { userLogger = silentLogger, orderLogger = silentLogger, gatewayLogger = silentLogger } = options;
  const user = await startServer(t, userServiceOptions({ repository: users, logger: userLogger, internalToken: INTERNAL }));
  const orderAddress =
    options.orderAddress ??
    (await startServer(
      t,
      options.orderServer ??
        orderServiceOptions({ repository: options.orderRepository ?? orders, logger: orderLogger, internalToken: INTERNAL }),
    )).address;
  const clients = createClients({ userHost: user.address, orderHost: orderAddress });
  t.after(() => clients.close());
  const gateway = await startServer(
    t,
    gatewayServiceOptions({
      clients,
      logger: gatewayLogger,
      jwtSecret: JWT_SECRET,
      internalToken: options.internalToken ?? INTERNAL,
      timeoutMs: options.timeoutMs ?? 1000,
    }),
  );
  const client = new userProto.UserService(gateway.address, grpc.credentials.createInsecure());
  t.after(() => client.close());
  const getUser = (user_id, callOptions = as(user_id)) => call(client, 'GetUser', { user_id }, callOptions);
  const getPage = (user_id, page) => call(client, 'GetUser', { user_id, ...page }, as(user_id));
  return { getUser, getPage, client };
}

test('gives each user their own record and orders', async (t) => {
  const { getUser } = await stack(t);
  const alice = await getUser('u1');
  assert.equal(alice.name, 'Alice');
  assert.deepEqual(alice.orders.map((o) => o.orderId), ['o1', 'o2']);
  const bob = await getUser('u2');
  assert.equal(bob.name, 'Bob');
  assert.deepEqual(bob.orders.map((o) => o.orderId), ['o3']);
  assert.deepEqual((await getUser('u3')).orders, []);
});

test('pages the orders through the gateway', async (t) => {
  const { getPage, getUser } = await stack(t);
  const first = await getPage('u1', { orders_page_size: 1 });
  assert.equal(first.name, 'Alice');
  assert.deepEqual(first.orders.map((o) => o.orderId), ['o1']);
  const second = await getPage('u1', { orders_page_size: 1, orders_page_token: first.next_orders_page_token });
  assert.deepEqual(second.orders.map((o) => o.orderId), ['o2']);
  assert.equal(second.next_orders_page_token, '');
  assert.equal((await getUser('u1')).next_orders_page_token, '');
  await assert.rejects(getPage('u1', { orders_page_size: -1 }), { code: grpc.status.INVALID_ARGUMENT });
});

test('a user cannot read another user', async (t) => {
  const { getUser } = await stack(t);
  await assert.rejects(getUser('u2', as('u1')), { code: grpc.status.PERMISSION_DENIED });
  await assert.rejects(getUser('nobody', as('u1')), { code: grpc.status.PERMISSION_DENIED });
});

test('an admin can read anyone and learns when a user does not exist', async (t) => {
  const { getUser } = await stack(t);
  assert.equal((await getUser('u2', as('ops', 'admin'))).name, 'Bob');
  await assert.rejects(getUser('u999', as('ops', 'admin')), { code: grpc.status.NOT_FOUND, details: 'User not found' });
});

test('requires a token from clients; the internal token is not one', async (t) => {
  const { getUser } = await stack(t);
  await assert.rejects(getUser('u1', {}), { code: grpc.status.UNAUTHENTICATED });
  await assert.rejects(getUser('u1', { internalToken: INTERNAL }), { code: grpc.status.UNAUTHENTICATED });
});

test('validates the id itself', async (t) => {
  const { getUser } = await stack(t);
  await assert.rejects(getUser('', as('u1')), { code: grpc.status.INVALID_ARGUMENT });
});

test('a wrong internal token is our fault, so the client sees INTERNAL', async (t) => {
  const { getUser } = await stack(t, { internalToken: 'z'.repeat(32) });
  await assert.rejects(getUser('u1'), { code: grpc.status.INTERNAL, details: 'Internal server error' });
});

test('an unreachable service is UNAVAILABLE without internal addresses', async (t) => {
  const { getUser } = await stack(t, { orderAddress: '127.0.0.1:1' });
  await assert.rejects(getUser('u1'), { code: grpc.status.UNAVAILABLE, details: 'Upstream unavailable' });
});

test('a service that does not answer is cut off by the deadline', async (t) => {
  const slow = { findByUser: () => new Promise((resolve) => setTimeout(resolve, 600, [])) };
  const { getUser } = await stack(t, { orderRepository: slow, timeoutMs: 150 });
  const started = Date.now();
  await assert.rejects(getUser('u1'), { code: grpc.status.UNAVAILABLE, details: 'Upstream unavailable' });
  assert.ok(Date.now() - started < 500);
});

/** An order service that never answers and reports how its calls were ended. */
function silentOrderService() {
  let received;
  let cancelled;
  const state = {
    received: new Promise((resolve) => { received = resolve; }),
    cancelled: new Promise((resolve) => { cancelled = resolve; }),
    options: {
      service: orderProto.OrderService.service,
      implementation: {
        GetOrdersByUser: (call) => {
          call.on('cancelled', () => cancelled(true));
          received(Number(call.getDeadline()));
        },
      },
    },
  };
  return state;
}

test('passes the client deadline on when it is shorter than the gateway timeout', async (t) => {
  const upstream = silentOrderService();
  const { getUser } = await stack(t, { orderServer: upstream.options, timeoutMs: 30_000 });
  const before = Date.now();
  const pending = getUser('u1', { ...as('u1'), deadlineMs: 400 });
  assert.ok((await upstream.received) - before < 1000);
  await assert.rejects(pending, { code: grpc.status.DEADLINE_EXCEEDED });
});

test('cancels the upstream call when the client cancels', async (t) => {
  const upstream = silentOrderService();
  const { client } = await stack(t, { orderServer: upstream.options, timeoutMs: 30_000 });
  const metadata = new grpc.Metadata();
  metadata.set('authorization', `Bearer ${as('u1').token}`);
  const pending = client.GetUser({ user_id: 'u1' }, metadata, () => {});
  await upstream.received;
  pending.cancel();
  assert.equal(await upstream.cancelled, true);
});

test('a failed upstream call is logged with its cause under one request id', async (t) => {
  const entries = [];
  const record = (message, meta) => entries.push({ message, ...meta });
  const logger = { ...silentLogger, info: record, warn: record, error: record };
  const failing = { findByUser: async () => { throw new Error('disk on fire'); } };
  const { getUser } = await stack(t, { orderRepository: failing, orderLogger: logger, gatewayLogger: logger });
  await assert.rejects(getUser('u1', { ...as('u1'), requestId: 'req-42' }), { code: grpc.status.INTERNAL });
  const [fromOrder, fromGateway] = entries;
  assert.equal(fromOrder.service, 'order-service');
  assert.equal(fromOrder.requestId, 'req-42');
  assert.match(fromOrder.error.message, /disk on fire/);
  assert.equal(fromGateway.service, 'gateway-service');
  assert.equal(fromGateway.requestId, 'req-42');
  assert.match(fromGateway.error.message, /GetOrdersByUser/);
});

test('gateway health follows the upstream services', async (t) => {
  const user = await startServer(t, userServiceOptions({ repository: users, logger: silentLogger, internalToken: INTERNAL }));
  const orderServer = await startServer(t, orderServiceOptions({ repository: orders, logger: silentLogger, internalToken: INTERNAL }));
  const seen = [];
  let notify = () => {};
  const next = () => new Promise((resolve) => { notify = resolve; });
  const first = next();
  const stop = monitorUpstreams({
    addresses: [user.address, orderServer.address],
    intervalMs: 20,
    onChange: (serving) => { seen.push(serving); notify(); },
  });
  t.after(stop);
  await first;
  const down = next();
  orderServer.setServing(false);
  await down;
  const up = next();
  orderServer.setServing(true);
  await up;
  assert.deepEqual(seen, [true, false, true]);
});

/** A logger that keeps the gateway's access lines. */
function recorder() {
  const lines = [];
  let written;
  const first = new Promise((resolve) => { written = resolve; });
  const keep = (level) => (_message, meta) => { lines.push({ level, ...meta }); written(); };
  return { lines, first, logger: { ...silentLogger, info: keep('info'), warn: keep('warn'), error: keep('error') } };
}

test('a client that cancels is not logged as a server error', async (t) => {
  const upstream = silentOrderService();
  const { lines, first, logger } = recorder();
  const { client } = await stack(t, { orderServer: upstream.options, gatewayLogger: logger, timeoutMs: 30_000 });
  const metadata = new grpc.Metadata();
  metadata.set('authorization', `Bearer ${as('u1').token}`);
  const pending = client.GetUser({ user_id: 'u1' }, metadata, () => {});
  await upstream.received;
  pending.cancel();
  await first;
  assert.equal(lines[0].level, 'warn');
  assert.equal(lines[0].code, 'CANCELLED');
});

test('a client deadline that runs out is not logged as an outage', async (t) => {
  const upstream = silentOrderService();
  const { lines, first, logger } = recorder();
  const { getUser } = await stack(t, { orderServer: upstream.options, gatewayLogger: logger, timeoutMs: 30_000 });
  await assert.rejects(getUser('u1', { ...as('u1'), deadlineMs: 300 }), { code: grpc.status.DEADLINE_EXCEEDED });
  await first;
  assert.equal(lines[0].level, 'warn');
  assert.match(lines[0].code, /^(CANCELLED|DEADLINE_EXCEEDED)$/);
});
