const { createLogger } = require('./logger');

/**
 * Process lifecycle for a service: loads `.env`, starts, and stops cleanly on SIGINT/SIGTERM.
 * @param {string} name
 * @param {(logger: import('./logger').Logger) => Promise<() => Promise<void>>} start resolves to a stop function
 */
async function run(name, start) {
  require('dotenv').config({ quiet: true });
  const logger = createLogger(name, {
    level: ['error', 'warn', 'info', 'debug'].includes(process.env.LOG_LEVEL ?? '') ? process.env.LOG_LEVEL : 'info',
  });

  // Either leaves the process in an unknown state: log it through the scrubbing logger and exit.
  for (const [event, message] of [['unhandledRejection', 'unhandled rejection'], ['uncaughtException', 'uncaught exception']]) {
    process.on(event, (error) => {
      logger.error(message, { error });
      process.exit(1);
    });
  }

  // Registered before start-up so that a signal during a slow connect still ends the process cleanly.
  /** @type {(() => Promise<void>) | undefined} */
  let stop;
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
      if (stopping) return;
      stopping = true;
      logger.info('shutting down', { signal });
      try {
        await stop?.();
        process.exit(0);
      } catch (error) {
        logger.error('shutdown failed', { error });
        process.exit(1);
      }
    });
  }

  try {
    stop = await start(logger);
  } catch (error) {
    logger.error('failed to start', { error });
    process.exit(1);
  }
}

module.exports = { run };
