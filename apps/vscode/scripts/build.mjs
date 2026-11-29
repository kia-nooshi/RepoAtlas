import {copyFile, mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {URL} from 'node:url';

import {build} from 'esbuild';

const root = new URL('../', import.meta.url);
const directory = import.meta.dirname;
const workspace = dirname(directory);
const settings = {
  absWorkingDir: workspace,
  bundle: true,
  conditions: ['development'],
  logLevel: 'warning',
};
const node = {...settings, platform: 'node', target: 'node22'};

await Promise.all([
  build({
    ...node,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.cjs',
    format: 'cjs',
    external: ['vscode'],
  }),
  build({
    ...node,
    entryPoints: ['src/analyzer.mts'],
    outfile: 'dist/analyzer.mjs',
    format: 'esm',
    external: ['web-tree-sitter'],
    banner: {
      js: "import {createRequire as createBundleRequire} from 'node:module'; import {fileURLToPath as bundlePath} from 'node:url'; import {dirname as bundleDir} from 'node:path'; const require = createBundleRequire(import.meta.url), __filename = bundlePath(import.meta.url), __dirname = bundleDir(__filename);",
    },
  }),
  build({
    ...settings,
    entryPoints: {graph: 'src/graph.tsx'},
    outdir: 'dist/webview',
    platform: 'browser',
    target: 'chrome130',
    minify: true,
  }),
  copyGrammars(),
]);

async function copyGrammars() {
  const resolve = createRequire(
    new URL('../../packages/analyzers/package.json', root),
  ).resolve;
  const treeSitter = dirname(resolve('web-tree-sitter/web-tree-sitter.wasm'));
  const assets = [
    [
      'web-tree-sitter',
      treeSitter,
      ['web-tree-sitter.js', 'web-tree-sitter.wasm', 'package.json', 'LICENSE'],
    ],
    ...['tree-sitter-c', 'tree-sitter-python'].map((name) => [
      name,
      dirname(resolve(name + '/' + name + '.wasm')),
      [name + '.wasm', 'LICENSE'],
    ]),
  ];
  await Promise.all(
    assets.map(async ([name, source, names]) => {
      const destination = join(workspace, 'dist', 'node_modules', name);
      await mkdir(destination, {recursive: true});
      await Promise.all(
        names.map((file) =>
          copyFile(join(source, file), join(destination, file)),
        ),
      );
    }),
  );
}
