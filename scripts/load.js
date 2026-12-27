/**
 * Load check: `npm run load -- [seconds] [concurrency] [userId]` (default 10 s, 20, u1).
 * Each worker calls GetUser again as soon as it is answered. Reads JWT_SECRET from .env.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const { loadProto, protoPath, signToken } = require('@mikro/shared');

require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const [seconds = 10, concurrency = 20] = process.argv.slice(2, 4).map(Number);
const userId = process.argv[4] || 'u1';

if (!(seconds > 0) || !(concurrency >= 1) || !process.env.JWT_SECRET) {
  console.error('Usage: npm run load -- [seconds] [concurrency] [userId], with JWT_SECRET in .env');
  process.exit(1);
}

const { UserService } = loadProto(protoPath('user.proto')).user;
const ca = process.env.GATEWAY_CA_FILE;
const client = new UserService(
  process.env.GATEWAY_ADDRESS || 'localhost:4800',
  ca ? grpc.credentials.createSsl(readFileSync(ca)) : grpc.credentials.createInsecure(),
);
const metadata = new grpc.Metadata();
metadata.set('authorization', `Bearer ${signToken({ sub: userId }, process.env.JWT_SECRET)}`);

const durations = [];
const failures = {};
const end = Date.now() + seconds * 1000;

const once = () =>
  new Promise((resolve) => {
    const started = performance.now();
    client.GetUser({ user_id: userId }, metadata, { deadline: Date.now() + 5000 }, (error) => {
      if (error) failures[grpc.status[error.code]] = (failures[grpc.status[error.code]] ?? 0) + 1;
      else durations.push(performance.now() - started);
      resolve(undefined);
    });
  });

async function worker() {
  while (Date.now() < end) await once();
}

Promise.all(Array.from({ length: concurrency }, worker)).then(() => {
  client.close();
  durations.sort((a, b) => a - b);
  const at = (share) => Number(durations[Math.floor(share * (durations.length - 1))]?.toFixed(1));
  console.log(
    JSON.stringify({
      seconds,
      concurrency,
      ok: durations.length,
      perSecond: Math.round(durations.length / seconds),
      latencyMs: { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) },
      failures,
    }),
  );
  if (Object.keys(failures).length || !durations.length) process.exitCode = 1;
});
