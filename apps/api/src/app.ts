import {GitHubImportError} from '@repoatlas/github';
import {HEALTH_PATH} from '@repoatlas/shared';
import type {ApiErrorResponse, HealthResponse} from '@repoatlas/shared';
import Fastify from 'fastify';
import type {FastifyInstance} from 'fastify';

import {registerLocalAccess} from './chrome-access.ts';
import type {ChromePairing} from './chrome-access.ts';
import {registerImportRoutes} from './imports.ts';
import {RequestError} from './request-error.ts';
import type {ImportServices} from './imports.ts';

export function buildApp({
  logger = false,
  imports,
  pairing,
}: {
  logger?: boolean;
  imports?: ImportServices;
  pairing?: ChromePairing;
} = {}): FastifyInstance {
  const app = Fastify({logger, bodyLimit: 8 * 1024});

  app.get<{Reply: HealthResponse}>(HEALTH_PATH, async () => ({
    service: 'repoatlas-api',
    status: 'ok',
  }));

  app.setNotFoundHandler((request, reply) => {
    const response: ApiErrorResponse = {
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: request.id,
      },
    };
    return reply.code(404).send(response);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof RequestError || error instanceof GitHubImportError) {
      const retryAfterSeconds =
        error instanceof GitHubImportError
          ? error.retryAfterSeconds
          : undefined;
      if (retryAfterSeconds !== undefined)
        reply.header('Retry-After', retryAfterSeconds);
      if (error.statusCode >= 500)
        request.log.warn({code: error.code}, 'Import request failed');
      const response: ApiErrorResponse = {
        error: {
          code: error.code,
          message: error.message,
          requestId: request.id,
          ...(retryAfterSeconds !== undefined && {retryAfterSeconds}),
        },
      };
      return reply.code(error.statusCode).send(response);
    }
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? error.statusCode
        : 500;
    const clientError =
      typeof statusCode === 'number' &&
      Number.isInteger(statusCode) &&
      statusCode >= 400 &&
      statusCode < 500;

    if (!clientError) {
      request.log.error({err: error}, 'Request failed');
    }

    const response: ApiErrorResponse = {
      error: {
        code: clientError ? 'REQUEST_FAILED' : 'INTERNAL_ERROR',
        message: clientError
          ? 'The request could not be processed.'
          : 'An internal error occurred.',
        requestId: request.id,
      },
    };
    return reply.code(clientError ? statusCode : 500).send(response);
  });

  if (imports) {
    registerLocalAccess(app, pairing);
    registerImportRoutes(app, imports);
  }
  return app;
}
