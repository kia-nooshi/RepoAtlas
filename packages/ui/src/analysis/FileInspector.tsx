import type {AnalysisEdge, AnalysisFileNode} from '@repoatlas/graph';
import type {ImportedRepository} from '@repoatlas/shared';
import {Badge, Button, Card} from '../components.tsx';
import {ExternalLink, FileCode2, X} from 'lucide-react';
import {useMemo} from 'react';

import type {ExplorerModel} from '../explorer-model.ts';
import {githubSource, number} from '../presentation.ts';
import {
  EvidenceLink,
  FileButton,
  LanguageBadge,
  ResultList,
} from './AnalysisParts.tsx';

function DependencyEvidence({
  edge,
  direction,
  model,
  repository,
  revision,
  onSelect,
}: {
  edge: AnalysisEdge;
  direction: 'outgoing' | 'incoming';
  model: ExplorerModel;
  repository: ImportedRepository;
  revision: string;
  onSelect(id: string): void;
}) {
  const file = model.files.get(
    direction === 'outgoing' ? edge.targetId : edge.sourceId,
  );
  const source = model.files.get(edge.sourceId);
  return (
    <div className="min-w-0 space-y-1 py-2.5">
      {file ? (
        <FileButton file={file} onSelect={onSelect} />
      ) : (
        <code className="break-all text-xs">{edge.reference ?? edge.kind}</code>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{edge.kind}</span>
        <Badge tone={edge.status === 'unresolved' ? 'warning' : 'neutral'}>
          {edge.status}
        </Badge>
      </div>
      {source && (
        <EvidenceLink
          repository={repository}
          revision={revision}
          file={source}
          {...(edge.location && {location: edge.location})}
        />
      )}
    </div>
  );
}

export function FileInspector({
  file,
  model,
  repository,
  revision,
  onSelect,
  onClose,
  onImpact,
}: {
  file: AnalysisFileNode;
  model: ExplorerModel;
  repository: ImportedRepository;
  revision: string;
  onSelect(id: string): void;
  onClose(): void;
  onImpact(id: string): void;
}) {
  const relations = useMemo(() => {
    const direct = new Set(model.queries.directDependents(file.id));
    const transitive = model.queries
      .transitiveDependents(file.id)
      .filter((id) => !direct.has(id))
      .flatMap((id) => model.files.get(id) ?? []);
    const outgoing = model.outgoing.get(file.id) ?? [];
    const dependencies = new Set(model.queries.directDependencies(file.id));
    return {
      outgoing: outgoing.filter(({status}) => status !== 'unresolved'),
      incoming: model.incoming.get(file.id) ?? [],
      unresolved: outgoing.filter(({status}) => status === 'unresolved'),
      transitive,
      dependencies: [...dependencies].flatMap(
        (id) => model.files.get(id) ?? [],
      ),
      indirectDependencies: model.queries
        .transitiveDependencies(file.id)
        .filter((id) => !dependencies.has(id))
        .flatMap((id) => model.files.get(id) ?? []),
      declarations: model.declarations.get(file.id) ?? [],
      directCount: direct.size,
    };
  }, [file.id, model]);
  const source = githubSource(repository, revision, file.path);
  const sections = [
    {
      title: 'Direct imports',
      items: relations.outgoing,
      direction: 'outgoing',
      count: relations.outgoing.length,
    },
    {
      title: 'Direct dependents',
      items: relations.incoming,
      direction: 'incoming',
      count: relations.directCount,
    },
    {
      title: 'Unresolved references',
      items: relations.unresolved,
      direction: 'outgoing',
      count: relations.unresolved.length,
    },
  ] as const;

  return (
    <Card className="inspector" aria-labelledby="inspector-heading">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id="inspector-heading" className="panel-title">
          File inspector
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close file inspector"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex gap-2">
          <FileCode2
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden
          />
          <h3 className="break-all font-mono text-sm font-medium">
            {file.path}
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <LanguageBadge language={file.language} />
          {file.metadataType && <Badge>{file.metadataType}</Badge>}
        </div>
        {file.component && (
          <p className="break-all text-sm text-muted-foreground">
            Component {file.component}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onImpact(file.id)}
          >
            Analyze impact
          </Button>
          {source && (
            <Button asChild variant="ghost" size="sm">
              <a href={source} target="_blank" rel="noreferrer">
                Open on GitHub <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      </div>
      <div className="inspector-content space-y-5 p-4">
        {sections.map(({title, items, direction, count}) => (
          <section aria-label={title} key={title}>
            <h3 className="text-sm font-medium">
              {title}{' '}
              <span className="ml-1 text-xs text-muted-foreground">
                {number.format(count)}
              </span>
            </h3>
            <div className="mt-2">
              <ResultList
                items={items}
                empty="None in this snapshot."
                render={(edge, index) => (
                  <li key={index}>
                    <DependencyEvidence
                      edge={edge}
                      direction={direction}
                      model={model}
                      repository={repository}
                      revision={revision}
                      onSelect={onSelect}
                    />
                  </li>
                )}
              />
            </div>
          </section>
        ))}
        {(
          [
            ['Direct dependencies', relations.dependencies],
            ['Transitive dependencies', relations.indirectDependencies],
          ] as const
        ).map(([title, items]) => (
          <section key={title} aria-label={title}>
            <h3 className="text-sm font-medium">{title}</h3>
            <ResultList
              items={items}
              empty="None in this snapshot."
              render={(entry) => (
                <li key={entry.id}>
                  <FileButton file={entry} onSelect={onSelect} />
                </li>
              )}
            />
          </section>
        ))}
        <section aria-label="Detected declarations">
          <h3 className="text-sm font-medium">Detected declarations</h3>
          <ResultList
            items={relations.declarations}
            empty="No indexed declarations in this file."
            render={(entry) => (
              <li className="py-2" key={entry.id}>
                <code className="break-all text-xs">{entry.name}</code>{' '}
                <Badge>{entry.type ?? entry.kind}</Badge>
                <div>
                  <EvidenceLink
                    repository={repository}
                    revision={revision}
                    file={file}
                    {...(entry.location && {location: entry.location})}
                  />
                </div>
              </li>
            )}
          />
        </section>
        <section aria-label="Transitive dependents">
          <h3 className="text-sm font-medium">
            Transitive dependents{' '}
            <span className="ml-1 text-xs text-muted-foreground">
              {number.format(relations.transitive.length)}
            </span>
          </h3>
          <p className="my-2 text-xs text-muted-foreground">
            Files reached through intermediate dependencies.
          </p>
          <ResultList
            items={relations.transitive}
            empty="No indirect dependents."
            render={(entry) => (
              <li key={entry.id}>
                <FileButton file={entry} onSelect={onSelect} />
              </li>
            )}
          />
        </section>
      </div>
    </Card>
  );
}
