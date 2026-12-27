const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { silentLogger } = require('@mikro/shared/testing');
const { connectRabbitMQ } = require('../src/rabbitmq');

function fakeConnection() {
  const connection = Object.assign(new EventEmitter(), {
    closed: false,
    async createConfirmChannel() { return Object.assign(new EventEmitter(), { name: 'channel' }); },
    async close() { connection.closed = true; connection.emit('close'); },
  });
  return connection;
}

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 20));

test('keeps retrying until the broker is reachable, then reconnects after a drop', async (t) => {
  const connections = [];
  let attempts = 0;
  const events = new EventEmitter();
  const handed = [];
  const broker = connectRabbitMQ('amqp://mq', {
    logger: silentLogger,
    retryMs: 1,
    connect: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('ECONNREFUSED');
      connections.push(fakeConnection());
      return connections.at(-1);
    },
    onChannel: (channel) => {
      handed.push(channel?.name);
      if (channel) events.emit('channel');
    },
  });
  t.after(() => broker.close());

  await once(events, 'channel');
  assert.equal(attempts, 3);

  const reconnected = once(events, 'channel');
  connections[0].emit('error', new Error('reset'));
  connections[0].emit('close');
  await reconnected;
  assert.equal(connections.length, 2);
  // The publisher loses the old channel before it gets the new one.
  assert.deepEqual(handed, ['channel', undefined, 'channel']);
});

test('close() stops retrying and closes the open connection', async () => {
  const connection = fakeConnection();
  let attempts = 0;
  const broker = connectRabbitMQ('amqp://mq', {
    logger: silentLogger,
    retryMs: 1,
    connect: async () => { attempts += 1; return connection; },
  });
  await nextTurn();
  await broker.close();
  await nextTurn();
  assert.equal(connection.closed, true);
  assert.equal(attempts, 1);
});

test('close() does not wait out a pending retry', async () => {
  const broker = connectRabbitMQ('amqp://mq', {
    logger: silentLogger,
    retryMs: 60_000,
    connect: async () => { throw new Error('down'); },
  });
  await nextTurn();
  await broker.close();
});

test('a connection lost while its channel is opening leaves one retry loop, not two', async () => {
  const connections = [];
  const open = new Set();
  const broker = connectRabbitMQ('amqp://mq', {
    logger: silentLogger,
    retryMs: 1,
    connect: async () => {
      const connection = fakeConnection();
      connection.on('close', () => open.delete(connection));
      // The first connection drops under the pending channel, as amqplib reports it.
      if (connections.length === 0) {
        connection.createConfirmChannel = async () => {
          connection.emit('close');
          throw new Error('Connection closed');
        };
      }
      connections.push(connection);
      open.add(connection);
      return connection;
    },
  });
  await nextTurn();
  assert.equal(connections.length, 2);
  await broker.close();
  assert.equal(open.size, 0);
});

test('waits longer after each failed attempt, up to 30 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delays = [];
  const logger = { ...silentLogger, warn: (_message, meta) => delays.push(meta.retryInMs) };
  const broker = connectRabbitMQ('amqp://mq', { logger, connect: async () => { throw new Error('down'); } });
  for (let i = 0; i < 7; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(30_000);
  }
  await broker.close();
  assert.deepEqual(delays.slice(0, 7), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
});
