import type {LanguageAnalyzer} from '@repoatlas/analyzers';
import {emptyResult, languageAnalyzers} from '@repoatlas/analyzers';
import {serializeGraph} from '@repoatlas/graph';
import {expect, it, vi} from 'vitest';

import {
  analyzeDiscoveredRepository,
  createAnalysisCache,
} from '../src/index.ts';
import {discoverRepositoryWithReader} from '../src/discovery.ts';
import type {RepositoryReader} from '../src/discovery.ts';

it('reuses unchanged parse results and resolves against added and removed files', async () => {
  const contents = new Map([['main.ts', "import './dependency';"]]);
  const reader: RepositoryReader = {
    async *readDirectory() {
      for (const name of contents.keys())
        yield {name, directory: false, symlink: false};
    },
    async readFile(path) {
      const source = contents.get(path);
      if (source === undefined)
        throw Object.assign(new Error('Missing test file.'), {code: 'ENOENT'});
      return Buffer.from(source);
    },
  };
  const parser = languageAnalyzers[0];
  const adapter: LanguageAnalyzer = {...parser, analyze: vi.fn(parser.analyze)};
  const cache = createAnalysisCache();
  const options = {adapters: [adapter]};
  const analyze = async () =>
    analyzeDiscoveredRepository(
      await discoverRepositoryWithReader(reader),
      options,
      cache,
    );

  let graph = await analyze();
  expect(graph.edges).toEqual([
    expect.objectContaining({status: 'unresolved'}),
  ]);
  expect(adapter.analyze).toHaveBeenCalledTimes(1);

  contents.set('dependency.ts', 'export const number = 1;');
  graph = await analyze();
  expect(graph.edges).toEqual([
    expect.objectContaining({
      sourceId: 'main.ts',
      targetId: 'dependency.ts',
      status: 'resolved',
    }),
  ]);
  expect(adapter.analyze).toHaveBeenCalledTimes(2);

  contents.delete('dependency.ts');
  graph = await analyze();
  expect(graph.edges).toEqual([
    expect.objectContaining({status: 'unresolved'}),
  ]);
  expect(adapter.analyze).toHaveBeenCalledTimes(2);
  expect(serializeGraph(await analyze())).toEqual(serializeGraph(graph));

  contents.set('main.ts', 'export const changed = true;');
  graph = await analyze();
  expect(graph.edges).toEqual([]);
  expect(adapter.analyze).toHaveBeenCalledTimes(3);
});

it('does not cache an adapter exception across scans', async () => {
  const source = {
    id: 'file.ts',
    path: 'file.ts',
    language: 'typescript' as const,
    content: '',
  };
  const adapter: LanguageAnalyzer = {
    language: 'typescript',
    supports: () => true,
    analyze: vi
      .fn()
      .mockRejectedValueOnce(new Error('Fixture failure'))
      .mockResolvedValue(emptyResult()),
  };
  const cache = createAnalysisCache();
  const inventory = {
    files: new Map([[source.id, source]]),
    configs: new Map(),
    diagnostics: [],
  };

  const failed = await analyzeDiscoveredRepository(
    inventory,
    {adapters: [adapter]},
    cache,
  );
  expect(failed.diagnostics).toEqual([
    expect.objectContaining({code: 'adapter-failed'}),
  ]);
  const retried = await analyzeDiscoveredRepository(
    inventory,
    {adapters: [adapter]},
    cache,
  );
  expect(retried.diagnostics).toEqual([]);
  expect(adapter.analyze).toHaveBeenCalledTimes(2);
});
