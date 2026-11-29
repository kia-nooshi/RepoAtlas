import type {AnalysisFileNode, SourceLocation} from '@repoatlas/graph';
import type {ImportedRepository} from '@repoatlas/shared';
import {Badge, Button, Input} from '../components.tsx';
import {ArrowUpRight, FileCode2, Search} from 'lucide-react';
import {useDeferredValue, useMemo, useState} from 'react';
import type {ReactNode} from 'react';

import type {ExplorerModel} from '../explorer-model.ts';
import {githubSource, languages, number} from '../presentation.ts';

export function ResultList<T>({
  items,
  render,
  empty,
  step = 12,
}: {
  items: readonly T[];
  render(item: T, index: number): ReactNode;
  empty: string;
  step?: number;
}) {
  const [limit, setLimit] = useState(step);
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-border">
        {items.slice(0, limit).map(render)}
      </ul>
      {items.length > limit && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => setLimit((value) => value + step)}
        >
          Show more ({number.format(items.length - limit)})
        </Button>
      )}
    </>
  );
}

export function LanguageBadge({
  language,
}: {
  language: AnalysisFileNode['language'];
}) {
  return (
    <Badge>
      <i
        className="size-2 rounded-full"
        style={{backgroundColor: languages[language].color}}
      />
      {languages[language].label}
    </Badge>
  );
}

export function FileButton({
  file,
  onSelect,
  active = false,
}: {
  file: AnalysisFileNode;
  onSelect(id: string): void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(file.id)}
      className="file-button group flex w-full items-center gap-2 rounded-md px-2 py-2 text-left font-mono text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <FileCode2
        className="size-3.5 shrink-0"
        style={{color: languages[file.language].color}}
        aria-hidden
      />
      <span className="min-w-0 break-all">{file.path}</span>
    </button>
  );
}

export function FileBrowser({
  model,
  selected,
  onSelect,
}: {
  model: ExplorerModel;
  selected: string | undefined;
  onSelect(id: string): void;
}) {
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const matches = useMemo(() => model.search(deferred), [model, deferred]);
  return (
    <div className="min-w-0 space-y-3">
      <label className="relative block">
        <span className="sr-only">Search files or modules</span>
        <Search
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
          aria-hidden
        />
        <Input
          className="pl-9"
          placeholder="Search files or modules"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="browser-results">
        <ResultList
          key={deferred}
          items={matches}
          empty="No files match your search."
          render={(file) => (
            <li key={file.id}>
              <FileButton
                file={file}
                onSelect={onSelect}
                active={file.id === selected}
              />
            </li>
          )}
        />
      </div>
    </div>
  );
}

export function EvidenceLink({
  repository,
  revision,
  file,
  location,
}: {
  repository: ImportedRepository;
  revision: string;
  file: AnalysisFileNode;
  location?: SourceLocation;
}) {
  if (!location) return null;
  const href = githubSource(repository, revision, file.path, location);
  const label = file.path + ':' + location.line + ':' + location.column;
  return href ? (
    <a
      className="evidence-link"
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={'View source at ' + label}
    >
      {label}
      <ArrowUpRight className="size-3 shrink-0" aria-hidden />
    </a>
  ) : (
    <span className="evidence-link">{label}</span>
  );
}
