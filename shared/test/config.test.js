const test = require('node:test');
const assert = require('node:assert/strict');
const { z } = require('zod');
const { loadConfig, baseEnv, port, secret, seedOptions, assertLocalDatabase, ConfigError } = require('..');

const schema = baseEnv.extend({ PORT: port(4800), MONGO_URI: z.string().min(1) });

test('applies defaults and coerces numbers', () => {
  const config = loadConfig(schema, { MONGO_URI: 'mongodb://db/x', PORT: '4801' });
  assert.equal(config.PORT, 4801);
  assert.equal(config.LOG_LEVEL, 'info');
});

test('treats empty strings as unset', () => {
  assert.equal(loadConfig(schema, { MONGO_URI: 'm', PORT: '' }).PORT, 4800);
});

test('names every invalid key without printing values', () => {
  assert.throws(
    () => loadConfig(schema, { PORT: 'super-secret-value' }),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /PORT/);
      assert.match(error.message, /MONGO_URI/);
      assert.doesNotMatch(error.message, /super-secret-value/);
      return true;
    },
  );
});

test('secrets are required, at least 32 characters, with no fallback', () => {
  const withSecret = baseEnv.extend({ JWT_SECRET: secret });
  assert.throws(() => loadConfig(withSecret, {}), /JWT_SECRET/);
  assert.throws(() => loadConfig(withSecret, { JWT_SECRET: 'short' }), /JWT_SECRET/);
  assert.equal(loadConfig(withSecret, { JWT_SECRET: 'x'.repeat(32) }).JWT_SECRET.length, 32);
});

test('a reset is refused in production and off by default', () => {
  assert.deepEqual(seedOptions([], {}), { reset: false });
  assert.deepEqual(seedOptions(['--reset'], {}), { reset: true });
  assert.throws(() => seedOptions(['--reset'], { NODE_ENV: 'production' }), /production/);
  assert.throws(() => seedOptions(['--rest'], {}), /Unknown argument/);
});

test('seeding is only allowed against a local development database', () => {
  for (const uri of [
    'mongodb://127.0.0.1:27019/users',
    'mongodb://localhost/users',
    'mongodb://mongo:27017/users',
    'mongodb://u:p@[::1]:27017/users',
    'mongodb://localhost:27017,127.0.0.1:27018/users',
  ]) {
    assert.doesNotThrow(() => assertLocalDatabase(uri), uri);
  }
  for (const uri of [
    'mongodb://db.example.com/users',
    'mongodb://u:hunter2@10.0.0.5:27017/users',
    'mongodb+srv://u:hunter2@cluster0.abc.mongodb.net/users',
    'mongodb://localhost,db.example.com/users',
    'mongodb://localhost.example.com/users',
    // From a container this is the machine's own MongoDB, which may hold real data.
    'mongodb://host.docker.internal:27017/users',
    'not a uri',
  ]) {
    assert.throws(() => assertLocalDatabase(uri), (error) => error instanceof ConfigError && !/hunter2|example\.com|10\.0\.0\.5/.test(error.message), uri);
  }
});
