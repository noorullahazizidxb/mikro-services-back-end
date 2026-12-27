/**
 * Connects the service's own Mongoose instance and reports connection changes.
 * @param {typeof import('mongoose')} mongoose
 * @param {string} uri
 * @param {{ logger: import('./logger').Logger, onChange: (connected: boolean) => void }} options
 */
async function connectMongo(mongoose, uri, { logger, onChange }) {
  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
    onChange(false);
  });
  mongoose.connection.on('reconnected', () => {
    logger.info('MongoDB reconnected');
    onChange(true);
  });
  // Queries give up after 3 s when the database is gone, so callers are answered quickly.
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  // Host and database only: the URI may hold a password.
  logger.info('Connected to MongoDB', { host: mongoose.connection.host, database: mongoose.connection.name });
}

module.exports = { connectMongo };
