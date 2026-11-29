import {build} from 'esbuild';

await build({
  absWorkingDir: import.meta.dirname + '/..',
  entryPoints: {background: 'src/background.ts', github: 'src/content.ts'},
  outdir: 'dist',
  bundle: true,
  conditions: ['development'],
  target: 'chrome116',
  minify: true,
});
