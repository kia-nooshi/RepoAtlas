import {Worker} from 'node:worker_threads';

import type {DiscoveredRepository} from '@repoatlas/core/discovery';
import type {AnalysisGraph} from '@repoatlas/graph';

export interface AnalysisRequest {
  workspace: string;
  inventory: DiscoveredRepository;
}

export type AnalysisResponse =
  {ok: true; graph: AnalysisGraph} | {ok: false; message: string};

export class AnalysisWorker {
  private worker: Worker | undefined;
  private disposed = false;

  constructor(
    private readonly workerPath: string,
    private readonly log: (error: unknown) => void,
  ) {}

  async analyze(
    workspace: string,
    inventory: DiscoveredRepository,
    signal: AbortSignal,
  ) {
    if (this.disposed) throw new Error('The analysis worker has shut down.');
    signal.throwIfAborted();
    const worker = this.worker ?? this.start();

    return new Promise<AnalysisGraph>((resolve, reject) => {
      const clean = () => {
        worker.off('message', receive);
        worker.off('error', fail);
        worker.off('exit', exit);
        signal.removeEventListener('abort', abort);
      };
      const fail = (error: Error) => {
        clean();
        this.stop();
        reject(error);
      };
      const receive = (response: AnalysisResponse) => {
        clean();
        if (response.ok) resolve(response.graph);
        else fail(new Error('Analysis worker failed: ' + response.message));
      };
      const exit = (code: number) =>
        fail(new Error('Analysis worker exited with code ' + code));
      const abort = () =>
        fail(new Error('Workspace analysis exceeded the time limit.'));
      worker.once('message', receive);
      worker.once('error', fail);
      worker.once('exit', exit);
      signal.addEventListener('abort', abort, {once: true});
      try {
        worker.postMessage({workspace, inventory} satisfies AnalysisRequest);
      } catch (error) {
        fail(
          error instanceof Error
            ? error
            : new Error('Could not queue workspace analysis.'),
        );
      }
    });
  }

  private start() {
    const worker = new Worker(this.workerPath);
    this.worker = worker;
    worker.on('error', this.log);
    worker.once('exit', () => {
      if (this.worker === worker) this.worker = undefined;
    });
    return worker;
  }

  private stop() {
    const worker = this.worker;
    this.worker = undefined;
    if (worker) {
      void worker.terminate().catch(this.log);
    }
  }

  dispose() {
    this.disposed = true;
    this.stop();
  }
}
