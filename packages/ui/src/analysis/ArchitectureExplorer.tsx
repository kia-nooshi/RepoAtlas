import type {ImportedRepository} from '@repoatlas/shared';
import {Badge, Button, Card} from '../components.tsx';
import {ChevronRight, Folder, Network, ScanLine} from 'lucide-react';
import {lazy, Suspense, useMemo, useState} from 'react';

import {buildScene, localDependencies} from '../explorer-model.ts';
import type {EdgeFilter, ExplorerModel} from '../explorer-model.ts';
import {languages, number} from '../presentation.ts';
import {FileBrowser, ResultList} from './AnalysisParts.tsx';
import {FileInspector} from './FileInspector.tsx';

const GraphCanvas = lazy(() => import('../GraphCanvas.tsx'));
const initialLimit = 72;
const maxNodes = 180;

export function ArchitectureExplorer({
  model,
  repository,
  revision,
  selected,
  cycle,
  onSelect,
  onClear,
  onImpact,
}: {
  model: ExplorerModel;
  repository: ImportedRepository;
  revision: string;
  selected: string | undefined;
  cycle: readonly string[] | undefined;
  onSelect(id: string): void;
  onClear(): void;
  onImpact(id: string): void;
}) {
  const [filters, setFilters] = useState<EdgeFilter>(localDependencies);
  const [grouping, setGrouping] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [depth, setDepth] = useState(1);
  const [limit, setLimit] = useState(initialLimit);
  const file = selected ? model.files.get(selected) : undefined;
  const focused = Boolean(file || cycle?.length);
  const scene = useMemo(
    () =>
      buildScene(model, {
        ...(file && {selected: file.id}),
        ...(cycle && {cycle}),
        grouping,
        expanded,
        depth,
        limit,
        filter: filters,
      }),
    [model, file, cycle, grouping, expanded, depth, limit, filters],
  );

  function toggle(folder: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <div className="view-heading">
        <div>
          <h2 className="view-title">Architecture explorer</h2>
          <p className="view-caption">
            Follow directed dependencies across source files and directories.
          </p>
        </div>
        {focused && (
          <Button type="button" variant="outline" onClick={onClear}>
            {cycle ? 'Exit cycle view' : 'Clear focus'}
          </Button>
        )}
      </div>
      <div className="explorer-layout" data-inspector={Boolean(file)}>
        <Card
          className="file-browser p-4"
          aria-label="File and directory navigation"
        >
          <h3 className="panel-title mb-3">Files</h3>
          <FileBrowser model={model} selected={file?.id} onSelect={onSelect} />
          {!focused && grouping && model.groups.length > 0 && (
            <details className="mt-4 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium">
                Directory groups
              </summary>
              <ResultList
                items={model.groups}
                empty="No directories."
                step={8}
                render={({name, members}) => (
                  <li key={name}>
                    <button
                      type="button"
                      className="group-control"
                      aria-expanded={expanded.has(name)}
                      onClick={() => toggle(name)}
                    >
                      <ChevronRight className="size-3.5 shrink-0" />
                      <Folder className="size-3.5 shrink-0" />
                      <span className="flex-1 break-all text-left">{name}</span>
                      <span>{number.format(members.length)}</span>
                    </button>
                  </li>
                )}
              />
            </details>
          )}
        </Card>
        <Card className="min-w-0 self-start" aria-label="Dependency graph">
          <div className="graph-toolbar">
            <div className="flex flex-wrap items-center gap-2">
              <Network className="size-4 text-primary" aria-hidden />
              <h3 className="panel-title">
                {cycle
                  ? 'Dependency cycle'
                  : file
                    ? 'File neighborhood'
                    : 'Dependency graph'}
              </h3>
              {cycle && (
                <Badge tone="danger">{cycle.length} cycle members</Badge>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-2.5">
              <label className="control-label">
                Resolution
                <select
                  value={filters.status}
                  onChange={(event) =>
                    setFilters((previous) => ({
                      ...previous,
                      status: event.target.value as EdgeFilter['status'],
                    }))
                  }
                >
                  <option value="all">All local</option>
                  <option value="resolved">Resolved</option>
                  <option value="inferred">Inferred</option>
                </select>
              </label>
              <label className="control-label">
                Dependency type
                <select
                  value={filters.kind}
                  onChange={(event) =>
                    setFilters((previous) => ({
                      ...previous,
                      kind: event.target.value,
                    }))
                  }
                >
                  <option value="">All types</option>
                  {model.kinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </label>
              {file && !cycle && (
                <label className="control-label">
                  Neighborhood
                  <select
                    value={depth}
                    onChange={(event) => setDepth(Number(event.target.value))}
                  >
                    <option value={1}>1 hop</option>
                    <option value={2}>2 hops</option>
                    <option value={3}>3 hops</option>
                  </select>
                </label>
              )}
              {!focused && (
                <label className="check-control">
                  <input
                    type="checkbox"
                    checked={grouping}
                    onChange={(event) => setGrouping(event.target.checked)}
                  />{' '}
                  Group by directory
                </label>
              )}
            </div>
          </div>
          {scene.nodes.length > 0 ? (
            <Suspense
              fallback={
                <p className="graph-loading">Loading graph renderer…</p>
              }
            >
              <GraphCanvas
                scene={scene}
                selected={file?.id}
                onFile={onSelect}
                onFolder={toggle}
                label={
                  cycle
                    ? 'Dependency cycle graph'
                    : file
                      ? 'Focused dependency graph'
                      : 'Repository dependency graph'
                }
              />
            </Suspense>
          ) : (
            <div className="graph-loading">No source files to display.</div>
          )}
          <div className="graph-legend">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {Object.entries(languages)
                .filter(([language]) =>
                  scene.nodes.some(
                    ({fileId}) =>
                      fileId && model.files.get(fileId)?.language === language,
                  ),
                )
                .map(([id, language]) => (
                  <span key={id} className="inline-flex items-center gap-1.5">
                    <i
                      className="size-2 rounded-full"
                      style={{backgroundColor: language.color}}
                    />
                    {language.label}
                  </span>
                ))}
              {!focused && grouping && (
                <span>Click a directory to expand or collapse it.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                {scene.nodes.length} nodes · {scene.edges.length} links
                {scene.hiddenFiles > 0 &&
                  ' · ' +
                    number.format(scene.hiddenFiles) +
                    ' files outside expanded nodes'}
                {scene.omittedEdges > 0 && ' · Link limit reached'}
              </p>
              {scene.canLoadMore && limit < maxNodes && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setLimit((value) => Math.min(maxNodes, value + 36))
                  }
                >
                  Load more nodes
                </Button>
              )}
            </div>
          </div>
        </Card>
        {file ? (
          <FileInspector
            key={file.id}
            file={file}
            model={model}
            repository={repository}
            revision={revision}
            onSelect={onSelect}
            onClose={onClear}
            onImpact={onImpact}
          />
        ) : (
          <Card className="inspector-empty p-4" aria-label="File inspector">
            <ScanLine className="mb-3 size-5 text-primary" aria-hidden />
            <h3 className="panel-title">File inspector</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Select a file in the graph or file list to inspect its dependency
              evidence.
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
