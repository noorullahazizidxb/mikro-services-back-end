/** Behaviour that protects the running services: lockout bounds, health, draining and signals. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const grpc = require('@grpc/grpc-js');
const shared = require('..');
const { call, startServer, silentLogger } = require('../testing');

const orderProto = shared.loadProto(shared.protoPath('order.proto')).order;
const SECRET = 's'.repeat(32);

const from = (host, token) => ({
  getPeer: () => `${host}:50000`,
  metadata: { get: () => (token ? [`Bearer ${token}`] : []) },
});
const good = () => shared.signToken({ sub: 'u1' }, SECRET);
const lockout = (limits) => {
  const authenticate = shared.createJwtAuthenticator({ secret: SECRET, maxFailures: 2, windowMs: 1000, ...limits });
  const attempt = (host, token) => {
    try {
      authenticate(/** @type {any} */ (from(host, token)));
      return grpc.status.OK;
    } catch (error) {
      return error.code;
    }
  };
  const fail = (host, times = 2) => { for (let i = 0; i < times; i += 1) attempt(host, 'bad'); };
  return { attempt, fail };
};

test('the lockout ends when its window has passed', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { attempt, fail } = lockout();
  fail('10.0.0.1');
  assert.equal(attempt('10.0.0.1', good()), grpc.status.RESOURCE_EXHAUSTED);
  t.mock.timers.tick(1001);
  assert.equal(attempt('10.0.0.1', good()), grpc.status.OK);
});

test('one address being locked out does not affect another', () => {
  const { attempt, fail } = lockout();
  fail('10.0.0.1');
  assert.equal(attempt('10.0.0.2', good()), grpc.status.OK);
});

test('the list of failing addresses is bounded, dropping the oldest', () => {
  const { attempt, fail } = lockout({ maxPeers: 2 });
  fail('10.0.0.1');
  fail('10.0.0.2');
  fail('10.0.0.3');
  assert.equal(attempt('10.0.0.1', good()), grpc.status.OK);
  assert.equal(attempt('10.0.0.3', good()), grpc.status.RESOURCE_EXHAUSTED);
});

test('health follows the MongoDB connection', async () => {
  const connection = Object.assign(new EventEmitter(), { host: 'db', name: 'users' });
  const changes = [];
  await shared.connectMongo(/** @type {any} */ ({ connection, connect: async () => {} }), 'mongodb://db/users', {
    logger: silentLogger,
    onChange: (connected) => changes.push(connected),
  });
  connection.emit('disconnected');
  connection.emit('reconnected');
  assert.deepEqual(changes, [false, true]);
});

async function orderServer(t, handler) {
  const server = await startServer(t, {
    service: orderProto.OrderService.service,
    implementation: { GetOrdersByUser: handler },
  });
  const client = new orderProto.OrderService(server.address, grpc.credentials.createInsecure());
  t.after(() => client.close());
  return { server, client };
}

test('shutdown lets a request that is in flight finish', async (t) => {
  let release;
  let started;
  const received = new Promise((resolve) => { started = resolve; });
  const { server, client } = await orderServer(t, (_call, callback) => {
    release = () => callback(null, { orders: [] });
    started();
  });
  const pending = call(client, 'GetOrdersByUser', { userId: 'u1' });
  await received;
  const closed = server.shutdown(5000);
  setTimeout(release, 50);
  assert.deepEqual((await pending).orders, []);
  await closed;
});

test('a request larger than 64 KB is refused', async (t) => {
  const { client } = await orderServer(t, (_call, callback) => callback(null, { orders: [] }));
  await assert.rejects(call(client, 'GetOrdersByUser', { userId: 'a'.repeat(70_000) }), {
    code: grpc.status.RESOURCE_EXHAUSTED,
  });
});

// Windows cannot deliver SIGTERM to a child process, so the child raises it itself.
for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`${signal} stops the service and exits 0`, () => {
    const script = `
      const { run } = require(${JSON.stringify(require.resolve('..'))});
      run('probe', async () => {
        setTimeout(() => process.emit('${signal}', '${signal}'), 20);
        setInterval(() => {}, 1000);
        return async () => { process.stdout.write('stopped cleanly'); };
      });`;
    const child = spawnSync(process.execPath, ['-e', script], { cwd: __dirname, encoding: 'utf8', timeout: 10_000 });
    assert.match(child.stdout, /stopped cleanly/);
    assert.equal(child.status, 0);
  });
}

test('an uncaught exception is logged as JSON without secrets, and ends the process', () => {
  const script = `
    const { run } = require(${JSON.stringify(require.resolve('..'))});
    run('probe', async () => {
      setTimeout(() => { throw new Error('cannot reach mongodb://admin:hunter2@db/users'); }, 20);
      return async () => {};
    });`;
  const child = spawnSync(process.execPath, ['-e', script], { cwd: __dirname, encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 1);
  assert.doesNotMatch(child.stdout + child.stderr, /hunter2/);
  const line = JSON.parse(child.stdout.trim().split('\n').at(-1));
  assert.equal(line.message, 'uncaught exception');
  assert.match(line.error.message, /cannot reach/);
});
