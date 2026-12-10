import { defineConfig } from 'vite';

// One self-contained, framework-free script. The folder under `dist/` is the public path it is
// served from on the client app host (`/embed/v1/widget.js`): see apps/client/vite.config.ts.
// A breaking change to the element or its attributes ships as `embed/v2`; `v1` keeps being built.
export const EMBED_VERSION = 'v1';

export default defineConfig({
  build: {
    outDir: `dist/embed/${EMBED_VERSION}`,
    emptyOutDir: true,
    target: 'es2020',
    minify: true,
    sourcemap: false,
    cssCodeSplit: false,
    lib: {
      entry: 'src/index.ts',
      formats: ['iife'],
      name: 'AdsPetsWidget',
      fileName: () => 'widget.js',
    },
  },
});
