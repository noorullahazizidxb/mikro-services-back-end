const grpc = require('@grpc/grpc-js');
const { z } = require('zod');
const { AppError, createInternalAuthenticator, idSchema, loadProto, parseRequest, protoPath, unary } = require('@mikro/shared');

const userProto = loadProto(protoPath('user.proto')).user;
const getUserRequest = z.object({ user_id: idSchema });

/**
 * @param {{
 *   repository: { findById(id: string): Promise<import('./repository').UserRecord | null> },
 *   logger: import('@mikro/shared').Logger,
 *   internalToken: string,
 * }} dependencies
 */
function userServiceOptions({ repository, logger, internalToken }) {
  const authenticate = createInternalAuthenticator({ token: internalToken });

  return {
    service: userProto.UserService.service,
    implementation: {
      GetUser: unary(
        async (request) => {
          const { user_id } = parseRequest(getUserRequest, request);
          const user = await repository.findById(user_id);
          if (!user) throw new AppError(grpc.status.NOT_FOUND, 'User not found');
          return { user_id: user.id, name: user.name, email: user.email };
        },
        { service: 'user-service', logger, authenticate },
      ),
    },
  };
}

module.exports = { userProto, userServiceOptions };
