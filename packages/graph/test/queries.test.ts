import {describe, expect, it} from 'vitest';

import {DependencyQueries, serializeGraph} from '../src/index.ts';
import type {AnalysisEdge, AnalysisGraph} from '../src/index.ts';

function edge(
  sourceId: string,
  targetId: string,
  options: Partial<AnalysisEdge> = {},
): AnalysisEdge {
  return {
    sourceId,
    targetId,
    kind: 'import',
    status: 'resolved',
    category: 'dependency',
    ...options,
  };
}

const graph: AnalysisGraph = {
  schemaVersion: 1,
  files: ['a', 'b', 'c', 'd', 'self', 'owner', 'asset'].map((id) => ({
    id,
    path: id,
    language: 'typescript',
  })),
  entities: [
    {
      id: 'platform',
      name: 'platform',
      kind: 'module',
      attributes: {b: 'second', a: 'first'},
    },
  ],
  edges: [
    edge('a', 'b'),
    edge('a', 'b', {location: {line: 3, column: 1}}),
    edge('b', 'c', {status: 'inferred'}),
    edge('c', 'b'),
    edge('c', 'd', {status: 'unresolved'}),
    edge('c', 'platform', {status: 'external'}),
    edge('self', 'self'),
    edge('owner', 'asset', {category: 'ownership'}),
    edge('asset', 'owner', {category: 'ownership'}),
  ],
  diagnostics: [
    {
      code: 'unresolved-reference',
      fileId: 'c',
      severity: 'warning',
      message: 'Missing',
    },
  ],
};

describe('Graph operations', () => {
  const queries = new DependencyQueries(graph);

  it('looks up direct and transitive dependencies and dependents without duplicates', () => {
    expect(queries.directDependencies('a')).toEqual(['b']);
    expect(queries.directDependents('b')).toEqual(['a', 'c']);
    expect(queries.transitiveDependencies('a')).toEqual(['b', 'c']);
    expect(queries.transitiveDependents('c')).toEqual(['a', 'b']);
    expect(queries.transitiveDependencies('b')).toEqual(['c']);
    expect(queries.directDependencies('owner')).toEqual([]);
    expect(queries.directDependents('d')).toEqual([]);
    expect(queries.transitiveDependencies('missing')).toEqual([]);
  });

  it('finds multi-file and self cycles while excluding ownership edges', () => {
    expect(queries.stronglyConnectedComponents()).toEqual([
      ['a'],
      ['asset'],
      ['b', 'c'],
      ['d'],
      ['owner'],
      ['self'],
    ]);
    expect(queries.cycles()).toEqual([['b', 'c'], ['self']]);
  });

  it('serializes independently of insertion order and object key order', () => {
    const reordered = {
      ...graph,
      files: [...graph.files].reverse(),
      entities: [
        {...graph.entities[0]!, attributes: {a: 'first', b: 'second'}},
      ],
      edges: [...graph.edges].reverse(),
    };
    expect(serializeGraph(reordered)).toBe(serializeGraph(graph));
  });

  it('handles deep graphs without recursion', () => {
    const size = 12_000;
    const files = Array.from({length: size}, (_, n) => ({
      id: String(n).padStart(5, '0'),
      path: String(n),
      language: 'typescript' as const,
    }));
    const chain = new DependencyQueries({
      ...graph,
      files,
      edges: files.slice(0, -1).map(({id}, i) => edge(id, files[i + 1]!.id)),
    });
    expect(chain.transitiveDependencies('00000')).toHaveLength(size - 1);
    expect(chain.cycles()).toEqual([]);
  });
});
