import {fileURLToPath} from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {conditions: ['development', 'browser', 'module']},
  build: {
    target: 'chrome116',
    rolldownOptions: {
      input: ['popup', 'panel', 'options'].map((page) =>
        fileURLToPath(new URL(page + '.html', import.meta.url)),
      ),
    },
  },
});
