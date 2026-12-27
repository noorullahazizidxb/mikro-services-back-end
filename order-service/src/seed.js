const mongoose = require('mongoose');
const { z } = require('zod');
const { assertLocalDatabase, createLogger, loadConfig, seedOptions } = require('@mikro/shared');
const { seedOrders } = require('./seed-data');

const logger = createLogger('order-seed');

async function main() {
  require('dotenv').config({ quiet: true });
  const options = seedOptions(process.argv.slice(2), process.env);
  const { MONGO_URI } = loadConfig(z.object({ MONGO_URI: z.string({ error: 'is required' }) }));
  assertLocalDatabase(MONGO_URI);
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    logger.info('seeded mock orders', { inserted: await seedOrders(options), reset: options.reset });
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  logger.error('seeding failed', { error });
  process.exitCode = 1;
});
