import {randomUUID} from 'node:crypto';
import type {ServerResponse} from 'node:http';

import {ANALYZER_VERSION, isTerminalJobState} from '@repoatlas/core';
import type {
  AnalysisCatalog,
  AnalysisJobQueue,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import type {GitHubClient} from '@repoatlas/github';
import {
  ANALYSES_PATH,
  JOBS_PATH,
  REPOSITORIES_PATH,
  RESOLVE_REPOSITORY_PATH,
} from '@repoatlas/shared';
import type {RepositorySelection} from '@repoatlas/shared';
import type {AnalysisWorker} from '@repoatlas/worker';
import type {FastifyInstance} from 'fastify';

export interface ImportServices {
  github: Pick<GitHubClient, 'resolve'>;
  catalog: AnalysisCatalog;
  queue: AnalysisJobQueue;
  worker: Pick<AnalysisWorker, 'wake' | 'cancel'>;
}

export class RequestError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

function found<T>(value: T | undefined, name: string): T {
  if (value === undefined)
    throw new RequestError('NOT_FOUND', name + ' was not found.', 404);
  return value;
}

const idSchema = {
  type: 'object',
  required: ['id'],
  properties: {id: {type: 'string', maxLength: 100}},
};
const selectionLifetime = 10 * 60 * 1_000;

export function registerImportRoutes(
  app: FastifyInstance,
  {github, catalog, queue, worker}: ImportServices,
) {
  const selections = new Map<
    string,
    {source: PublicRepositoryRevision; expires: number}
  >();
  const streams = new Set<ServerResponse>();

  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end();
  });

  app.addHook('onRequest', async ({method, headers}) => {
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
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
    const origin = headers.origin;
    if (
      headers['sec-fetch-site'] === 'cross-site' ||
      (origin && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin))
    ) {
      throw new RequestError(
        'LOCAL_REQUEST_REQUIRED',
        'Import requests must come from the local RepoAtlas dashboard.',
        403,
      );
    }
  });

  app.post<{Body: {url: string}}>(
    RESOLVE_REPOSITORY_PATH,
    {
      schema: {
        body: {
          type: 'object',
          required: ['url'],
          additionalProperties: false,
          properties: {
            url: {type: 'string', minLength: 1, maxLength: 2_048},
          },
        },
      },
    },
    async ({body}, reply): Promise<RepositorySelection> => {
      const budget = AbortSignal.timeout(15_000);
      const disconnected = new AbortController();
      const abortOnDisconnect = () => {
        if (!reply.raw.writableEnded) disconnected.abort();
      };
      reply.raw.once('close', abortOnDisconnect);
      let repository: PublicRepositoryRevision;
      try {
        repository = await github.resolve(
          body.url,
          AbortSignal.any([disconnected.signal, budget]),
        );
      } catch (error) {
        if (budget.aborted)
          throw new RequestError(
            'GITHUB_TIMEOUT',
            'GitHub did not respond in time. Try again.',
            504,
          );
        throw error;
      } finally {
        reply.raw.off('close', abortOnDisconnect);
      }
      const now = Date.now();
      for (const [id, selection] of selections) {
        if (selection.expires <= now) selections.delete(id);
      }
      if (selections.size >= 256)
        selections.delete(selections.keys().next().value!);
      const selectionId = randomUUID();
      selections.set(selectionId, {
        source: repository,
        expires: now + selectionLifetime,
      });
      return {selectionId, repository};
    },
  );

  app.post<{Body: {selectionId: string}}>(
    ANALYSES_PATH,
    {
      schema: {
        body: {
          type: 'object',
          required: ['selectionId'],
          additionalProperties: false,
          properties: {
            selectionId: {type: 'string', minLength: 36, maxLength: 36},
          },
        },
      },
    },
    async ({body}, reply) => {
      const now = Date.now();
      const selection = selections.get(body.selectionId);
      if (!selection || selection.expires <= now) {
        throw new RequestError(
          'SELECTION_EXPIRED',
          'Check the GitHub repository again before starting an analysis.',
          409,
        );
      }
      const result = await queue.enqueue(
        selection.source,
        ANALYZER_VERSION,
        now,
      );
      worker.wake();
      return reply.code(result.reuse === 'snapshot' ? 200 : 202).send(result);
    },
  );

  app.get(REPOSITORIES_PATH, () => catalog.listRepositories());
  app.get<{Params: {id: string}}>(
    REPOSITORIES_PATH + '/:id',
    {schema: {params: idSchema}},
    async ({params}) =>
      found(await catalog.getRepository(params.id), 'Repository'),
  );
  app.get<{Params: {id: string}}>(
    REPOSITORIES_PATH + '/:id/analyses',
    {schema: {params: idSchema}},
    async ({params}) => {
      found(await catalog.getRepository(params.id), 'Repository');
      return catalog.listAnalyses(params.id);
    },
  );

  app.get(ANALYSES_PATH, () => catalog.listAnalyses());
  app.get<{Params: {id: string}}>(
    ANALYSES_PATH + '/:id',
    {schema: {params: idSchema}},
    async ({params}) => found(await catalog.getAnalysis(params.id), 'Analysis'),
  );
  app.get<{Params: {id: string}}>(
    ANALYSES_PATH + '/:id/graph',
    {schema: {params: idSchema}},
    async ({params}) =>
      found(await catalog.getGraph(params.id), 'Analysis graph'),
  );
  app.get<{Params: {id: string}}>(
    ANALYSES_PATH + '/:id/findings',
    {schema: {params: idSchema}},
    async ({params}) =>
      found(await catalog.getFindings(params.id), 'Analysis findings'),
  );

  app.get(JOBS_PATH, () => queue.listJobs());
  app.get<{Params: {id: string}}>(
    JOBS_PATH + '/:id',
    {schema: {params: idSchema}},
    async ({params}) => found(await queue.getJob(params.id), 'Analysis job'),
  );
  app.post<{Params: {id: string}}>(
    JOBS_PATH + '/:id/cancel',
    {schema: {params: idSchema}},
    async ({params}) => {
      const job = found(
        await queue.cancel(params.id, Date.now()),
        'Analysis job',
      );
      if (job.state === 'cancelled') worker.cancel(job.id);
      return job;
    },
  );

  app.get<{Params: {id: string}}>(
    JOBS_PATH + '/:id/events',
    {schema: {params: idSchema}},
    async (request, reply) => {
      const {id} = request.params;
      found(await queue.getJob(id), 'Analysis job');
      const previous = request.headers['last-event-id'];
      let after =
        typeof previous === 'string' && /^\d{1,15}$/.test(previous)
          ? Number(previous)
          : 0;
      let heartbeat = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const output = reply.raw;

      reply.hijack();
      streams.add(output);
      output.on('close', () => {
        streams.delete(output);
        clearTimeout(timer);
      });
      output.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      output.write('retry: 1000\n\n');

      async function send() {
        if (output.destroyed || output.writableEnded) return;
        try {
          const events = await queue.getEvents(id, after);
          if (output.destroyed || output.writableEnded) return;
          for (const {sequence, job} of events) {
            output.write(
              `id: ${sequence}\nevent: job\ndata: ${JSON.stringify(job)}\n\n`,
            );
            after = sequence;
          }
          const latest = events.at(-1)?.job ?? (await queue.getJob(id));
          if (!latest || isTerminalJobState(latest.state)) {
            output.end();
            return;
          }
          if (Date.now() - heartbeat >= 12_000) {
            output.write(': heartbeat\n\n');
            heartbeat = Date.now();
          }
          timer = setTimeout(() => void send(), 200);
        } catch (error) {
          request.log.error({err: error, jobId: id}, 'Job event stream failed');
          output.end();
        }
      }
      await send();
    },
  );
}
