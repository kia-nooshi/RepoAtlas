import {REPOSITORIES_PATH} from '@repoatlas/shared';
import type {
  AnalysisOverview,
  ImportedRepository,
  StoredAnalysis,
} from '@repoatlas/shared';
import {Badge, Button, Card} from '@repoatlas/ui';
import {
  ArrowRight,
  CircleAlert,
  Clock3,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Repeat2,
} from 'lucide-react';
import {useState} from 'react';

import type {View} from '../navigation.ts';
import {
  dateLabel,
  durationLabel,
  githubCommit,
  languages,
  number,
} from '../presentation.ts';
import {useResource} from '../use-resource.ts';
import {ResultList} from './AnalysisParts.tsx';

export function RepositoryOverview({
  analysis,
  repository,
  onView,
  onCycle,
  onOpen,
}: {
  analysis: AnalysisOverview;
  repository: ImportedRepository;
  onView(view: View): void;
  onCycle(index: number): void;
  onOpen(id: string): void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useResource<StoredAnalysis[]>(
    historyOpen
      ? REPOSITORIES_PATH +
          '/' +
          encodeURIComponent(repository.id) +
          '/analyses'
      : null,
  );
  const {metrics} = analysis;
  const commit = githubCommit(repository, analysis.revision);
  const stats = [
    {
      label: 'Analyzed files',
      value: metrics.fileCount,
      icon: FileCode2,
      tone: 'text-sky-300',
    },
    {
      label: 'Dependencies',
      value: analysis.dependencyCount,
      icon: GitFork,
      tone: 'text-violet-300',
    },
    {
      label: 'Unresolved',
      value: metrics.unresolvedCount,
      icon: CircleAlert,
      tone: 'text-amber-300',
    },
    {
      label: 'Dependency cycles',
      value: metrics.cycleCount,
      icon: Repeat2,
      tone: 'text-rose-300',
    },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map(({label, value, icon: Icon, tone}) => (
          <Card key={label} className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span>{label}</span>
              <Icon className={'size-4 shrink-0 ' + tone} aria-hidden />
            </div>
            <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight">
              {number.format(value)}
            </p>
          </Card>
        ))}
      </div>
      <div className="overview-grid">
        <Card aria-labelledby="languages-heading" className="p-5">
          <h2 id="languages-heading" className="panel-title">
            Language distribution
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Share of analyzed files.
          </p>
          {analysis.languages.length > 0 ? (
            <>
              <div
                className="mt-5 flex h-2.5 gap-1 overflow-hidden rounded-full"
                aria-hidden
              >
                {analysis.languages.map(({language, fileCount}) => (
                  <div
                    key={language}
                    style={{
                      backgroundColor: languages[language].color,
                      flexGrow: fileCount,
                    }}
                  />
                ))}
              </div>
              <ul className="mt-3 divide-y divide-border">
                {analysis.languages.map(({language, fileCount}) => {
                  const percent = metrics.fileCount
                    ? fileCount / metrics.fileCount
                    : 0;
                  return (
                    <li
                      key={language}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <span className="flex items-center gap-2">
                        <i
                          className="size-2 rounded-full"
                          style={{backgroundColor: languages[language].color}}
                        />
                        {languages[language].label}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {number.format(fileCount)} ·{' '}
                        {percent.toLocaleString(undefined, {
                          style: 'percent',
                          maximumFractionDigits: 1,
                        })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              This snapshot contains no supported files.
            </p>
          )}
        </Card>
        <Card aria-labelledby="snapshot-heading" className="p-5">
          <h2 id="snapshot-heading" className="panel-title">
            Snapshot
          </h2>
          <dl className="mt-3 divide-y divide-border text-sm">
            <div className="snapshot-row">
              <dt>
                <GitBranch /> Branch
              </dt>
              <dd>{analysis.branch}</dd>
            </div>
            <div className="snapshot-row">
              <dt>
                <GitCommitHorizontal /> Commit SHA
              </dt>
              <dd>
                {commit ? (
                  <a
                    className="text-link break-all font-mono text-xs"
                    href={commit}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {analysis.revision}
                  </a>
                ) : (
                  <code className="break-all">{analysis.revision}</code>
                )}
              </dd>
            </div>
            <div className="snapshot-row">
              <dt>
                <Clock3 /> Analysis duration
              </dt>
              <dd className="font-mono text-xs">
                {durationLabel(analysis.durationMs)}
              </dd>
            </div>
            <div className="snapshot-row">
              <dt>Completed</dt>
              <dd>{dateLabel(analysis.createdAt)}</dd>
            </div>
          </dl>
          <details
            className="mt-2 border-t border-border pt-3"
            onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
          >
            <summary className="text-sm font-medium text-muted-foreground">
              Analysis history
            </summary>
            {historyOpen && (
              <div className="mt-3">
                {history.error ? (
                  <div role="alert" className="space-y-2">
                    <p className="text-sm text-rose-300">{history.error}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={history.retry}
                    >
                      Retry history
                    </Button>
                  </div>
                ) : !history.data ? (
                  <p
                    className="text-sm text-muted-foreground"
                    aria-live="polite"
                  >
                    Loading snapshots…
                  </p>
                ) : (
                  <ResultList
                    items={history.data}
                    empty="No saved snapshots."
                    step={6}
                    render={(snapshot) => (
                      <li
                        key={snapshot.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div className="min-w-0 text-xs text-muted-foreground">
                          <p className="break-all font-mono text-foreground">
                            {snapshot.branch} · {snapshot.revision.slice(0, 12)}
                          </p>
                          <p className="mt-0.5">
                            {dateLabel(snapshot.createdAt)}
                          </p>
                        </div>
                        {snapshot.id === analysis.id ? (
                          <Badge>Current snapshot</Badge>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onOpen(snapshot.id)}
                          >
                            Open snapshot
                          </Button>
                        )}
                      </li>
                    )}
                  />
                )}
              </div>
            )}
          </details>
        </Card>
      </div>
      <Card aria-labelledby="overview-health" className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="overview-health" className="panel-title">
              Architecture findings
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {number.format(metrics.diagnosticCount)} analysis diagnostics
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => onView('health')}
          >
            View findings <ArrowRight />
          </Button>
        </div>
        {analysis.cyclePreview.length > 0 ? (
          <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
            {analysis.cyclePreview.map((cycle, index) => (
              <li
                key={cycle[0]}
                className="flex flex-wrap items-center justify-between gap-2 p-3"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge tone="danger">Cycle</Badge>
                  <span className="break-all font-mono text-xs">
                    {cycle[0]}
                  </span>
                  {cycle.length > 1 && (
                    <span className="text-xs text-muted-foreground">
                      +{cycle.length - 1} more
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onCycle(index)}
                >
                  Inspect cycle
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            No dependency cycles detected.
          </p>
        )}
      </Card>
    </div>
  );
}
