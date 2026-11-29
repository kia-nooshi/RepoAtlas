import type {AnalysisGraph} from '@repoatlas/graph';
import {REPOSITORIES_PATH, analysisPath} from '@repoatlas/shared';
import type {
  AnalysisFindings,
  AnalysisOverview,
  ImportedRepository,
} from '@repoatlas/shared';
import {Button, Card} from '@repoatlas/ui';
import {ArchitectureExplorer} from '@repoatlas/ui/analysis/ArchitectureExplorer';
import {ArchitectureHealth} from '@repoatlas/ui/analysis/ArchitectureHealth';
import {ChangeImpact} from '@repoatlas/ui/analysis/ChangeImpact';
import {RepositoryOverview} from '@repoatlas/ui/analysis/RepositoryOverview';
import {createExplorerModel} from '@repoatlas/ui/explorer-model';
import {useMemo, useState} from 'react';

import {useApiResource} from './hooks.ts';
import type {Settings} from './settings.ts';

const views = [
  ['overview', 'Overview'],
  ['architecture', 'Explorer'],
  ['impact', 'Impact'],
  ['health', 'Health'],
] as const;

type View = (typeof views)[number][0];

export function Analysis({
  settings,
  snapshotId,
  pageFile,
}: {
  settings: Settings;
  snapshotId: string;
  pageFile?: string;
}) {
  const [view, setView] = useState<View>('overview');
  const [selected, setSelected] = useState<string>();
  const [cycle, setCycle] = useState<number>();
  const [graphRequested, requestGraph] = useState(false);
  const [findingsRequested, requestFindings] = useState(false);
  const path = analysisPath(snapshotId);
  const overview = useApiResource<AnalysisOverview>(settings, path);
  const analysis = overview.data;
  const imported = useApiResource<ImportedRepository>(
    settings,
    analysis
      ? REPOSITORIES_PATH + '/' + encodeURIComponent(analysis.repositoryId)
      : undefined,
  );
  const repository = imported.data;
  const graph = useApiResource<AnalysisGraph>(
    settings,
    graphRequested ? path + '/graph' : undefined,
  );
  const findings = useApiResource<AnalysisFindings>(
    settings,
    findingsRequested ? path + '/findings' : undefined,
  );
  const model = useMemo(
    () => graph.data && createExplorerModel(graph.data),
    [graph.data],
  );
  const file =
    selected ?? (pageFile && model?.files.has(pageFile) ? pageFile : undefined);
  const error = [
    overview,
    imported,
    ...(view === 'overview' ? [] : [graph]),
    ...(view === 'health' || cycle !== undefined ? [findings] : []),
  ].find((resource) => resource.error);
  const loading =
    !analysis ||
    !repository ||
    (view !== 'overview' && !model) ||
    ((view === 'health' || cycle !== undefined) && !findings.data);

  function navigate(next: View, target?: string, group?: number) {
    if (next !== 'overview') requestGraph(true);
    if (next === 'health' || group !== undefined) requestFindings(true);
    setView(next);
    setSelected(target);
    setCycle(group);
  }

  const inspect = (id: string) => navigate('architecture', id);
  const impact = (id: string) => navigate('impact', id);
  const openCycle = (index: number) =>
    navigate('architecture', undefined, index);

  return (
    <section className="min-w-0 space-y-4" aria-label="Repository analysis">
      <nav className="extension-nav" aria-label="Analysis views">
        {views.map(([id, title]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="ghost"
            aria-current={id === view ? 'page' : undefined}
            onClick={() => navigate(id, selected)}
          >
            {title}
          </Button>
        ))}
      </nav>
      {error ? (
        <Card className="space-y-2 p-4" role="alert">
          <p>{error.error}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={error.retry}
          >
            Retry
          </Button>
        </Card>
      ) : loading ? (
        <p role="status" className="muted">
          Loading analysis data…
        </p>
      ) : (
        <>
          {view === 'overview' && (
            <RepositoryOverview
              analysis={analysis}
              repository={repository}
              onView={navigate}
              onCycle={openCycle}
            />
          )}
          {model && view === 'architecture' && (
            <ArchitectureExplorer
              model={model}
              repository={repository}
              revision={analysis.revision}
              selected={file}
              cycle={
                cycle === undefined ? undefined : findings.data?.cycles[cycle]
              }
              onSelect={inspect}
              onClear={() => navigate('architecture', '')}
              onImpact={impact}
            />
          )}
          {model && view === 'impact' && (
            <ChangeImpact
              model={model}
              selected={file}
              onSelect={impact}
              onInspect={inspect}
            />
          )}
          {model && findings.data && view === 'health' && (
            <ArchitectureHealth
              model={model}
              repository={repository}
              revision={analysis.revision}
              findings={findings.data}
              onCycle={openCycle}
              onInspect={inspect}
            />
          )}
        </>
      )}
    </section>
  );
}
