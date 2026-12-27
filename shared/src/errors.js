const grpc = require('@grpc/grpc-js');

/** An expected failure whose code and message are safe to send to the caller. */
class AppError extends Error {
  /**
   * @param {import('@grpc/grpc-js').status} code
   * @param {string} message
   * @param {{ cause?: unknown }} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}

const DATABASE_UNREACHABLE = new Set([
  'MongooseServerSelectionError',
  'MongoServerSelectionError',
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoNotConnectedError',
  'MongoTopologyClosedError',
]);

/** Anything unexpected is reported as INTERNAL with no detail. */
function toStatus(error) {
  if (error instanceof AppError) return { code: error.code, details: error.message };
  if (DATABASE_UNREACHABLE.has(error?.name)) return { code: grpc.status.UNAVAILABLE, details: 'Database unavailable' };
  return { code: grpc.status.INTERNAL, details: 'Internal server error' };
}

module.exports = { AppError, toStatus };
