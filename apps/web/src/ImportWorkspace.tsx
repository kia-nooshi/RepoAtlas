import {
  JOBS_PATH,
  REPOSITORIES_PATH,
  jobPath,
  publicAnalysisPath,
} from '@repoatlas/shared';
import type {
  AnalysisJobRecord,
  LibraryRepository,
  PublicAnalysisStatus,
  StartAnalysisResult,
} from '@repoatlas/shared';
import {Badge, Button, Card, Input} from '@repoatlas/ui';
import {ArrowUpRight, GitBranch, GitFork, Plus, Search} from 'lucide-react';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {describeError, postJson, requestJson, terminal} from './import-api.ts';
import {JobProgress, jobLabels} from './JobProgress.tsx';
import {RepositoryImport} from './RepositoryImport.tsx';
import type {RepositoryTarget} from './navigation.ts';
import {dateLabel, number} from './presentation.ts';

export function ImportWorkspace({
  onOpen,
  target,
}: {
  onOpen(id: string): void;
  target?: RepositoryTarget;
}) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [catalog, setCatalog] = useState<{
    repositories: LibraryRepository[];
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
      requestJson<LibraryRepository[]>(REPOSITORIES_PATH, options),
      requestJson<AnalysisJobRecord[]>(JOBS_PATH, options),
    ])
      .then(([repositories, jobs]) => {
        if (controller.signal.aborted) return;
        setCatalog({repositories});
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

  useEffect(() => {
    if (!target?.revision) return;
    const controller = new AbortController();
    void requestJson<PublicAnalysisStatus>(
      publicAnalysisPath(target.url, target.revision),
      {signal: controller.signal},
    )
      .then(({analysis, job}) => {
        if (controller.signal.aborted) return;
        if (analysis) onOpen(analysis.id);
        else if (job) setJob(job);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setJobError(describeError(error));
      });
    return () => controller.abort();
  }, [onOpen, target]);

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

  const active =
    catalog?.repositories.some(
      ({latestJob}) => latestJob && !terminal(latestJob.state),
    ) ?? false;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setRefresh((value) => value + 1), 4_000);
    return () => clearInterval(timer);
  }, [active]);
  const repositories = useMemo(
    () =>
      catalog?.repositories.filter(({name}) =>
        name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [catalog, query],
  );

  async function showJob(id: string) {
    try {
      const record = await requestJson<AnalysisJobRecord>(jobPath(id));
      selectJob(record);
    } catch (error) {
      setJobError(describeError(error));
    }
  }

  return (
    <div className="space-y-5">
      <header className="analysis-heading">
        <div>
          <h1 className="page-title">Repository library</h1>
          <p className="view-caption">
            Import a public repository or pick up a saved analysis.
          </p>
        </div>
        <Button
          type="button"
          onClick={() => document.getElementById('github-url')?.focus()}
        >
          <Plus /> Import repository
        </Button>
      </header>
      <div className="library-layout">
        <Card
          aria-labelledby="repositories-heading"
          className="overflow-hidden"
        >
          <div className="library-toolbar">
            <div className="flex items-center gap-2">
              <h2 id="repositories-heading" className="panel-title">
                Repositories
              </h2>
              {catalog && (
                <Badge>{number.format(catalog.repositories.length)}</Badge>
              )}
            </div>
            <label className="relative w-full sm:w-56">
              <span className="sr-only">Search repositories</span>
              <Search
                className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
                aria-hidden
              />
              <Input
                className="pl-9"
                placeholder="Search repositories"
                disabled={!catalog?.repositories.length}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          </div>
          {catalogError && (
            <div className="p-5" role="alert">
              <p className="mb-3 text-sm text-rose-300">{catalogError}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRefresh((current) => current + 1)}
              >
                Reload repositories
              </Button>
            </div>
          )}
          {!catalog && !catalogError && (
            <p className="p-6 text-sm text-muted-foreground" aria-live="polite">
              Loading repositories…
            </p>
          )}
          {catalog?.repositories.length === 0 && (
            <div className="library-empty">
              <div className="empty-glyph">
                <GitFork aria-hidden />
              </div>
              <h3>No repositories imported</h3>
              <p>
                Check a GitHub URL and start an analysis. Your completed
                snapshots will appear here.
              </p>
            </div>
          )}
          {catalog &&
            catalog.repositories.length > 0 &&
            repositories?.length === 0 && (
              <p className="p-6 text-sm text-muted-foreground">
                No repositories match your search.
              </p>
            )}
          {repositories && repositories.length > 0 && (
            <ul className="divide-y divide-border">
              {repositories.map((repository) => {
                const current =
                  job?.id === repository.latestJob?.id
                    ? job
                    : repository.latestJob;
                const state =
                  current?.state ??
                  (repository.latestAnalysis ? 'completed' : null);
                const latest = repository.latestAnalysis;
                return (
                  <li className="repository-row" key={repository.id}>
                    <div className="repository-icon">
                      <GitFork aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-all font-medium">
                        {repository.name}
                      </h3>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {repository.defaultBranch && (
                          <>
                            <GitBranch className="size-3.5" aria-hidden />
                            {repository.defaultBranch}
                          </>
                        )}
                        {latest && (
                          <>
                            <span>·</span>
                            <code>{latest.revision.slice(0, 12)}</code>
                            <span>·</span>
                            {number.format(latest.metrics.fileCount)} files
                          </>
                        )}
                      </p>
                      {latest && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {dateLabel(latest.createdAt)}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          state === 'completed'
                            ? 'success'
                            : state === 'failed'
                              ? 'danger'
                              : state === 'cancelled' || state === null
                                ? 'neutral'
                                : 'accent'
                        }
                      >
                        {state ? jobLabels[state] : 'Awaiting analysis'}
                      </Badge>
                      {current && state !== 'completed' && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void showJob(current.id)}
                        >
                          View job
                        </Button>
                      )}
                      {latest && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={'Open analysis for ' + repository.name}
                          onClick={() => onOpen(latest.id)}
                        >
                          Open analysis <ArrowUpRight />
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <div className="min-w-0 space-y-4">
          <RepositoryImport onStart={start} {...(target && {target})} />
          {job && (
            <JobProgress
              job={job}
              reused={reused}
              reconnecting={reconnecting}
              cancelling={cancelling}
              onOpen={onOpen}
              onCancel={() => void cancel()}
            />
          )}
          {jobError && (
            <p role="alert" className="error-text">
              {jobError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
