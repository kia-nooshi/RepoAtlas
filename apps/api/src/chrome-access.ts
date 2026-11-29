import {timingSafeEqual} from 'node:crypto';

import {CHROME_CONNECTION_PATH, CHROME_PAIRING_HEADER} from '@repoatlas/shared';
import type {FastifyInstance, FastifyRequest} from 'fastify';

import {RequestError} from './request-error.ts';

export interface ChromePairing {
  origin: string;
  key: string;
}

export function chromePairing(
  env: NodeJS.ProcessEnv,
): ChromePairing | undefined {
  const id = env.REPOATLAS_CHROME_EXTENSION_ID;
  const key = env.REPOATLAS_CHROME_PAIRING_KEY;
  if (!id && !key) return undefined;
  if (!id || !/^[a-p]{32}$/.test(id) || !key || !/^[a-f0-9]{64}$/.test(key)) {
    throw new Error(
      'Configure a Chrome extension ID and a 64-character hexadecimal RepoAtlas pairing key.',
    );
  }
  return {origin: 'chrome-extension://' + id, key};
}

function extensionRoute(method: string, path: string) {
  if (method === 'GET') {
    return (
      path === CHROME_CONNECTION_PATH ||
      path === '/api/repositories/github-analysis' ||
      /^\/api\/repositories\/[^/]+$/.test(path) ||
      /^\/api\/analyses\/[^/]+(?:\/(?:graph|findings))?$/.test(path) ||
      /^\/api\/jobs\/[^/]+$/.test(path)
    );
  }
  return (
    method === 'POST' &&
    (path === '/api/repositories/resolve' ||
      path === '/api/analyses' ||
      /^\/api\/jobs\/[^/]+\/cancel$/.test(path))
  );
}

export function isChromeRequest(request: FastifyRequest) {
  return typeof request.headers[CHROME_PAIRING_HEADER] === 'string';
}

export function registerLocalAccess(
  app: FastifyInstance,
  pairing?: ChromePairing,
) {
  app.addHook('onRequest', async (request, reply) => {
    const {method, headers} = request;
    if (
      !headers.host ||
      !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(headers.host)
    ) {
      throw new RequestError(
        'LOCAL_REQUEST_REQUIRED',
        'RepoAtlas accepts requests addressed to localhost.',
        403,
      );
    }

    const origin = headers.origin;
    const path = request.url.split('?')[0]!;
    if (origin?.startsWith('chrome-extension:') || isChromeRequest(request)) {
      if (!pairing || origin !== pairing.origin) {
        throw new RequestError(
          'CHROME_ORIGIN_DENIED',
          'This Chrome extension is not paired with RepoAtlas.',
          403,
        );
      }
      reply
        .header('Access-Control-Allow-Origin', pairing.origin)
        .header('Vary', 'Origin')
        .header('Cache-Control', 'no-store');
      if (method === 'OPTIONS') {
        const requested = headers['access-control-request-method'];
        const names = headers['access-control-request-headers']
          ?.toLowerCase()
          .split(',')
          .map((name) => name.trim());
        if (
          !requested ||
          !extensionRoute(requested, path) ||
          !names?.includes(CHROME_PAIRING_HEADER) ||
          names.some(
            (name) => name !== CHROME_PAIRING_HEADER && name !== 'content-type',
          )
        ) {
          throw new RequestError(
            'CHROME_ORIGIN_DENIED',
            'Unsupported Chrome extension request.',
            403,
          );
        }
        return reply
          .header('Access-Control-Allow-Methods', requested)
          .header(
            'Access-Control-Allow-Headers',
            CHROME_PAIRING_HEADER + ', content-type',
          )
          .code(204)
          .send();
      }
      const key = headers[CHROME_PAIRING_HEADER];
      if (
        !extensionRoute(method, path) ||
        typeof key !== 'string' ||
        !/^[a-f0-9]{64}$/.test(key) ||
        !timingSafeEqual(Buffer.from(key), Buffer.from(pairing.key))
      ) {
        throw new RequestError(
          'CHROME_PAIRING_REQUIRED',
          'Check the RepoAtlas extension ID and pairing key.',
          403,
        );
      }
      return;
    }

    if (
      path === CHROME_CONNECTION_PATH ||
      headers['sec-fetch-site'] === 'cross-site' ||
      (origin && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin))
    ) {
      throw new RequestError(
        'LOCAL_REQUEST_REQUIRED',
        'Use the local RepoAtlas dashboard or a paired Chrome extension.',
        403,
      );
    }
  });
  app.options('/*', (_request, reply) => reply.code(404).send());
  app.get(CHROME_CONNECTION_PATH, () => ({paired: true}));
}
