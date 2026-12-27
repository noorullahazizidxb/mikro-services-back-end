const test = require('node:test');
const assert = require('node:assert/strict');
const grpc = require('@grpc/grpc-js');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const shared = require('..');
const { call, startServer, checkHealth, silentLogger } = require('../testing');

const orderProto = shared.loadProto(shared.protoPath('order.proto')).order;
const SECRET = 's'.repeat(32);
const INTERNAL = 'i'.repeat(32);

async function setup(t, { authenticate, handler, logger = silentLogger } = {}) {
  const server = await startServer(t, {
    service: orderProto.OrderService.service,
    implementation: {
      GetOrdersByUser: shared.unary(handler || (async () => ({ orders: [] })), {
        service: 'test-service', logger, authenticate,
      }),
    },
  });
  const client = new orderProto.OrderService(server.address, grpc.credentials.createInsecure());
  t.after(() => client.close());
  const get = (options) => call(client, 'GetOrdersByUser', { userId: 'u1' }, options);
  return { server, get };
}

const jwtSetup = (t, options = {}) => setup(t, { authenticate: shared.createJwtAuthenticator({ secret: SECRET, ...options }) });

test('accepts a valid token and exposes who is calling', async (t) => {
  let principal;
  const { get } = await setup(t, {
    authenticate: shared.createJwtAuthenticator({ secret: SECRET }),
    handler: async (_request, context) => { principal = context.principal; return {}; },
  });
  await get({ token: shared.signToken({ sub: 'u1', role: 'admin' }, SECRET) });
  assert.deepEqual(principal, { sub: 'u1', role: 'admin' });
});

const badTokens = {
  missing: undefined,
  garbage: 'not-a-jwt',
  'signed with another secret': jwt.sign({ sub: 'u1' }, 'z'.repeat(32), { expiresIn: 60 }),
  expired: jwt.sign({ sub: 'u1', exp: Math.floor(Date.now() / 1000) - 10 }, SECRET),
  'without exp': jwt.sign({ sub: 'u1' }, SECRET),
  'without sub': jwt.sign({ role: 'admin' }, SECRET, { expiresIn: 60 }),
  'using another algorithm': jwt.sign({ sub: 'u1' }, SECRET, { algorithm: 'HS512', expiresIn: 60 }),
  unsigned: jwt.sign({ sub: 'u1' }, '', { algorithm: 'none', expiresIn: 60 }),
};

for (const [name, token] of Object.entries(badTokens)) {
  test(`rejects a token that is ${name}`, async (t) => {
    const { get } = await jwtSetup(t);
    await assert.rejects(get({ token }), { code: grpc.status.UNAUTHENTICATED });
  });
}

test('the internal authenticator only accepts the exact x-internal-token', async (t) => {
  const { get } = await setup(t, { authenticate: shared.createInternalAuthenticator({ token: INTERNAL }) });
  await assert.doesNotReject(get({ internalToken: INTERNAL }));
  for (const options of [{}, { internalToken: 'w'.repeat(32) }, { token: INTERNAL }]) {
    await assert.rejects(get(options), { code: grpc.status.UNAUTHENTICATED });
  }
});

test('authenticators cannot be built without a secret', () => {
  assert.throws(() => shared.createJwtAuthenticator({ secret: undefined }), /secret/i);
  assert.throws(() => shared.createInternalAuthenticator({ token: '' }), /token/i);
});

test('locks a peer out after repeated failed attempts, even with a good token', async (t) => {
  const { get } = await jwtSetup(t, { maxFailures: 3 });
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(get({ token: 'bad' }), { code: grpc.status.UNAUTHENTICATED });
  }
  await assert.rejects(get({ token: shared.signToken({ sub: 'u1' }, SECRET) }), { code: grpc.status.RESOURCE_EXHAUSTED });
});

test('a token that only expired is refused but does not count towards the lockout', async (t) => {
  const { get } = await jwtSetup(t, { maxFailures: 3 });
  const expired = jwt.sign({ sub: 'u1', exp: Math.floor(Date.now() / 1000) - 10 }, SECRET);
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(get({ token: expired }), { code: grpc.status.UNAUTHENTICATED });
  }
  await assert.doesNotReject(get({ token: shared.signToken({ sub: 'u1' }, SECRET) }));
});

