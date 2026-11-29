// @vitest-environment jsdom
import type {AnalysisGraph} from '@repoatlas/graph';
import type {AnalysisOverview, ImportedRepository} from '@repoatlas/shared';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {ArchitectureHealth} from '../src/analysis/ArchitectureHealth.tsx';
import {FileInspector} from '../src/analysis/FileInspector.tsx';
import {RepositoryOverview} from '../src/analysis/RepositoryOverview.tsx';
import {createExplorerModel} from '../src/explorer-model.ts';

afterEach(cleanup);

const revision = 'abcde'.repeat(8);
const repository: ImportedRepository = {
  id: 'github:1',
  name: 'example/fixture',
  sourceKind: 'github',
  sourceLocation: 'https://github.com/example/fixture',
  defaultBranch: 'main',
  createdAt: '2026-11-27T20:00:00.000Z',
};
const analysis: AnalysisOverview = {
  id: 'snapshot',
  repositoryId: repository.id,
  branch: 'main',
  revision,
  analyzerVersion: '1',
  createdAt: '2026-11-27T20:00:30.000Z',
  durationMs: 4310,
  dependencyCount: 4,
  cyclePreview: [['src/a.ts', 'src/b.js']],
  languages: [
    {language: 'typescript', fileCount: 2},
    {language: 'javascript', fileCount: 1},
  ],
  metrics: {
    fileCount: 3,
    edgeCount: 4,
    entityCount: 1,
    diagnosticCount: 1,
    unresolvedCount: 1,
    cycleCount: 1,
  },
};
const graph: AnalysisGraph = {
  schemaVersion: 1,
  files: [
    {id: 'src/a.ts', path: 'src/a.ts', language: 'typescript'},
    {
      id: 'src/b.js',
      path: 'src/b.js',
      language: 'javascript',
      metadataType: 'lwc-bundle',
      component: 'summary',
    },
    {id: 'features/c.ts', path: 'features/c.ts', language: 'typescript'},
  ],
  edges: [
    {
      sourceId: 'src/b.js',
      targetId: 'src/a.ts',
      category: 'dependency',
      kind: 'import',
      status: 'resolved',
      location: {line: 3, column: 7},
    },
    {
      sourceId: 'src/a.ts',
      targetId: 'src/b.js',
      category: 'dependency',
      kind: 'import',
      status: 'resolved',
    },
    {
      sourceId: 'features/c.ts',
      targetId: 'src/b.js',
      category: 'dependency',
      kind: 'import',
      status: 'inferred',
    },
    {
      sourceId: 'src/a.ts',
      targetId: 'missing',
      category: 'dependency',
      kind: 'import',
      status: 'unresolved',
      reference: './missing',
      location: {line: 12, column: 2},
    },
  ],
  entities: [
    {id: 'module', kind: 'module', name: '@fixture/source', fileId: 'src/a.ts'},
  ],
  diagnostics: [],
};
const model = createExplorerModel(graph);

describe('Persisted analysis views', () => {
  it('uses received metrics, duration, SHA, and cycle actions', () => {
    const onCycle = vi.fn();
    render(
      <RepositoryOverview
        analysis={analysis}
        repository={repository}
        onView={vi.fn()}
        onCycle={onCycle}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText('4.3 s').textContent).toBe('4.3 s');
    expect(
      screen.getByRole('link', {name: revision}).getAttribute('href'),
    ).toBe(repository.sourceLocation + '/commit/' + revision);
    expect(screen.getByText('TypeScript').textContent).toBe('TypeScript');
    fireEvent.click(screen.getByRole('button', {name: 'Inspect cycle'}));
    expect(onCycle).toHaveBeenCalledWith(0);
  });

  it('renders source-linked dependency evidence and separates direct from indirect dependents', () => {
    const onImpact = vi.fn();
    render(
      <FileInspector
        file={graph.files[0]!}
        model={model}
        repository={repository}
        revision={revision}
        onSelect={vi.fn()}
        onClose={vi.fn()}
        onImpact={onImpact}
      />,
    );
    const incoming = within(
      screen.getByRole('region', {name: 'Direct dependents'}),
    );
    expect(incoming.getByRole('button', {name: 'src/b.js'}).textContent).toBe(
      'src/b.js',
    );
    expect(
      incoming
        .getByRole('link', {name: 'View source at src/b.js:3:7'})
        .getAttribute('href'),
    ).toBe(repository.sourceLocation + '/blob/' + revision + '/src/b.js#L3');
    const indirect = within(
      screen.getByRole('region', {name: 'Transitive dependents'}),
    );
    expect(
      indirect.getByRole('button', {name: 'features/c.ts'}).textContent,
    ).toBe('features/c.ts');
    expect(indirect.queryByRole('button', {name: 'src/b.js'})).toBeNull();
    expect(screen.getByText('./missing').textContent).toBe('./missing');
    fireEvent.click(screen.getByRole('button', {name: 'Analyze impact'}));
    expect(onImpact).toHaveBeenCalledWith('src/a.ts');
  });

  it('groups unresolved dependencies and links cycles and files back to the explorer', async () => {
    const onCycle = vi.fn();
    const onInspect = vi.fn();
    render(
      <ArchitectureHealth
        model={model}
        repository={repository}
        revision={revision}
        findings={{
          cycles: analysis.cyclePreview,
          unresolvedCount: 1,
          diagnostics: [],
        }}
        onCycle={onCycle}
        onInspect={onInspect}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Show cycle in graph'}));
    expect(onCycle).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByText('import', {exact: true}));
    fireEvent.click(await screen.findByRole('button', {name: 'Inspect file'}));
    expect(onInspect).toHaveBeenCalledWith('src/a.ts');
  });
});
