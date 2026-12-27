const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile, execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const grpc = require('@grpc/grpc-js');
const shared = require('..');
const { call, startServer, silentLogger } = require('../testing');

const orderProto = shared.loadProto(shared.protoPath('order.proto')).order;
const noOpenssl = spawnSync('openssl', ['version']).status !== 0 && 'openssl is not on the PATH';

/** A throwaway self-signed certificate for localhost. */
function certificate(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'mikro-tls-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const certFile = path.join(folder, 'cert.pem');
  const keyFile = path.join(folder, 'key.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', keyFile, '-out', certFile,
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ], { stdio: 'ignore' });
  return { certFile, keyFile };
}

test('TLS needs both the certificate and the key', () => {
  assert.equal(shared.loadTls(undefined, undefined), undefined);
  assert.throws(() => shared.loadTls('cert.pem', undefined), /TLS_KEY_FILE/);
  assert.throws(() => shared.loadTls(undefined, 'key.pem'), /TLS_CERT_FILE/);
});

test('with a certificate, only TLS is accepted and the health probe still works', { skip: noOpenssl }, async (t) => {
  const { certFile, keyFile } = certificate(t);
  const server = await startServer(t, {
    service: orderProto.OrderService.service,
    implementation: {
      GetOrdersByUser: shared.unary(async () => ({ orders: [] }), { service: 'test', logger: silentLogger }),
    },
    tls: shared.loadTls(certFile, keyFile),
  });
  const port = server.address.split(':')[1];
  const get = async (credentials) => {
    const client = new orderProto.OrderService(`localhost:${port}`, credentials);
    t.after(() => client.close());
    return call(client, 'GetOrdersByUser', { userId: 'u1' });
  };

  await assert.doesNotReject(get(grpc.credentials.createSsl(readFileSync(certFile))));
  await assert.rejects(get(grpc.credentials.createInsecure()), { code: grpc.status.UNAVAILABLE });

  const probe = path.join(__dirname, '../../scripts/healthcheck.js');
  // Asynchronous, so that this process can answer the probe.
  await assert.doesNotReject(
    promisify(execFile)(process.execPath, [probe], { env: { ...process.env, PORT: port, TLS_CERT_FILE: certFile } }),
  );
});
