import {compareGraphKeys} from './analysis.ts';
import type {AnalysisGraph} from './analysis.ts';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => compareGraphKeys(left, right))
        .map(([key, child]) => [key, canonical(child)]),
    );
  }
  return value;
}

function order<T>(values: readonly T[], key: (value: T) => string): unknown[] {
  return values
    .map((value) => ({key: key(value), value: canonical(value)}))
    .sort(
      (left, right) =>
        compareGraphKeys(left.key, right.key) ||
        compareGraphKeys(
          JSON.stringify(left.value),
          JSON.stringify(right.value),
        ),
    )
    .map(({value}) => value);
}

export function serializeGraph(graph: AnalysisGraph): string {
  return JSON.stringify(
    {
      schemaVersion: graph.schemaVersion,
      files: order(graph.files, ({id}) => id),
      entities: order(graph.entities, ({id}) => id),
      edges: order(graph.edges, ({sourceId, targetId, kind}) =>
        JSON.stringify([sourceId, targetId, kind]),
      ),
      diagnostics: order(graph.diagnostics, ({fileId, code}) =>
        JSON.stringify([fileId, code]),
      ),
    },
    null,
    2,
  );
}
