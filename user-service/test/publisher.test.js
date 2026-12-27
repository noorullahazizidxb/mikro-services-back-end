const test = require('node:test');
const assert = require('node:assert/strict');
const { initPublisher, publishUserCreated } = require('../src/publisher');

test('publishing without a connection fails with a clear error', async () => {
  initPublisher(undefined);
  await assert.rejects(publishUserCreated({ userId: 'u1' }), /not connected/);
});

test('publishes a persistent message and waits for the broker to confirm', async () => {
  const events = [];
  initPublisher({
    assertQueue: async (name, options) => events.push(['queue', name, options.durable]),
    sendToQueue: (name, body, options) => events.push(['send', name, JSON.parse(String(body)).userId, options.persistent]),
    waitForConfirms: async () => events.push(['confirmed']),
  });
  await publishUserCreated({ userId: 'u1' });
  assert.deepEqual(events, [['queue', 'user_created', true], ['send', 'user_created', 'u1', true], ['confirmed']]);
});
