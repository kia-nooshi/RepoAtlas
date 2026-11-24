import {
  ANALYSES_PATH,
  JOBS_PATH,
  REPOSITORIES_PATH,
  jobPath,
} from '@repoatlas/shared';
import type {
  AnalysisJobRecord,
  ImportedRepository,
  StartAnalysisResult,
  StoredAnalysis,
} from '@repoatlas/shared';
import {lazy, Suspense, useCallback, useEffect, useState} from 'react';

import {describeError, postJson, requestJson, terminal} from './import-api.ts';
import {JobProgress, jobLabels} from './JobProgress.tsx';
import {RepositoryImport} from './RepositoryImport.tsx';
import {StoredAnalysisView} from './StoredAnalysisView.tsx';

const GraphPreview = lazy(() => import('./GraphPreview.tsx'));

export function ImportWorkspace() {
  const [analysisId, setAnalysisId] = useState(() =>
    new URLSearchParams(window.location.search).get('analysis'),
  );
  const [catalog, setCatalog] = useState<{
    repositories: ImportedRepository[];
    analyses: StoredAnalysis[];
    jobs: AnalysisJobRecord[];
  }>();
  const [job, setJob] = useState<AnalysisJobRecord>();
  const [reused, setReused] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [jobError, setJobError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    void Promise.all([
      requestJson<ImportedRepository[]>(REPOSITORIES_PATH, options),
      requestJson<StoredAnalysis[]>(ANALYSES_PATH, options),
      requestJson<AnalysisJobRecord[]>(JOBS_PATH, options),
    ])
      .then(([repositories, analyses, jobs]) => {
        if (controller.signal.aborted) return;
        setCatalog({repositories, analyses, jobs});
        setCatalogError('');
        setJob(
          (current) => current ?? jobs.find(({state}) => !terminal(state)),
        );
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setCatalogError(describeError(error));
      });
    return () => controller.abort();
  }, [refresh]);

  const activeId = job && !terminal(job.state) ? job.id : undefined;
  const applyJob = useCallback((update: AnalysisJobRecord) => {
    setJob((current) => (current?.id === update.id ? update : current));
    if (terminal(update.state)) setRefresh((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    const stream = new EventSource(jobPath(activeId) + '/events');
    let received = 0;
    let checking = false;
    stream.onopen = () => setReconnecting(false);
    stream.addEventListener('job', (event: MessageEvent<string>) => {
      try {
        const update = JSON.parse(event.data) as AnalysisJobRecord;
        if (update.id !== activeId) return;
        received++;
        setReconnecting(false);
        applyJob(update);
        if (terminal(update.state)) stream.close();
      } catch {
        setReconnecting(true);
      }
    });
    stream.onerror = () => {
      setReconnecting(true);
      if (checking) return;
      checking = true;
      const seen = received;
      void requestJson<AnalysisJobRecord>(jobPath(activeId), {
        signal: controller.signal,
      })
        .then((update) => {
          if (!controller.signal.aborted && seen === received) {
            applyJob(update);
            if (terminal(update.state)) stream.close();
          }
        })
        .catch(() => {
          // EventSource will reconnect, and the progress panel keeps showing its last event.
        })
        .finally(() => {
          checking = false;
        });
    };
    return () => {
      controller.abort();
      stream.close();
    };
  }, [activeId, applyJob]);

  function selectJob(next: AnalysisJobRecord, reusedSnapshot = false) {
    setJob(next);
    setJobError('');
    setReconnecting(false);
    setReused(reusedSnapshot);
  }

  function start(result: StartAnalysisResult) {
    selectJob(result.job, result.reuse === 'snapshot');
    setRefresh((current) => current + 1);
  }

  function open(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('analysis', id);
    window.history.replaceState(null, '', url);
    setAnalysisId(id);
  }

  async function cancel() {
    if (!job) return;
    setCancelling(true);
    setJobError('');
    try {
      applyJob(
        await postJson<AnalysisJobRecord>(jobPath(job.id) + '/cancel', {}),
      );
    } catch (error) {
      setJobError(describeError(error));
    } finally {
      setCancelling(false);
    }
  }

  const repositoryNames = new Map(
    catalog?.repositories.map(({id, name}) => [id, name]),
  );
  const selected = catalog?.analyses.find(({id}) => id === analysisId);
  return (
    <div className="workspace-stack">
      <div className="import-layout">
        <div className="workspace-stack">
          <RepositoryImport onStart={start} />
          {job && (
            <JobProgress
              job={job}
              reused={reused}
              reconnecting={reconnecting}
              cancelling={cancelling}
              onOpen={open}
              onCancel={() => void cancel()}
            />
          )}
          {jobError && (
            <p className="error-text" role="alert">
              {jobError}
            </p>
          )}
        </div>
        <aside
          className="panel history-panel"
          aria-labelledby="history-heading"
        >
          <h2 id="history-heading">Stored analyses</h2>
          {catalogError ? (
            <div>
              <p className="error-text">{catalogError}</p>
              <button
                className="button"
                onClick={() => setRefresh((current) => current + 1)}
              >
                Reload analyses
              </button>
            </div>
          ) : !catalog ? (
            <p className="muted">Loading analyses…</p>
          ) : catalog.analyses.length === 0 ? (
            <p className="muted">Completed analyses will appear here.</p>
          ) : (
            <ul className="history-list">
              {catalog.analyses.map(
                ({id, repositoryId, branch, revision, metrics}) => (
                  <li key={id}>
                    <button
                      type="button"
                      className="history-row"
                      aria-current={id === analysisId ? 'true' : undefined}
                      onClick={() => open(id)}
                    >
                      <strong>
                        {repositoryNames.get(repositoryId) ?? repositoryId}
                      </strong>
                      <span>
                        {branch} · <code>{revision.slice(0, 12)}</code> ·{' '}
                        {metrics.fileCount}{' '}
                        {metrics.fileCount === 1 ? 'file' : 'files'}
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
          {catalog && catalog.jobs.length > 0 && (
            <details className="history-jobs">
              <summary>Recent jobs</summary>
              <ul className="history-list">
                {catalog.jobs.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="history-row"
                      onClick={() => {
                        selectJob(job?.id === item.id ? job : item);
                        setRefresh((current) => current + 1);
                      }}
                    >
                      <strong>
                        {item.source.owner}/{item.source.name}
                      </strong>
                      <span>
                        {jobLabels[item.state]} ·{' '}
                        <code>{item.source.revision.slice(0, 12)}</code>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>
      </div>
      {analysisId ? (
        <StoredAnalysisView
          key={analysisId}
          id={analysisId}
          repositoryName={
            selected && repositoryNames.get(selected.repositoryId)
          }
        />
      ) : (
        <Suspense
          fallback={<p className="graph-loading">Loading example graph…</p>}
        >
          <GraphPreview />
        </Suspense>
      )}
    </div>
  );
}
