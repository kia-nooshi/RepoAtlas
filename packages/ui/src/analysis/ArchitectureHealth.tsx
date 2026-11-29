import type {AnalysisDiagnostic, AnalysisEdge} from '@repoatlas/graph';
import type {AnalysisFindings, ImportedRepository} from '@repoatlas/shared';
import {Badge, Button, Card} from '../components.tsx';
import {ArrowUpRight, CircleAlert, Repeat2} from 'lucide-react';
import {useMemo, useState} from 'react';

import type {ExplorerModel} from '../explorer-model.ts';
import {number} from '../presentation.ts';
import {EvidenceLink, ResultList} from './AnalysisParts.tsx';

interface LocatedFinding {
  text: string;
  location?: AnalysisEdge['location'];
}
interface FindingGroup {
  label: string;
  files: {fileId: string; items: LocatedFinding[]}[];
}

function group<T>(
  input: readonly T[],
  typeOf: (item: T) => string,
  fileOf: (item: T) => string,
  display: (item: T) => LocatedFinding,
): FindingGroup[] {
  const kinds = new Map<string, Map<string, LocatedFinding[]>>();
  for (const value of input) {
    const kind = typeOf(value);
    const file = fileOf(value);
    const locations = kinds.get(kind) ?? new Map<string, LocatedFinding[]>();
    kinds.set(kind, locations);
    const list = locations.get(file) ?? [];
    locations.set(file, list);
    list.push(display(value));
  }
  return [...kinds.entries()].map(([label, files]) => ({
    label,
    files: [...files.entries()].map(([fileId, items]) => ({fileId, items})),
  }));
}

function LocationGroup({
  group,
  model,
  repository,
  revision,
  onInspect,
}: {
  group: FindingGroup;
  model: ExplorerModel;
  repository: ImportedRepository;
  revision: string;
  onInspect(id: string): void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="rounded-lg border border-border"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
        {group.label}{' '}
        <span className="ml-1 text-xs text-muted-foreground">
          {number.format(group.files.length)}{' '}
          {group.files.length === 1 ? 'location' : 'locations'}
        </span>
      </summary>
      {expanded && (
        <div className="border-t border-border px-4 py-3">
          <ResultList
            items={group.files}
            empty="No locations."
            render={({fileId, items}) => {
              const file = model.files.get(fileId);
              return (
                <li key={fileId} className="py-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <code className="break-all text-xs">
                      {file?.path ?? (fileId || 'Repository scan')}
                    </code>
                    {file && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onInspect(file.id)}
                      >
                        Inspect file <ArrowUpRight />
                      </Button>
                    )}
                  </div>
                  <ResultList
                    items={items}
                    empty="No evidence."
                    step={6}
                    render={(item, index) => (
                      <li key={index} className="space-y-1 py-1.5">
                        <p className="break-all text-sm text-muted-foreground">
                          {item.text}
                        </p>
                        {file && (
                          <EvidenceLink
                            repository={repository}
                            revision={revision}
                            file={file}
                            {...(item.location && {location: item.location})}
                          />
                        )}
                      </li>
                    )}
                  />
                </li>
              );
            }}
          />
        </div>
      )}
    </details>
  );
}

