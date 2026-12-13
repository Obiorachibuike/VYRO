import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError, buildErrorBody, ERROR_CODES, type ErrorCode } from '../errors.js';

export type AuthedUser = { userId: string; wallet: string; sessionId: string };

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthedUser;
  }
}

/** Central error responder: every failure carries a code, reference id and recovery text. */
export function sendError(request: FastifyRequest, reply: FastifyReply, code: ErrorCode, details?: unknown) {
  const definition = ERROR_CODES[code];
  if (definition.retryAfterSeconds) reply.header('Retry-After', String(definition.retryAfterSeconds));
  return reply.code(definition.status).send(buildErrorBody(code, { operation: operationOf(request), referenceId: request.id, details }));
}

export function operationOf(request: FastifyRequest): string {
  return `${request.method} ${request.routeOptions?.url ?? request.url.split('?')[0]}`;
}

export function requireUser(request: FastifyRequest): AuthedUser {
  if (!request.authUser) throw new AppError('WALLET_NOT_AUTHENTICATED');
  return request.authUser;
}
