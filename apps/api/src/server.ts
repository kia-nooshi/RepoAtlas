import type {FastifyInstance} from 'fastify';

import {createRuntime} from './runtime.ts';

let app: FastifyInstance | undefined;
let closing = false;

async function stop() {
  if (!app || closing) return;
  closing = true;
  try {
    await app.close();
  } catch (error) {
    app.log.error({err: error}, 'API shutdown failed');
    process.exitCode = 1;
  }
}

try {
  const runtime = await createRuntime({logger: true});
  app = runtime.app;
  await app.listen({host: '127.0.0.1', port: runtime.port});
  process.once('SIGTERM', () => void stop());
  process.once('SIGINT', () => void stop());
} catch (error) {
  if (app) app.log.error({err: error}, 'API startup failed');
  else console.error('RepoAtlas API startup failed.', error);
  process.exitCode = 1;
  await stop();
}
