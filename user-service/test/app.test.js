const test = require('node:test');
const assert = require('node:assert/strict');
const grpc = require('@grpc/grpc-js');
const { call, startServer, silentLogger } = require('@mikro/shared/testing');
const { userProto, userServiceOptions } = require('../src/app');

const INTERNAL = 'i'.repeat(32);

async function setup(t, repository) {
  const server = await startServer(t, userServiceOptions({ repository, logger: silentLogger, internalToken: INTERNAL }));
  const client = new userProto.UserService(server.address, grpc.credentials.createInsecure());
  t.after(() => client.close());
  return (request, options = { internalToken: INTERNAL }) => call(client, 'GetUser', request, options);
}

const users = {
  u1: { id: 'u1', name: 'Alice', email: 'alice@example.com' },
  u2: { id: 'u2', name: 'Bob', email: 'bob@example.com' },
};
const repository = { findById: async (id) => users[id] ?? null };

test('returns the requested user with every field filled in', async (t) => {
  const getUser = await setup(t, repository);
  const user = await getUser({ user_id: 'u2' });
  assert.equal(user.user_id, 'u2');
  assert.equal(user.name, 'Bob');
  assert.equal(user.email, 'bob@example.com');
});

test('looks up exactly the id that was sent', async (t) => {
  const asked = [];
  const getUser = await setup(t, { findById: async (id) => { asked.push(id); return null; } });
  await assert.rejects(getUser({ user_id: 'u999' }), { code: grpc.status.NOT_FOUND });
  assert.deepEqual(asked, ['u999']);
});

test('rejects an empty id without touching the database', async (t) => {
  const getUser = await setup(t, { findById: async () => assert.fail('must not query') });
  await assert.rejects(getUser({ user_id: '' }), { code: grpc.status.INVALID_ARGUMENT });
});

test('refuses callers without the internal token', async (t) => {
  const getUser = await setup(t, repository);
  await assert.rejects(getUser({ user_id: 'u1' }, {}), { code: grpc.status.UNAUTHENTICATED });
});

test('a database failure answers the caller, leaks nothing and the server keeps serving', async (t) => {
  let fail = true;
  const getUser = await setup(t, {
    findById: async (id) => {
      if (fail) throw new Error('mongo exploded at 10.0.0.1');
      return users[id];
    },
  });
  await assert.rejects(getUser({ user_id: 'u1' }), { code: grpc.status.INTERNAL, details: 'Internal server error' });
  fail = false;
  assert.equal((await getUser({ user_id: 'u1' })).name, 'Alice');
});
