import {
  DependencyQueries,
  compareGraphKeys,
  serializeGraph,
} from '@repoatlas/graph';
import type {AnalysisGraph} from '@repoatlas/graph';

import {analyzeRepository} from './analysis.ts';
import {RepositoryAccessError} from './discovery.ts';

const usage = 'Usage: pnpm --silent analyze <local-repository> > graph.json';

function summary(graph: AnalysisGraph): string[] {
  const languages = [
    ...new Set(graph.files.map(({language}) => language)),
  ].sort(compareGraphKeys);
  const metadata = [
    ...new Set(
      graph.files.flatMap(({metadataType}) =>
        metadataType ? [metadataType] : [],
      ),
    ),
  ].sort(compareGraphKeys);
  const dependencies = graph.edges.filter(
    ({category}) => category === 'dependency',
  );
  const statusCounts = {resolved: 0, inferred: 0, external: 0, unresolved: 0};
  for (const {status} of dependencies) statusCounts[status]++;
  const cycles = new DependencyQueries(graph).cycles();
  const errors = graph.diagnostics.filter(
    ({severity}) => severity === 'error',
  ).length;
  return [
    `Files analyzed: ${graph.files.length}`,
    `Languages: ${languages.join(', ') || 'none'}`,
    `Salesforce metadata types: ${metadata.join(', ') || 'none'}`,
    `Dependencies: ${dependencies.length} (${statusCounts.resolved} resolved, ${statusCounts.inferred} inferred, ${statusCounts.external} external)`,
    `Metadata ownership links: ${graph.edges.length - dependencies.length}`,
    `Circular dependencies: ${cycles.length}`,
    ...cycles.slice(0, 10).map((component) => `  ${component.join(', ')}`),
    `Unresolved references: ${statusCounts.unresolved}`,
    `Analysis diagnostics: ${graph.diagnostics.length} (${errors} errors)`,
    ...graph.diagnostics
      .slice(0, 20)
      .map(({severity, code, message, fileId, location}) => {
        const path = fileId ?? '<repository>';
        const coordinates = location
          ? `:${location.line}:${location.column}`
          : '';
        return `  [${severity}] ${path}${coordinates} ${code}: ${message}`;
      }),
    ...(graph.diagnostics.length > 20
      ? ['  Remaining diagnostics are in the graph JSON.']
      : []),
  ];
}

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) {
  console.log(usage);
} else if (args.length !== 1 || args[0]!.startsWith('-')) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    const graph = await analyzeRepository(args[0]!);
    console.error(summary(graph).join('\n'));
    process.stdout.write(serializeGraph(graph) + '\n');
  } catch (error) {
    if (error instanceof RepositoryAccessError) {
      console.error(`RepoAtlas analysis failed: ${error.message}`);
    } else {
      console.error('RepoAtlas analysis failed unexpectedly.');
    }
    process.exitCode = 1;
  }
}
