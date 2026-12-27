const amqplib = require('amqplib');
const { initPublisher } = require('./publisher');

const MAX_RETRY_MS = 30_000;
const dial = (uri) => amqplib.connect(uri, { timeout: 10_000 });

/**
 * Keeps one broker connection open in the background, retrying with exponential backoff.
 * @param {string} uri
 * @param {{
 *   logger: import('@mikro/shared').Logger,
 *   retryMs?: number,
 *   connect?: (uri: string) => Promise<any>,
 *   onChannel?: (channel: any) => void,
 * }} options
 */
function connectRabbitMQ(uri, { logger, retryMs = 1000, connect = dial, onChannel = initPublisher }) {
  let connection;
  let timer;
  let closing = false;
  let delay = retryMs;

  const retry = () => {
    if (closing) return;
    timer = setTimeout(open, delay);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  };

  async function open() {
    let candidate;
    try {
      candidate = await connect(uri);
      if (closing) {
        await candidate.close();
        return;
      }
      // Without a listener an 'error' event would crash the process; 'close' follows it.
      candidate.on('error', (error) => logger.warn('RabbitMQ connection error', { error }));
      candidate.once('close', () => {
        connection = undefined;
        onChannel(undefined);
        if (!closing) logger.warn('RabbitMQ connection closed, reconnecting');
        retry();
      });
      connection = candidate;
      const channel = await candidate.createConfirmChannel();
      channel.on('error', (error) => logger.warn('RabbitMQ channel error', { error }));
      // A closed channel is recovered by reconnecting.
      channel.once('close', () => {
        if (!closing && connection === candidate) candidate.close().catch(() => {});
      });
      onChannel(channel);
      delay = retryMs;
      logger.info('Connected to RabbitMQ');
    } catch (error) {
      logger.warn('RabbitMQ unavailable', { error, retryInMs: delay });
      // Once connected, only the 'close' handler retries, so there is never a second loop. A
      // connection that failed without closing (no channel) is closed here to get there.
      if (candidate) await candidate.close().catch(() => {});
      else retry();
    }
  }

  open();

  return {
    async close() {
      closing = true;
      clearTimeout(timer);
      await connection?.close().catch(() => {});
    },
  };
}

module.exports = { connectRabbitMQ };
