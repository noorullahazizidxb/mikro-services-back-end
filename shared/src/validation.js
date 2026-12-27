const grpc = require('@grpc/grpc-js');
const { z } = require('zod');
const { AppError } = require('./errors');

/** Accepts the ids in use (u1, ObjectId, UUID) and nothing exotic. */
const idSchema = z
  .string()
  .min(1, 'is required')
  .max(64, 'must be at most 64 characters')
  .regex(/^[A-Za-z0-9_-]+$/, 'may only contain letters, digits, _ and -');

const MAX_PAGE_SIZE = 500;

/** 0 means "no paging". Larger requests are cut to the maximum rather than refused. */
const pageSizeSchema = z.number().int().min(0, 'must not be negative').transform((size) => Math.min(size, MAX_PAGE_SIZE));

/** Opaque to callers. Empty means the first page. */
const pageTokenSchema = z
  .string()
  .max(1024, 'is not a page token')
  .regex(/^[A-Za-z0-9_-]*$/, 'is not a page token');

/**
 * @template {import('zod').ZodType} S
 * @param {S} schema
 * @param {unknown} request
 * @returns {import('zod').output<S>}
 */
function parseRequest(schema, request) {
  const result = schema.safeParse(request);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new AppError(grpc.status.INVALID_ARGUMENT, problems.join('; '));
}

module.exports = { idSchema, pageSizeSchema, pageTokenSchema, parseRequest };