/** The response headers and final status of one call, as a client sees them. */
function exchange(client, requestId) {
  const metadata = new grpc.Metadata();
  if (requestId) metadata.set('x-request-id', requestId);
  return new Promise((resolve) => {
    let headers;
    const pending = client.GetOrdersByUser({ userId: 'u1' }, metadata, { deadline: Date.now() + 3000 }, () => {});
    pending.on('metadata', (received) => { headers = received; });
    pending.on('status', (status) => resolve({ headers, status }));
  });
}

test('tells the caller the request id, on success and on failure', async (t) => {
  let fail = false;
  const { server } = await setup(t, {
    handler: async () => {
      if (fail) throw new shared.AppError(grpc.status.NOT_FOUND, 'User not found');
      return {};
    },
  });
  const client = new orderProto.OrderService(server.address, grpc.credentials.createInsecure());
  t.after(() => client.close());

  assert.deepEqual((await exchange(client, 'req-9')).headers.get('x-request-id'), ['req-9']);
  fail = true;
  const failed = await exchange(client);
  assert.equal(failed.status.code, grpc.status.NOT_FOUND);
  assert.match(String(failed.status.metadata.get('x-request-id')[0]), /^[0-9a-f-]{36}$/);
});

test('the access line names the authenticated caller', async (t) => {
  const lines = [];
  const logger = { ...silentLogger, info: (message, meta) => lines.push({ message, ...meta }) };
  const { get } = await setup(t, { logger, authenticate: shared.createJwtAuthenticator({ secret: SECRET }) });
  await get({ token: shared.signToken({ sub: 'ops', role: 'admin' }, SECRET) });
  assert.equal(lines[0].caller, 'ops');
});

test('passes application errors through with their gRPC code', async (t) => {
  const { get } = await setup(t, {
    handler: async () => { throw new shared.AppError(grpc.status.NOT_FOUND, 'User not found'); },
  });
  await assert.rejects(get(), { code: grpc.status.NOT_FOUND, details: 'User not found' });
});

test('hides the message of unexpected errors', async (t) => {
  const { get } = await setup(t, { handler: async () => { throw new Error('password=hunter2'); } });
  await assert.rejects(get(), { code: grpc.status.INTERNAL, details: 'Internal server error' });
});

test('reports a database that cannot be reached as UNAVAILABLE', async (t) => {
  const { get } = await setup(t, {
    handler: async () => { throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1'), { name: 'MongooseServerSelectionError' }); },
  });
  await assert.rejects(get(), { code: grpc.status.UNAVAILABLE, details: 'Database unavailable' });
});

test('writes one access line per request with service, method, code and duration', async (t) => {
  const lines = [];
  const logger = { ...silentLogger, info: (message, meta) => lines.push({ message, ...meta }) };
  const { get } = await setup(t, { logger });
  await get({ requestId: 'req-7' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].service, 'test-service');
  assert.equal(lines[0].method, '/order.OrderService/GetOrdersByUser');
  assert.equal(lines[0].code, 'OK');
  assert.equal(lines[0].requestId, 'req-7');
  assert.equal(typeof lines[0].durationMs, 'number');
});

test('validation failures are INVALID_ARGUMENT and name the field', () => {
  assert.throws(
    () => shared.parseRequest(z.object({ userId: shared.idSchema }), { userId: '' }),
    (error) => error.code === grpc.status.INVALID_ARGUMENT && /userId/.test(error.message),
  );
});

test('ids accept existing formats and reject oversized or odd input', () => {
  for (const ok of ['u1', '507f1f77bcf86cd799439011', '0b06e64d-49e2-47e3-819b-f2d0e59bcc07', 'a_b']) {
    assert.equal(shared.idSchema.parse(ok), ok);
  }
  for (const bad of ['', '   ', 'a'.repeat(65), 'a'.repeat(10_000), 'a b', 'a.b', '{"$ne":null}']) {
    assert.equal(shared.idSchema.safeParse(bad).success, false, bad.slice(0, 20));
  }
});

test('health reports the current status without credentials', async (t) => {
  const { server } = await jwtSetup(t);
  assert.equal(await checkHealth(server.address), 'SERVING');
  server.setServing(false);
  assert.equal(await checkHealth(server.address), 'NOT_SERVING');
});

test('listening on a port that is taken rejects instead of failing silently', async (t) => {
  const { server } = await setup(t);
  const port = Number(server.address.split(':')[1]);
  const second = shared.createServer({ service: orderProto.OrderService.service, implementation: {} });
  t.after(() => second.shutdown());
  await assert.rejects(second.listen(port, '127.0.0.1'));
});
