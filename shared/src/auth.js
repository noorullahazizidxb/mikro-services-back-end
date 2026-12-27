const { createHash, timingSafeEqual } = require('node:crypto');
const grpc = require('@grpc/grpc-js');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { AppError } = require('./errors');

/** @typedef {import('@grpc/grpc-js').ServerUnaryCall<any, any>} Call */
/** @typedef {{ sub: string, role?: string }} Principal */

const claims = z.object({ sub: z.string().min(1), role: z.string().optional(), exp: z.number() });
const digest = (value) => createHash('sha256').update(value).digest();

/** Counts failed attempts per peer within a fixed window. */
function createFailureLimiter({ maxFailures, windowMs, maxPeers = 10_000 }) {
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const peers = new Map();

  const current = (peer) => {
    const entry = peers.get(peer);
    if (entry && entry.resetAt > Date.now()) return entry;
    peers.delete(peer);
    return undefined;
  };

  return {
    isBlocked: (peer) => (current(peer)?.count ?? 0) >= maxFailures,
    recordFailure(peer) {
      const entry = current(peer);
      if (entry) {
        entry.count += 1;
        return;
      }
      // Bounded memory: drop the oldest entry when full.
      if (peers.size >= maxPeers) peers.delete(/** @type {string} */ (peers.keys().next().value));
      peers.set(peer, { count: 1, resetAt: Date.now() + windowMs });
    },
  };
}

/** A rejection that does not count against the peer. */
const EXPIRED = Symbol('expired');

/**
 * Rate-limits a credential check: `verify` returns the principal, or `false` or `EXPIRED` to reject.
 * @param {(call: Call) => Principal | undefined | false | typeof EXPIRED} verify
 * @param {{ maxFailures?: number, windowMs?: number, maxPeers?: number }} limits
 */
function limited(verify, { maxFailures = 10, windowMs = 60_000, maxPeers }) {
  const limiter = createFailureLimiter({ maxFailures, windowMs, maxPeers });

  /** @param {Call} call */
  return (call) => {
    const peer = call.getPeer().replace(/:\d+$/, '');
    if (limiter.isBlocked(peer)) {
      throw new AppError(grpc.status.RESOURCE_EXHAUSTED, 'Too many failed attempts, try again later');
    }
    const principal = verify(call);
    if (principal === false || principal === EXPIRED) {
      if (principal === false) limiter.recordFailure(peer);
      throw new AppError(grpc.status.UNAUTHENTICATED, 'Missing or invalid credentials');
    }
    return principal;
  };
}

/**
 * Client authentication: `authorization: Bearer <JWT>`, HS256 only, `sub` and `exp` required.
 * @param {{ secret: string, maxFailures?: number, windowMs?: number, maxPeers?: number }} options
 */
function createJwtAuthenticator({ secret, ...limits }) {
  if (!secret) throw new Error('A JWT secret is required');
  return limited((call) => {
    const [, token] = /^Bearer (\S+)$/.exec(String(call.metadata.get('authorization')[0] ?? '')) ?? [];
    if (!token) return false;
    try {
      const { sub, role } = claims.parse(jwt.verify(token, secret, { algorithms: ['HS256'] }));
      return { sub, role };
    } catch (error) {
      // Expiry is checked after the signature, so this caller held a real token and is not guessing.
      // Counting it would let one stale client lock out everyone behind the same address.
      return error.name === 'TokenExpiredError' ? EXPIRED : false;
    }
  }, limits);
}

/**
 * Service-to-service authentication: an exact `x-internal-token`.
 * @param {{ token: string, maxFailures?: number, windowMs?: number }} options
 */
function createInternalAuthenticator({ token, ...limits }) {
  if (!token) throw new Error('An internal token is required');
  const expected = digest(token);
  return limited((call) => {
    const given = String(call.metadata.get('x-internal-token')[0] ?? '');
    return timingSafeEqual(digest(given), expected) ? undefined : false;
  }, limits);
}

/**
 * Issues a short-lived development token.
 * @param {Principal} principal
 * @param {string} secret
 * @param {{ expiresInSeconds?: number }} [options]
 */
function signToken({ sub, role }, secret, { expiresInSeconds = 3600 } = {}) {
  return jwt.sign(role ? { sub, role } : { sub }, secret, { algorithm: 'HS256', expiresIn: expiresInSeconds });
}

module.exports = { createJwtAuthenticator, createInternalAuthenticator, signToken };
