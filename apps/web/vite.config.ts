import {fileURLToPath} from 'node:url';

import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {defineConfig, loadEnv} from 'vite';

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, workspaceRoot, 'REPOATLAS_');
  const proxy = {
    '/api': `http://127.0.0.1:${env.REPOATLAS_API_PORT ?? '8787'}`,
  };

  return {
    plugins: [react(), tailwindcss()],
    server: {host: '127.0.0.1', port: 5173, strictPort: true, proxy},
    preview: {host: '127.0.0.1', port: 4173, strictPort: true, proxy},
  };
});
