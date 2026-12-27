/**
 * Calls the gateway once: `npm run smoke -- [userId] [callerId]`.
 * Signs a token for the caller (the user itself by default) with JWT_SECRET from .env.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const { loadProto, protoPath, signToken } = require('@mikro/shared');

require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const [userId = 'u1', callerId = userId] = process.argv.slice(2);
const address = process.env.GATEWAY_ADDRESS || 'localhost:4800';
const { UserService } = loadProto(protoPath('user.proto')).user;
// GATEWAY_CA_FILE is the certificate (or its issuer) of a gateway that serves TLS.
const ca = process.env.GATEWAY_CA_FILE;
const credentials = ca ? grpc.credentials.createSsl(readFileSync(ca)) : grpc.credentials.createInsecure();
const client = new UserService(address, credentials);

const metadata = new grpc.Metadata();
if (process.env.JWT_SECRET) {
  metadata.set('authorization', `Bearer ${signToken({ sub: callerId }, process.env.JWT_SECRET)}`);
}

client.GetUser({ user_id: userId }, metadata, { deadline: Date.now() + 5000 }, (error, user) => {
  if (error) {
    console.error(`${grpc.status[error.code]}: ${error.details}`);
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(user, null, 2));
  }
  client.close();
});
