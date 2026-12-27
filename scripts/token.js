/** Prints a one-hour development token: `npm run token -- <userId> [--admin]`. */
const path = require('node:path');
const { idSchema, signToken } = require('@mikro/shared');

require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const [userId, flag] = process.argv.slice(2);
if (!idSchema.safeParse(userId).success || (flag && flag !== '--admin')) {
  console.error('Usage: npm run token -- <userId> [--admin]');
  process.exitCode = 1;
} else if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set. Run `npm run setup` first.');
  process.exitCode = 1;
} else {
  console.log(signToken({ sub: userId, role: flag ? 'admin' : undefined }, process.env.JWT_SECRET));
}