export function ArchitectureHealth({
  model,
  findings,
  repository,
  revision,
  onCycle,
  onInspect,
}: {
  model: ExplorerModel;
  findings: AnalysisFindings;
  repository: ImportedRepository;
  revision: string;
  onCycle(index: number): void;
  onInspect(id: string): void;
}) {
  const groups = useMemo(
    () => ({
      unresolved: group<AnalysisEdge>(
        model.unresolved,
        ({kind}) => kind,
        ({sourceId}) => sourceId,
        ({reference, kind, location}) => ({
          text: reference ?? kind,
          ...(location && {location}),
        }),
      ),
      diagnostics: group<AnalysisDiagnostic>(
        findings.diagnostics.filter(
          ({code}) => code !== 'unresolved-reference',
        ),
        ({code}) => code,
        ({fileId}) => fileId ?? '',
        ({message, location}) => ({text: message, ...(location && {location})}),
      ),
    }),
    [model, findings],
  );
  return (
    <div className="space-y-4">
      <div className="view-heading">
        <div>
          <h2 className="view-title">Architecture health</h2>
          <p className="view-caption">
            Investigate dependency cycles, unresolved references, and analysis
            diagnostics.
          </p>
        </div>
      </div>
      <Card className="space-y-3 p-5" aria-labelledby="cycles-heading">
        <div className="flex items-center gap-2">
          <Repeat2 className="size-4 text-rose-300" aria-hidden />
          <h3 id="cycles-heading" className="panel-title">
            Dependency cycles
          </h3>
          <Badge tone={findings.cycles.length ? 'danger' : 'neutral'}>
            {number.format(findings.cycles.length)}
          </Badge>
        </div>
        <ResultList
          items={findings.cycles}
          empty="No dependency cycles detected."
          render={(cycle, index) => (
            <li
              key={cycle[0]}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="break-all font-mono text-sm">
                  {model.files.get(cycle[0]!)?.path ?? cycle[0]}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {cycle.length === 1
                    ? 'Self-dependency'
                    : number.format(cycle.length) + ' files in this cycle'}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onCycle(index)}
              >
                Show cycle in graph <ArrowUpRight />
              </Button>
            </li>
          )}
        />
      </Card>
      <Card className="space-y-3 p-5" aria-labelledby="unresolved-heading">
        <div className="flex items-center gap-2">
          <CircleAlert className="size-4 text-amber-300" aria-hidden />
          <h3 id="unresolved-heading" className="panel-title">
            Unresolved references
          </h3>
          <Badge tone={findings.unresolvedCount ? 'warning' : 'neutral'}>
            {number.format(findings.unresolvedCount)}
          </Badge>
        </div>
        <ResultList
          items={groups.unresolved}
          empty="No unresolved references."
          render={(item) => (
            <li key={item.label} className="py-2">
              <LocationGroup
                group={item}
                model={model}
                repository={repository}
                revision={revision}
                onInspect={onInspect}
              />
            </li>
          )}
        />
      </Card>
      <Card className="space-y-3 p-5" aria-labelledby="diagnostics-heading">
        <h3 id="diagnostics-heading" className="panel-title">
          Other analysis diagnostics
        </h3>
        <ResultList
          items={groups.diagnostics}
          empty="No other analysis diagnostics."
          render={(item) => (
            <li key={item.label} className="py-2">
              <LocationGroup
                group={item}
                model={model}
                repository={repository}
                revision={revision}
                onInspect={onInspect}
              />
            </li>
          )}
        />
      </Card>
      {model.ownership.length > 0 && (
        <Card className="space-y-3 p-5" aria-label="Metadata relationships">
          <h3 className="panel-title">Metadata relationships</h3>
          <ResultList
            items={model.ownership}
            empty="No metadata ownership relationships."
            render={(edge, index) => {
              const source = model.files.get(edge.sourceId);
              const target = model.files.get(edge.targetId);
              return (
                <li key={index} className="space-y-2 py-3 text-xs">
                  <Badge>{edge.kind}</Badge> <Badge>{edge.status}</Badge>
                  <div>
                    {source ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onInspect(source.id)}
                      >
                        {source.path}
                      </Button>
                    ) : (
                      (model.entities.get(edge.sourceId)?.name ?? edge.sourceId)
                    )}
                    {' → '}
                    {target ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onInspect(target.id)}
                      >
                        {target.path}
                      </Button>
                    ) : (
                      (model.entities.get(edge.targetId)?.name ??
                      edge.reference ??
                      edge.targetId)
                    )}
                  </div>
                </li>
              );
            }}
          />
        </Card>
      )}
    </div>
  );
}
