const mongoose = require('mongoose');
const { z } = require('zod');
const { baseEnv, connectMongo, createServer, loadConfig, port, run, secret } = require('@mikro/shared');
const { orderServiceOptions } = require('./app');
const { orderRepository } = require('./repository');

const envSchema = baseEnv.extend({
  PORT: port(4802),
  MONGO_URI: z.string({ error: 'is required' }),
  INTERNAL_API_TOKEN: secret,
});

run('order-service', async (logger) => {
  const config = loadConfig(envSchema);
  const server = createServer(
    orderServiceOptions({ repository: orderRepository, logger, internalToken: config.INTERNAL_API_TOKEN }),
  );
  await connectMongo(mongoose, config.MONGO_URI, { logger, onChange: server.setServing });

  const boundPort = await server.listen(config.PORT);
  server.setServing(true);
  logger.info('listening', { port: boundPort });

  return async () => {
    await server.shutdown();
    await mongoose.disconnect();
  };
});
