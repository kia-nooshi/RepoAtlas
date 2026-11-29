import {REPOSITORIES_PATH} from '@repoatlas/shared';
import type {
  AnalysisOverview,
  ImportedRepository,
  StoredAnalysis,
} from '@repoatlas/shared';
import {Badge, Button} from '@repoatlas/ui';
import {RepositoryOverview as Overview} from '@repoatlas/ui/analysis/RepositoryOverview';
import {useState} from 'react';

import type {View} from '../navigation.ts';
import {dateLabel} from '../presentation.ts';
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
  return (
    <Overview
      analysis={analysis}
      repository={repository}
      onView={onView}
      onCycle={onCycle}
      historyContent={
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
                <p className="text-sm text-muted-foreground" aria-live="polite">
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
      }
    />
  );
}
