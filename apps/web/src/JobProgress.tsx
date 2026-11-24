import type {AnalysisJobRecord, JobState} from '@repoatlas/shared';

import {terminal} from './import-api.ts';

const phases = [
  'queued',
  'fetching',
  'parsing',
  'resolving',
  'analyzing',
  'completed',
] as const;
export const jobLabels: Record<JobState, string> = {
  queued: 'Queued',
  fetching: 'Fetching source',
  parsing: 'Parsing files',
  resolving: 'Resolving dependencies',
  analyzing: 'Analyzing graph',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

interface JobProgressProps {
  job: AnalysisJobRecord;
  reused: boolean;
  reconnecting: boolean;
  cancelling: boolean;
  onOpen(id: string): void;
  onCancel(): void;
}

export function JobProgress({
  job,
  reused,
  reconnecting,
  cancelling,
  onOpen,
  onCancel,
}: JobProgressProps) {
  return (
    <section className="panel job-panel" aria-labelledby="job-heading">
      <div className="panel-heading">
        <div>
          <h2 id="job-heading">Analysis progress</h2>
          <p className="muted">
            {job.source.owner}/{job.source.name} ·{' '}
            <code>{job.source.revision.slice(0, 12)}</code>
          </p>
        </div>
        {!terminal(job.state) && (
          <button
            className="button"
            type="button"
            onClick={onCancel}
            disabled={cancelling}
          >
            {cancelling ? 'Cancelling…' : 'Cancel analysis'}
          </button>
        )}
      </div>
      <p className="job-state" data-state={job.state} aria-live="polite">
        {jobLabels[job.state]}
        {job.attempts > 1 ? ` · Attempt ${job.attempts}` : ''}
      </p>
      {(!terminal(job.state) || job.state === 'completed') && (
        <ol className="job-steps" aria-label="Analysis stages">
          {phases.map((phase, index) => (
            <li
              key={phase}
              data-reached={
                index <= phases.indexOf(job.state as (typeof phases)[number])
              }
              aria-current={job.state === phase ? 'step' : undefined}
            >
              {jobLabels[phase]}
            </li>
          ))}
        </ol>
      )}
      {reconnecting && !terminal(job.state) && (
        <p className="muted">Reconnecting to job updates…</p>
      )}
      {job.error && (
        <div className="error-text" role="alert">
          {job.error.message}
          {job.error.retryAfterSeconds &&
            ` Retry after ${job.error.retryAfterSeconds} seconds.`}
          {job.error.diagnostics && job.error.diagnostics.length > 0 && (
            <ul>
              {job.error.diagnostics.map((diagnostic, index) => (
                <li key={index}>
                  {diagnostic.fileId && `${diagnostic.fileId}: `}
                  {diagnostic.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {job.state === 'completed' && job.snapshotId && (
        <div className="job-completed">
          {reused && (
            <span className="muted">
              A stored analysis already covers this commit.
            </span>
          )}
          <button
            className="button primary-button"
            type="button"
            onClick={() => onOpen(job.snapshotId!)}
          >
            Open analysis
          </button>
        </div>
      )}
    </section>
  );
}
