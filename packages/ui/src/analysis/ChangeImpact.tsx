import {Badge, Button, Card} from '../components.tsx';
import {ArrowRight, GitFork} from 'lucide-react';
import {lazy, Suspense, useMemo, useState} from 'react';

import {buildScene, localDependencies} from '../explorer-model.ts';
import type {ExplorerModel} from '../explorer-model.ts';
import {number} from '../presentation.ts';
import {FileBrowser, FileButton, ResultList} from './AnalysisParts.tsx';

const GraphCanvas = lazy(() => import('../GraphCanvas.tsx'));
const noFolders = new Set<string>();
const ignoreFolder = () => {};

export function ChangeImpact({
  model,
  selected,
  onSelect,
  onInspect,
}: {
  model: ExplorerModel;
  selected: string | undefined;
  onSelect(id: string): void;
  onInspect(id: string): void;
}) {
  const [limit, setLimit] = useState(60);
  const [pathTarget, setPathTarget] = useState<string>();
  const file = selected ? model.files.get(selected) : undefined;
  const result = useMemo(() => {
    if (!file) return null;
    const reachable = model.queries.transitiveDependents(file.id);
    const reachableSet = new Set(reachable);
    const direct = model.queries
      .directDependents(file.id)
      .filter((id) => reachableSet.has(id));
    const directSet = new Set(direct);
    const lookup = (ids: string[]) =>
      ids.flatMap((id) => model.files.get(id) ?? []);
    return {
      direct: lookup(direct),
      indirect: lookup(reachable.filter((id) => !directSet.has(id))),
      scene: buildScene(model, {
        selected: file.id,
        impact: true,
        grouping: false,
        expanded: noFolders,
        limit,
        depth: Infinity,
        filter: localDependencies,
      }),
    };
  }, [file, model, limit]);

  const dependencyPath = useMemo(
    () =>
      file && pathTarget
        ? model.queries.dependencyPath(pathTarget, file.id)
        : [],
    [file, model, pathTarget],
  );

  return (
    <div className="space-y-4">
      <div className="view-heading">
        <div>
          <h2 className="view-title">Change impact</h2>
          <p className="view-caption">
            Trace which files could be affected by changing a source file.
          </p>
        </div>
      </div>
      <div className="impact-layout">
        <Card className="p-4 self-start" aria-labelledby="impact-select">
          <h3 className="panel-title mb-3" id="impact-select">
            Select a source file
          </h3>
          <FileBrowser model={model} selected={file?.id} onSelect={onSelect} />
        </Card>
        <div className="min-w-0 space-y-4">
          <div className="notice">
            <GitFork className="size-4 shrink-0 text-primary" aria-hidden />{' '}
            Static dependency paths indicate potential impact. Actual runtime
            behavior depends on how the affected code is used.
          </div>
          {file && result ? (
            <>
              <Card className="min-w-0">
                <div className="graph-toolbar">
                  <div>
                    <h3 className="panel-title break-all font-mono">
                      {file.path}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Arrows follow potential impact outward from the source.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onInspect(file.id)}
                  >
                    Inspect source <ArrowRight />
                  </Button>
                </div>
                <Suspense
                  fallback={
                    <p className="graph-loading">
                      Loading reverse dependency graph…
                    </p>
                  }
                >
                  <GraphCanvas
                    scene={result.scene}
                    selected={file.id}
                    onFile={onInspect}
                    onFolder={ignoreFolder}
                    label="Reverse dependency graph"
                  />
                </Suspense>
                <div className="graph-legend">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone="accent">Source</Badge>
                    <Badge tone="success">
                      {number.format(result.direct.length)} direct{' '}
                      {result.direct.length === 1 ? 'dependent' : 'dependents'}
                    </Badge>
                    <Badge className="border-sky-400/25 bg-sky-400/10 text-sky-300">
                      {number.format(result.indirect.length)} transitive{' '}
                      {result.indirect.length === 1
                        ? 'dependent'
                        : 'dependents'}
                    </Badge>
                  </div>
                  {result.scene.hiddenFiles > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {number.format(result.scene.hiddenFiles)} dependents
                        outside the viewport
                        {result.scene.omittedEdges > 0 &&
                          ' · Link limit reached'}
                      </span>
                      {limit < 180 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setLimit((value) => Math.min(180, value + 40))
                          }
                        >
                          Load more nodes
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </Card>
              {dependencyPath.length > 1 && (
                <Card className="p-4" aria-label="Dependency path">
                  <h3 className="panel-title">Shortest dependency path</h3>
                  <ol
                    className="mt-2 flex flex-wrap items-center gap-1"
                    aria-label="Files along dependency path"
                  >
                    {dependencyPath.map((id, index) => (
                      <li key={id} className="flex min-w-0 items-center">
                        {index > 0 && (
                          <ArrowRight className="size-3 shrink-0" aria-hidden />
                        )}
                        <FileButton
                          file={model.files.get(id)!}
                          onSelect={onInspect}
                        />
                      </li>
                    ))}
                  </ol>
                </Card>
              )}
              <div className="overview-grid">
                {(
                  [
                    ['Direct dependents', result.direct],
                    ['Transitive dependents', result.indirect],
                  ] as const
                ).map(([title, list]) => (
                  <Card key={title} className="p-4" aria-label={title}>
                    <h3 className="panel-title mb-3">{title}</h3>
                    <ResultList
                      key={file.id}
                      items={list}
                      empty="None in this snapshot."
                      render={(entry) => (
                        <li key={entry.id}>
                          <FileButton file={entry} onSelect={onInspect} />
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPathTarget(entry.id)}
                          >
                            Show dependency path
                          </Button>
                        </li>
                      )}
                    />
                  </Card>
                ))}
              </div>
            </>
          ) : (
            <Card className="p-7 text-sm text-muted-foreground">
              Choose a source file to see its reverse dependency graph.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
