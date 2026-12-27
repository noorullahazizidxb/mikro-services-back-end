/** Container health probe: exits 0 only when the local gRPC server reports SERVING. */
const { checkHealth } = require('@mikro/shared');

checkHealth(`127.0.0.1:${process.env.PORT}`, { tls: Boolean(process.env.TLS_CERT_FILE) }).then(
  (status) => process.exit(status === 'SERVING' ? 0 : 1),
  () => process.exit(1),
);
