import type {AnalysisGraph} from '@repoatlas/graph';
import {REPOSITORIES_PATH, analysisPath} from '@repoatlas/shared';
import type {
  AnalysisFindings,
  AnalysisOverview,
  ImportedRepository,
} from '@repoatlas/shared';
import {Badge, Button, Card} from '@repoatlas/ui';
import {ArrowLeft, GitBranch} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {createExplorerModel} from '../explorer-model.ts';
import type {DashboardRoute, Navigate, View} from '../navigation.ts';
import {useResource} from '../use-resource.ts';
import {ArchitectureExplorer} from './ArchitectureExplorer.tsx';
import {ArchitectureHealth} from './ArchitectureHealth.tsx';
import {ChangeImpact} from './ChangeImpact.tsx';
import {RepositoryOverview} from './RepositoryOverview.tsx';

export function AnalysisWorkspace({
  id,
  route,
  navigate,
}: {
  id: string;
  route: DashboardRoute;
  navigate: Navigate;
}) {
  const path = analysisPath(id);
  const analysisResource = useResource<AnalysisOverview>(path);
  const analysis = analysisResource.data;
  const repositoryResource = useResource<ImportedRepository>(
    analysis
      ? REPOSITORIES_PATH + '/' + encodeURIComponent(analysis.repositoryId)
      : null,
  );
  const [graphRequested, requestGraph] = useState(false);
  const [findingsRequested, requestFindings] = useState(false);
  const needsGraph = route.view !== 'overview';
  const needsFindings = route.view === 'health' || route.cycle !== null;
  const graph = useResource<AnalysisGraph>(
    needsGraph || graphRequested ? path + '/graph' : null,
  );
  const findings = useResource<AnalysisFindings>(
    needsFindings || findingsRequested ? path + '/findings' : null,
  );
  const model = useMemo(
    () => (graph.data ? createExplorerModel(graph.data) : undefined),
    [graph.data],
  );

  useEffect(() => {
    if (needsGraph) requestGraph(true);
  }, [needsGraph]);
  useEffect(() => {
    if (needsFindings) requestFindings(true);
  }, [needsFindings]);

  const repository = repositoryResource.data;
  const overview = () => navigate({view: 'overview', file: null, cycle: null});
  const cycle = (index: number) =>
    navigate({view: 'architecture', cycle: index, file: null});
  const navigateTo = (view: View) => navigate({view, cycle: null});
  const inspect = (id: string) =>
    navigate({view: 'architecture', file: id, cycle: null});
  const target = (id: string) =>
    navigate({view: 'impact', file: id, cycle: null});
  const error = [
    analysisResource,
    repositoryResource,
    ...(needsGraph ? [graph] : []),
    ...(needsFindings ? [findings] : []),
  ].find(({error}) => error);
  const members =
    route.cycle !== null ? findings.data?.cycles[route.cycle] : undefined;
  const viewNeedsData =
    needsGraph && (!model || (needsFindings && !findings.data));

  if (error)
    return (
      <Card role="alert" className="space-y-4 p-5">
        <h1 className="panel-title">Could not open this analysis</h1>
        <p className="text-sm text-rose-300">{error.error}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={error.retry}>
            Try again
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate({analysis: null})}
          >
            Back to library
          </Button>
        </div>
      </Card>
    );
  if (!repository || !analysis)
    return (
      <Card className="p-5 text-sm text-muted-foreground" role="status">
        Loading repository overview…
      </Card>
    );

  return (
    <div className="space-y-5">
      <header className="analysis-heading">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              {repository.sourceKind === 'github'
                ? 'GitHub repository'
                : 'Local repository'}
            </Badge>
            <span className="flex items-center gap-1.5 break-all font-mono text-xs text-muted-foreground">
              <GitBranch className="size-3.5 shrink-0" />
              {analysis.branch} · {analysis.revision.slice(0, 12)}
            </span>
          </div>
          <h1 className="page-title mt-3 break-all">{repository.name}</h1>
        </div>
        {route.view !== 'overview' && (
          <Button type="button" variant="outline" onClick={overview}>
            <ArrowLeft /> Back to overview
          </Button>
        )}
      </header>
      {route.view === 'overview' && (
        <RepositoryOverview
          analysis={analysis}
          repository={repository}
          onView={navigateTo}
          onCycle={cycle}
          onOpen={(analysis) =>
            navigate({analysis, view: 'overview', file: null, cycle: null})
          }
        />
      )}
      {viewNeedsData && (
        <Card className="p-5 text-sm text-muted-foreground" role="status">
          Loading analysis data…
        </Card>
      )}
      {!viewNeedsData && model && route.view === 'architecture' && (
        <ArchitectureExplorer
          model={model}
          repository={repository}
          revision={analysis.revision}
          selected={route.file ?? undefined}
          cycle={members}
          onSelect={(id) =>
            navigate({
              file: id,
              cycle: members?.includes(id) ? route.cycle : null,
            })
          }
          onClear={() => navigate({file: null, cycle: null})}
          onImpact={target}
        />
      )}
      {!viewNeedsData && model && route.view === 'impact' && (
        <ChangeImpact
          model={model}
          selected={route.file ?? undefined}
          onSelect={(id) => navigate({file: id})}
          onInspect={inspect}
        />
      )}
      {!viewNeedsData && model && findings.data && route.view === 'health' && (
        <ArchitectureHealth
          model={model}
          findings={findings.data}
          repository={repository}
          revision={analysis.revision}
          onCycle={cycle}
          onInspect={inspect}
        />
      )}
    </div>
  );
}
