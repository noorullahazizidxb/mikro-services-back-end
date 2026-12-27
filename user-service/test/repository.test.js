/** Runs against a real MongoDB. Set MONGO_TEST_URI to enable. */
const test = require('node:test');
const assert = require('node:assert/strict');
const grpc = require('@grpc/grpc-js');
const mongoose = require('mongoose');
const { call, startServer, silentLogger } = require('@mikro/shared/testing');
const User = require('../src/user.model');
const { userRepository } = require('../src/repository');
const { seedUsers } = require('../src/seed-data');
const { userProto, userServiceOptions } = require('../src/app');

const uri = process.env.MONGO_TEST_URI;
const INTERNAL = 'i'.repeat(32);

test('users against MongoDB', { skip: !uri && 'MONGO_TEST_URI not set' }, async (t) => {
  await mongoose.connect(uri, { dbName: `users_test_${process.pid}` });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await User.init();
  await seedUsers();

  await t.test('GetUser over gRPC returns exactly the requested user', async (t) => {
    const server = await startServer(t, userServiceOptions({ repository: userRepository, logger: silentLogger, internalToken: INTERNAL }));
    const client = new userProto.UserService(server.address, grpc.credentials.createInsecure());
    t.after(() => client.close());
    const getUser = (user_id) => call(client, 'GetUser', { user_id }, { internalToken: INTERNAL });
    const bob = await getUser('u2');
    assert.deepEqual([bob.user_id, bob.name], ['u2', 'Bob']);
    await assert.rejects(getUser('u999'), { code: grpc.status.NOT_FOUND });
    await assert.rejects(getUser(''), { code: grpc.status.INVALID_ARGUMENT });
  });

  await t.test('a missing id never matches a document', async () => {
    assert.equal(await userRepository.findById(undefined), null);
    assert.equal(await userRepository.findById(''), null);
  });

  await t.test('seeding adds what is missing and keeps everything else', async () => {
    await User.create({ userId: 'u3', name: 'Carol' });
    await User.updateOne({ userId: 'u1' }, { name: 'Renamed' });
    await seedUsers();
    await seedUsers();
    assert.equal(await User.countDocuments(), 3);
    assert.equal((await userRepository.findById('u1')).name, 'Renamed');
  });

  await t.test('seeding with reset replaces the collection with the fixtures', async () => {
    await seedUsers({ reset: true });
    assert.deepEqual((await User.find().sort({ userId: 1 }).lean()).map((u) => u.name), ['Alice', 'Bob']);
  });

  await t.test('seeding works on a database that still has the old user_id index', async () => {
    await User.collection.deleteMany({});
    await User.collection.createIndex({ user_id: 1 }, { unique: true, name: 'user_id_1' });
    await seedUsers();
    assert.equal(await User.countDocuments(), 2);
  });
});
