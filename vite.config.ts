import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'docs',
    emptyOutDir: false,
    sourcemap: false,
    assetsDir: 'app',
    rollupOptions: {
      output: {
        entryFileNames: 'app/[name].js',
        chunkFileNames: 'app/[name].js',
        assetFileNames: 'app/[name][extname]',
      },
    },
  },
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        entryFileNames: 'app/[name].js',
        chunkFileNames: 'app/[name].js',
        assetFileNames: 'app/[name][extname]',
      },
    },
  },
});
