import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
    },
    format: ['esm'],
    dts: true,
    clean: true,
    sourcemap: false,
    target: 'node20',
    platform: 'node',
    external: ['commander', 'fflate', 'jpeg-js', 'pngjs', 'libheif-js/libheif-wasm/libheif-bundle.mjs'],
  },
  {
    entry: {
      cli: 'src/cli/index.ts',
    },
    format: ['esm'],
    dts: false,
    clean: false,
    sourcemap: false,
    target: 'node20',
    platform: 'node',
    banner: {
      js: '#!/usr/bin/env node',
    },
    external: ['commander', 'fflate', 'jpeg-js', 'pngjs', 'libheif-js/libheif-wasm/libheif-bundle.mjs'],
  },
]);
