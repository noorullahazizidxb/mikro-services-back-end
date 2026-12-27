const { z } = require('zod');
const { baseEnv, createServer, loadConfig, loadTls, port, run, secret } = require('@mikro/shared');
const { createClients, gatewayServiceOptions, monitorUpstreams } = require('./app');

const address = z.string({ error: 'is required' });
const envSchema = baseEnv.extend({
  PORT: port(4800),
  USER_SERVICE_HOST: address,
  ORDER_SERVICE_HOST: address,
  JWT_SECRET: secret,
  INTERNAL_API_TOKEN: secret,
  // Set both to serve TLS to clients.
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(3000),
});

run('gateway-service', async (logger) => {
  const config = loadConfig(envSchema);
  const addresses = [config.USER_SERVICE_HOST, config.ORDER_SERVICE_HOST];
  const clients = createClients({ userHost: addresses[0], orderHost: addresses[1] });
  const tls = loadTls(config.TLS_CERT_FILE, config.TLS_KEY_FILE);
  const server = createServer({
    tls,
    ...gatewayServiceOptions({
      clients,
      logger,
      jwtSecret: config.JWT_SECRET,
      internalToken: config.INTERNAL_API_TOKEN,
      timeoutMs: config.UPSTREAM_TIMEOUT_MS,
    }),
  });

  const boundPort = await server.listen(config.PORT);
  logger.info('listening', { port: boundPort, tls: Boolean(tls) });
  const stopMonitoring = monitorUpstreams({
    addresses,
    onChange: (serving) => {
      logger.info(serving ? 'upstreams are serving' : 'an upstream is not serving');
      server.setServing(serving);
    },
  });

  return async () => {
    stopMonitoring();
    await server.shutdown();
    clients.close();
  };
});
