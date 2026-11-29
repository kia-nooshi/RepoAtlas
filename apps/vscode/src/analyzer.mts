import {parentPort} from 'node:worker_threads';

import {
  analyzeDiscoveredRepository,
  createAnalysisCache,
} from '@repoatlas/core';

import type {AnalysisRequest, AnalysisResponse} from './analysis-worker.ts';

const port = parentPort;
if (!port) throw new Error('RepoAtlas analysis requires a worker thread.');

let currentWorkspace: string | undefined;
let cache = createAnalysisCache();

port.on('message', async ({workspace, inventory}: AnalysisRequest) => {
  try {
    if (workspace !== currentWorkspace) {
      currentWorkspace = workspace;
      cache = createAnalysisCache();
    }
    const graph = await analyzeDiscoveredRepository(inventory, {}, cache);
    port.postMessage({ok: true, graph} satisfies AnalysisResponse);
  } catch (error) {
    const message = error instanceof Error ? error.name : 'Unknown error';
    port.postMessage({ok: false, message} satisfies AnalysisResponse);
  }
});
