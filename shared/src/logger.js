const { createLogger: createWinstonLogger, format, transports } = require('winston');

const SECRET_KEY = /uri|password|token|authorization|secret/i;
const URI_CREDENTIALS = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s"']*@/gi;

/** Makes a value safe to log: errors become objects, secrets and URI passwords are removed. */
function scrub(value, seen = new WeakSet()) {
  if (typeof value === 'string') return value.replace(URI_CREDENTIALS, '$1***@');
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (value instanceof Error) {
    const { name, message, stack, cause } = value;
    return scrub({ name, message, stack, cause }, seen);
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? '***' : scrub(item, seen)]),
  );
}

const redact = format((info) => {
  for (const key of Object.keys(info)) info[key] = SECRET_KEY.test(key) ? '***' : scrub(info[key]);
  return info;
});

/**
 * @param {string} service
 * @param {{ level?: string, silent?: boolean, stream?: NodeJS.WritableStream }} [options]
 */
function createLogger(service, { level = 'info', silent = false, stream } = {}) {
  return createWinstonLogger({
    level,
    silent,
    defaultMeta: { service },
    format: format.combine(redact(), format.timestamp(), format.json()),
    transports: [stream ? new transports.Stream({ stream }) : new transports.Console()],
  });
}

/** @typedef {ReturnType<typeof createLogger>} Logger */

module.exports = { createLogger };
