import { defineConfig } from 'vite';
import { frontmanPlugin } from '@frontman-ai/vite';

export default defineConfig({
  plugins: [frontmanPlugin()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    // krog.html (Qbar för krogar) och start.html (hemsidan på qbar.se, se middleware.js) är egna sidor i samma bygge.
    rollupOptions: { input: { main: 'index.html', krog: 'krog.html', start: 'start.html' } },
  },
});
