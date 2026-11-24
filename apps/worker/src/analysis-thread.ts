import {parentPort, workerData} from 'node:worker_threads';

import {analyzeRepository} from '@repoatlas/core';
import {DependencyQueries} from '@repoatlas/graph';

import type {ThreadMessage} from './thread.ts';

if (!parentPort) throw new Error('Analysis requires a worker thread.');

const {directory, files} = workerData as {directory: string; files: number};
const port = parentPort;
function send(message: ThreadMessage) {
  port.postMessage(message);
}

try {
  const graph = await analyzeRepository(directory, {
    limits: {files: Math.min(files, 5_000)},
    onPhase: (phase) => send({type: 'phase', phase}),
  });
  const failures = graph.diagnostics.filter(
    ({code}) => code === 'adapter-failed',
  );
  if (failures.length) {
    send({
      type: 'failure',
      error: {
        code: 'ANALYZER_FAILED',
        message:
          'A source parser failed unexpectedly. The parser diagnostics are available in the job.',
        diagnostics: failures.slice(0, 20),
      },
    });
  } else {
    send({
      type: 'result',
      analysis: {graph, cycles: new DependencyQueries(graph).cycles()},
    });
  }
} catch {
  send({
    type: 'failure',
    error: {
      code: 'ANALYSIS_FAILED',
      message: 'RepoAtlas could not finish analyzing the source archive.',
    },
  });
} finally {
  port.close();
}
