const grpc = require('@grpc/grpc-js');
const { service: healthDefinition } = require('grpc-health-check');

const Health = grpc.makeGenericClientConstructor(healthDefinition, 'Health');

/**
 * Asks a server for its `grpc.health.v1.Health` status.
 * @param {string} address
 * @param {{ timeoutMs?: number, tls?: boolean }} [options] `tls` does not verify the certificate, which is
 *   issued for the public name, not for loopback: only use it to probe this same machine
 * @returns {Promise<string>} for example `SERVING`
 */
function checkHealth(address, { timeoutMs = 2000, tls = false } = {}) {
  const credentials = tls
    ? grpc.credentials.createSsl(null, null, null, { rejectUnauthorized: false })
    : grpc.credentials.createInsecure();
  // Node refuses an IP address as the TLS server name, which is what a loopback probe connects to.
  const client = new Health(address, credentials, tls ? { 'grpc.ssl_target_name_override': 'localhost' } : {});
  return new Promise((resolve, reject) => {
    client.check({ service: '' }, { deadline: Date.now() + timeoutMs }, (error, response) => {
      client.close();
      if (error) reject(error);
      else resolve(response.status);
    });
  });
}

module.exports = { checkHealth };
