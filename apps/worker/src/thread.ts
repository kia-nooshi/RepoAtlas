import {Worker} from 'node:worker_threads';

import type {
  AnalysisJobError,
  AnalysisPhase,
  CompletedAnalysis,
} from '@repoatlas/core';

export type ThreadMessage =
  | {type: 'phase'; phase: AnalysisPhase}
  | {type: 'result'; analysis: CompletedAnalysis}
  | {type: 'failure'; error: AnalysisJobError};

export class AnalysisTaskError extends Error {
  readonly failure: AnalysisJobError;

  constructor(failure: AnalysisJobError) {
    super(failure.message);
    this.failure = failure;
  }
}

export type RunAnalysis = (
  directory: string,
  options: {
    signal: AbortSignal;
    files: number;
    onPhase(phase: AnalysisPhase): Promise<void>;
  },
) => Promise<CompletedAnalysis>;

export const runAnalysisThread: RunAnalysis = async (
  directory,
  {signal, files, onPhase},
) => {
  signal.throwIfAborted();
  const source = import.meta.url.endsWith('.ts');
  const thread = new Worker(
    new URL(
      source ? './analysis-thread.ts' : './analysis-thread.js',
      import.meta.url,
    ),
    {
      workerData: {directory, files},
      execArgv: source ? ['--conditions=development'] : [],
      env: {},
      resourceLimits: {maxOldGenerationSizeMb: 256},
    },
  );

  let abort: (() => void) | undefined;
  try {
    return await new Promise<CompletedAnalysis>((resolve, reject) => {
      let phases = Promise.resolve();
      let receivedFinal = false;
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, {once: true});
      if (signal.aborted) abort();

      thread.on('message', (message: ThreadMessage) => {
        if (message.type === 'phase') {
          phases = phases.then(() => onPhase(message.phase));
          void phases.catch(reject);
          return;
        }
        receivedFinal = true;
        void phases.then(() => {
          if (message.type === 'result') resolve(message.analysis);
          else reject(new AnalysisTaskError(message.error));
        }, reject);
      });
      thread.once('error', (error: Error) =>
        reject(
          new AnalysisTaskError({
            code: 'ANALYSIS_WORKER_ERROR',
            message:
              error.name === 'RangeError'
                ? 'The analysis worker exceeded a resource limit.'
                : 'The analysis worker stopped unexpectedly.',
          }),
        ),
      );
      thread.once('exit', () => {
        if (!receivedFinal)
          reject(
            new AnalysisTaskError({
              code: 'ANALYSIS_WORKER_ERROR',
              message: 'The analysis worker exited before producing a result.',
            }),
          );
      });
    });
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    await thread.terminate();
  }
};
