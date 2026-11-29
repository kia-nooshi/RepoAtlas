import type {AnalysisGraph} from '@repoatlas/graph';
import {describe, expect, it} from 'vitest';

import {
  buildScene,
  createExplorerModel,
  localDependencies,
} from '../src/explorer-model.ts';
import type {SceneOptions} from '../src/explorer-model.ts';

const fixture: AnalysisGraph = {
  schemaVersion: 1,
  files: ['src/a.ts', 'src/b.ts', 'plugins/c.ts', 'plugins/unlinked.ts'].map(
    (path) => ({id: path, path, language: 'typescript'}),
  ),
  entities: [
    {
      id: 'module/alias',
      name: '@fixture/aliased',
      kind: 'module',
      fileId: 'src/a.ts',
    },
  ],
  edges: [
    {
      sourceId: 'src/b.ts',
      targetId: 'src/a.ts',
      category: 'dependency',
      kind: 'import',
      status: 'resolved',
    },
    {
      sourceId: 'plugins/c.ts',
      targetId: 'src/b.ts',
      category: 'dependency',
      kind: 'import',
      status: 'inferred',
    },
    {
      sourceId: 'src/a.ts',
      targetId: 'plugins/unlinked.ts',
      category: 'ownership',
      kind: 'bundle-member',
      status: 'resolved',
    },
  ],
  diagnostics: [],
};
const options: SceneOptions = {
  depth: 1,
  grouping: true,
  expanded: new Set(),
  limit: 72,
  filter: localDependencies,
};

describe('Explorer scene', () => {
  const model = createExplorerModel(fixture);

  it('finds module aliases and builds only the requested filtered neighborhood', () => {
    expect(model.search('@fixture/aliased').map(({id}) => id)).toEqual([
      'src/a.ts',
    ]);
    const scene = buildScene(model, {
      ...options,
      selected: 'src/a.ts',
      depth: 3,
      filter: {status: 'resolved', kind: 'import'},
    });
    expect(scene.nodes.map(({fileId}) => fileId)).toEqual([
      'src/a.ts',
      'src/b.ts',
    ]);
    expect(scene.edges).toHaveLength(1);
  });

  it('starts with directory nodes and expands a bounded set of files', () => {
    const large = createExplorerModel({
      ...fixture,
      files: Array.from({length: 2000}, (_, i) => ({
        id: 'src/' + i,
        path: 'src/' + i + '.ts',
        language: 'typescript',
      })),
    });
    expect(buildScene(large, options).nodes).toHaveLength(1);
    const scene = buildScene(large, {...options, expanded: new Set(['src'])});
    expect(scene.nodes.length).toBeGreaterThan(2);
    expect(scene.nodes.length).toBeLessThanOrEqual(options.limit);
    expect(scene.hiddenFiles).toBeGreaterThan(0);
  });

  it('orients impact edges away from the source and distinguishes indirect files', () => {
    const scene = buildScene(model, {
      ...options,
      selected: 'src/a.ts',
      depth: Infinity,
      impact: true,
    });
    expect(scene.nodes.map(({marker}) => marker)).toEqual([
      'source',
      'direct',
      'transitive',
    ]);
    expect(
      scene.edges.find(({target}) => target === 'file:src/b.ts')?.source,
    ).toBe('file:src/a.ts');
    expect(
      scene.nodes.some(({fileId}) => fileId === 'plugins/unlinked.ts'),
    ).toBe(false);
  });
});
