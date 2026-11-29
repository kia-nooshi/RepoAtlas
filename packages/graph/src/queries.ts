import {compareGraphKeys} from './analysis.ts';
import type {AnalysisGraph} from './analysis.ts';

interface TraversalFrame {
  id: string;
  neighbors: IterableIterator<string>;
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort(compareGraphKeys);
}

export class DependencyQueries {
  private readonly forward = new Map<string, Set<string>>();
  private readonly reverse = new Map<string, Set<string>>();

  constructor(graph: AnalysisGraph) {
    for (const {id} of graph.files) {
      this.forward.set(id, new Set());
      this.reverse.set(id, new Set());
    }

    for (const edge of graph.edges) {
      if (
        edge.category === 'dependency' &&
        (edge.status === 'resolved' || edge.status === 'inferred')
      ) {
        const dependencies = this.forward.get(edge.sourceId);
        const dependents = this.reverse.get(edge.targetId);
        if (dependencies && dependents) {
          dependencies.add(edge.targetId);
          dependents.add(edge.sourceId);
        }
      }
    }
  }

  directDependencies(fileId: string): string[] {
    return sorted(this.forward.get(fileId) ?? []);
  }

  directDependents(fileId: string): string[] {
    return sorted(this.reverse.get(fileId) ?? []);
  }

  transitiveDependencies(fileId: string): string[] {
    return this.reachable(fileId, this.forward);
  }

  transitiveDependents(fileId: string): string[] {
    return this.reachable(fileId, this.reverse);
  }

  dependencyPath(source: string, target: string): string[] {
    if (!this.forward.has(source) || !this.forward.has(target)) return [];
    const frontier = [source];
    const previous = new Map<string, string | null>([[source, null]]);
    for (let index = 0; index < frontier.length; index++) {
      const id = frontier[index]!;
      if (id === target) {
        const path = [];
        let step: string | null = target;
        while (step !== null) {
          path.push(step);
          step = previous.get(step) ?? null;
        }
        return path.reverse();
      }
      for (const next of this.forward.get(id) ?? []) {
        if (previous.has(next)) continue;
        previous.set(next, id);
        frontier.push(next);
      }
    }
    return [];
  }

  stronglyConnectedComponents(): string[][] {
    const visited = new Set<string>();
    const finishOrder: string[] = [];

    for (const [id, neighbors] of this.forward) {
      if (visited.has(id)) {
        continue;
      }

      visited.add(id);
      const stack: TraversalFrame[] = [{id, neighbors: neighbors.values()}];
      while (stack.length) {
        const frame = stack.at(-1)!;
        const next = frame.neighbors.next();
        if (next.done) {
          finishOrder.push(frame.id);
          stack.pop();
        } else if (!visited.has(next.value)) {
          visited.add(next.value);
          stack.push({
            id: next.value,
            neighbors: this.forward.get(next.value)!.values(),
          });
        }
      }
    }

    const components: string[][] = [];
    visited.clear();
    for (const id of finishOrder.reverse()) {
      if (!visited.has(id)) {
        const component = this.reachable(id, this.reverse, visited);
        components.push(sorted([id, ...component]));
      }
    }
    return components.sort((left, right) =>
      compareGraphKeys(left[0]!, right[0]!),
    );
  }

  cycles(): string[][] {
    return this.stronglyConnectedComponents().filter((component) => {
      const first = component[0]!;
      return component.length > 1 || this.forward.get(first)?.has(first);
    });
  }

  private reachable(
    root: string,
    adjacency: ReadonlyMap<string, Set<string>>,
    visited = new Set<string>(),
  ): string[] {
    if (!adjacency.has(root)) {
      return [];
    }

    const found: string[] = [];
    const stack = [root];
    visited.add(root);
    while (stack.length) {
      for (const next of adjacency.get(stack.pop()!)!) {
        if (!visited.has(next)) {
          visited.add(next);
          found.push(next);
          stack.push(next);
        }
      }
    }
    return sorted(found);
  }
}
