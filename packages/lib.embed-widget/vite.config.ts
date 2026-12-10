import { defineConfig, type Plugin } from 'vite';

// One self-contained, framework-free script. The folder under `dist/` is the public path it is
// served from on the client app host (`/embed/v1/widget.js`): see apps/client/vite.config.ts.
// A breaking change to the element or its attributes ships as `embed/v2`; `v1` keeps being built.
export const EMBED_VERSION = 'v1';

// A host page decodes a classic <script> in its own encoding (often not UTF-8), so a raw `\u00b7`
// would show as `\u00c2\u00b7`. Escape every non-ASCII character in the output; inside the string
// literals the minifier leaves, `\uXXXX` means the same thing.
const asciiOnly = (): Plugin => ({
  name: 'ascii-only',
  generateBundle(_options, bundle) {
    Object.values(bundle).forEach((chunk) => {
      if (chunk.type !== 'chunk') {
        return;
      }
      chunk.code = chunk.code.replace(
        /[^\x00-\x7f]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
      );
    });
  },
});

export default defineConfig({
  plugins: [asciiOnly()],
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
