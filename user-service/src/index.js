const mongoose = require('mongoose');
const { z } = require('zod');
const { baseEnv, connectMongo, createServer, loadConfig, port, run, secret } = require('@mikro/shared');
const { userServiceOptions } = require('./app');
const { userRepository } = require('./repository');
const { connectRabbitMQ } = require('./rabbitmq');

const envSchema = baseEnv.extend({
  PORT: port(4801),
  MONGO_URI: z.string({ error: 'is required' }),
  RABBITMQ_URI: z.string().trim().optional(),
  INTERNAL_API_TOKEN: secret,
});

run('user-service', async (logger) => {
  const config = loadConfig(envSchema);
  const server = createServer(
    userServiceOptions({ repository: userRepository, logger, internalToken: config.INTERNAL_API_TOKEN }),
  );
  await connectMongo(mongoose, config.MONGO_URI, { logger, onChange: server.setServing });

  // Nothing is published yet, so the broker must not hold up user lookups.
  const broker = config.RABBITMQ_URI ? connectRabbitMQ(config.RABBITMQ_URI, { logger }) : undefined;
  if (!broker) logger.info('RABBITMQ_URI is not set: running without a message broker');

  const boundPort = await server.listen(config.PORT);
  server.setServing(true);
  logger.info('listening', { port: boundPort });

  return async () => {
    await server.shutdown();
    await broker?.close();
    await mongoose.disconnect();
  };
});
