/** @type {import('amqplib').ConfirmChannel | undefined} */
let channel;

/** @param {import('amqplib').ConfirmChannel | undefined} next */
function initPublisher(next) {
  channel = next;
}

/** Resolves once the broker has taken the message. No RPC creates users yet, so nothing calls this. */
async function publishUserCreated(user) {
  if (!channel) throw new Error('RabbitMQ publisher is not connected');
  const queue = 'user_created';
  await channel.assertQueue(queue, { durable: true });
  channel.sendToQueue(queue, Buffer.from(JSON.stringify(user)), { persistent: true, contentType: 'application/json' });
  await channel.waitForConfirms();
}

module.exports = { initPublisher, publishUserCreated };
