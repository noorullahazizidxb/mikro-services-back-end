const { readFileSync } = require('node:fs');
const { z } = require('zod');

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const baseEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
});

const port = (fallback) => z.coerce.number().int().min(0).max(65535).default(fallback);

/** Secrets have no default: a service without one does not start. */
const secret = z.string({ error: 'is required' }).min(32, 'must be at least 32 characters');

/**
 * Parses the flags of a seed script. Deleting is opt-in and never allowed in production.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 */
function seedOptions(argv, env) {
  const unknown = argv.filter((argument) => argument !== '--reset');
  if (unknown.length) throw new ConfigError(`Unknown argument: ${unknown.join(' ')}`);
  const reset = argv.includes('--reset');
  if (reset && env.NODE_ENV === 'production') throw new ConfigError('--reset is refused when NODE_ENV=production');
  return { reset };
}

const LOCAL_HOSTS = new Set(['localhost', 'mongo', '::1']);

/** @param {string} host */
const isLocalHost = (host) => LOCAL_HOSTS.has(host) || /^127(\.\d{1,3}){3}$/.test(host);

/**
 * Seeding writes test fixtures, and a reset deletes data. Both are refused unless every host in the
 * connection string is this machine or the Compose database. There is no override. Messages never
 * include the connection string.
 * @param {string} uri
 */
function assertLocalDatabase(uri) {
  const match = /^mongodb:\/\/(?:[^/?@]*@)?([^/?]+)/.exec(uri);
  const hostOf = (entry) => {
    const bracketed = /^\[(.*)\](?::\d+)?$/.exec(entry);
    return bracketed ? bracketed[1] : entry.replace(/:\d+$/, '');
  };
  const hosts = match ? match[1].split(',').map(hostOf) : [];
  if (!hosts.length || !hosts.every(isLocalHost)) {
    throw new ConfigError('Seeding is only allowed against a local database (localhost, 127.x.x.x, ::1 or the Compose service "mongo")');
  }
}

/**
 * Reads the server certificate and key. Neither set means no TLS; one without the other is a mistake.
 * @param {string | undefined} certFile
 * @param {string | undefined} keyFile
 */
function loadTls(certFile, keyFile) {
  if (!certFile && !keyFile) return undefined;
  if (!certFile || !keyFile) {
    throw new ConfigError(`Invalid configuration. ${certFile ? 'TLS_KEY_FILE' : 'TLS_CERT_FILE'}: is required for TLS`);
  }
  return { cert: readFileSync(certFile), key: readFileSync(keyFile) };
}

/**
 * Validates environment variables. Error messages name keys and never include values.
 * @template {z.ZodType} S
 * @param {S} schema
 * @param {Record<string, string | undefined>} [env]
 * @returns {z.output<S>}
 */
function loadConfig(schema, env = process.env) {
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = schema.safeParse(present);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new ConfigError(`Invalid configuration. ${problems.join('; ')}`);
}

module.exports = { baseEnv, port, secret, seedOptions, assertLocalDatabase, loadTls, loadConfig, ConfigError };
