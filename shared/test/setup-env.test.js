const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repository = path.join(__dirname, '../..');

// Git on Windows checks files out with CRLF by default.
for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`setup fills every secret from an example with ${name} line endings`, (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'mikro-setup-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, 'scripts'));
    copyFileSync(path.join(repository, 'scripts/setup-env.js'), path.join(root, 'scripts/setup-env.js'));
    const example = readFileSync(path.join(repository, '.env.example'), 'utf8').replace(/\r?\n/g, eol);
    writeFileSync(path.join(root, '.env.example'), example);

    execFileSync(process.execPath, [path.join(root, 'scripts/setup-env.js')], { stdio: 'ignore' });

    const env = readFileSync(path.join(root, '.env'), 'utf8');
    for (const key of ['JWT_SECRET', 'INTERNAL_API_TOKEN', 'RABBITMQ_PASSWORD']) {
      assert.match(env, new RegExp(`^${key}=[0-9a-f]{64}\\r?$`, 'm'), key);
    }
  });
}
