/** Runs every test, including the MongoDB ones, against the Compose database (or MONGO_TEST_URI). */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const result = spawnSync(
  process.execPath,
  ['--test', '--test-timeout=30000', '--test-force-exit', '**/test/**/*.test.js'],
  {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit',
    env: { ...process.env, MONGO_TEST_URI: process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27019' },
  },
);
process.exitCode = result.status ?? 1;
