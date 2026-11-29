import {randomUUID} from 'node:crypto';
import type {ServerResponse} from 'node:http';

import {ANALYZER_VERSION, isTerminalJobState} from '@repoatlas/core';
import type {
  AnalysisCatalog,
  AnalysisJobQueue,
  PublicRepositoryRevision,
} from '@repoatlas/core';
import {
  isGitHubRef,
  isGitHubRevision,
  parseGitHubRepositoryUrl,
} from '@repoatlas/github';
import type {GitHubClient, GitHubRef} from '@repoatlas/github';
import {
  ANALYSES_PATH,
  JOBS_PATH,
  PUBLIC_ANALYSIS_PATH,
  REPOSITORIES_PATH,
  RESOLVE_REPOSITORY_PATH,
} from '@repoatlas/shared';
import type {RepositorySelection} from '@repoatlas/shared';
import type {AnalysisWorker} from '@repoatlas/worker';
import type {FastifyInstance} from 'fastify';

import {isChromeRequest} from './chrome-access.ts';
import {RequestError} from './request-error.ts';

export interface ImportServices {
  github: Pick<GitHubClient, 'resolve'>;
  catalog: AnalysisCatalog;
  queue: AnalysisJobQueue;
  worker: Pick<AnalysisWorker, 'wake' | 'cancel'>;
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

  async function publicRepository(repositoryId: string) {
    const repository = found(
      await catalog.getRepository(repositoryId),
      'Repository',
    );
    if (repository.sourceKind !== 'github') {
      throw new RequestError(
        'NOT_FOUND',
        'Public repository analysis was not found.',
        404,
      );
    }
    return repository;
  }

  async function getAnalysis(id: string, fromExtension: boolean) {
    const analysis = found(await catalog.getAnalysis(id), 'Analysis');
    if (fromExtension) await publicRepository(analysis.repositoryId);
    return analysis;
  }

  app.get<{Querystring: {url: string; revision?: string}}>(
    PUBLIC_ANALYSIS_PATH,
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['url'],
          additionalProperties: false,
          properties: {
            url: {type: 'string', minLength: 1, maxLength: 2048},
            revision: {type: 'string', minLength: 40, maxLength: 40},
          },
        },
      },
    },
    async ({query}) => {
      const {owner, name} = parseGitHubRepositoryUrl(query.url);
      if (query.revision !== undefined && !isGitHubRevision(query.revision))
        throw new RequestError(
          'INVALID_GITHUB_REF',
          'Enter a full GitHub commit SHA.',
          400,
        );
      return catalog.getPublicAnalysis(
        `https://github.com/${owner}/${name}`,
        ANALYZER_VERSION,
        query.revision?.toLowerCase(),
      );
    },
  );

  app.post<{Body: {url: string; ref?: GitHubRef}}>(
    RESOLVE_REPOSITORY_PATH,
    {
      schema: {
        body: {
          type: 'object',
          required: ['url'],
          additionalProperties: false,
          properties: {
            url: {type: 'string', minLength: 1, maxLength: 2_048},
            ref: {
              type: 'object',
              required: ['kind', 'value'],
              additionalProperties: false,
              properties: {
                kind: {enum: ['branch', 'commit']},
                value: {type: 'string', minLength: 1, maxLength: 255},
              },
            },
          },
        },
      },
    },
    async ({body}, reply): Promise<RepositorySelection> => {
      if (body.ref !== undefined && !isGitHubRef(body.ref))
        throw new RequestError(
          'INVALID_GITHUB_REF',
          'Enter a valid branch or commit SHA.',
          400,
        );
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
          body.ref,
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
    async (request) =>
      isChromeRequest(request)
        ? publicRepository(request.params.id)
        : found(await catalog.getRepository(request.params.id), 'Repository'),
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
    (request) => getAnalysis(request.params.id, isChromeRequest(request)),
  );
  app.get<{Params: {id: string}}>(
    ANALYSES_PATH + '/:id/graph',
    {schema: {params: idSchema}},
    async (request) => {
      const {id} = request.params;
      if (isChromeRequest(request)) await getAnalysis(id, true);
      return found(await catalog.getGraph(id), 'Analysis graph');
    },
  );
  app.get<{Params: {id: string}}>(
    ANALYSES_PATH + '/:id/findings',
    {schema: {params: idSchema}},
    async (request) => {
      const {id} = request.params;
      if (isChromeRequest(request)) await getAnalysis(id, true);
      return found(await catalog.getFindings(id), 'Analysis findings');
    },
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
