/** Creates .env with random secrets. An existing .env is left alone. */
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const target = path.join(root, '.env');

if (existsSync(target)) {
  console.log('.env already exists, leaving it unchanged');
} else {
  const filled = readFileSync(path.join(root, '.env.example'), 'utf8').replace(
    /^(JWT_SECRET|INTERNAL_API_TOKEN|RABBITMQ_PASSWORD)=$/gm,
    (_line, key) => `${key}=${randomBytes(32).toString('hex')}`,
  );
  writeFileSync(target, filled, { mode: 0o600, flag: 'wx' });
  console.log('Created .env with new secrets');
}
