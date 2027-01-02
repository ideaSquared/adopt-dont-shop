#!/usr/bin/env node
// Runs the openapi-typescript CLI with the TypeScript 6 build.
//
// openapi-typescript (latest 7.13.0) builds its output through the TypeScript compiler's
// JavaScript API, which the `typescript` package stopped shipping in 7.0. The hook below answers
// every `import 'typescript'` with `@typescript/typescript6`, the same API under its compatibility
// name. Remove this file and call `openapi-typescript` directly once it supports TypeScript 7.
//
// Usage: node scripts/openapi-types.mjs <spec.json> -o <output.ts>
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const typescript6 = pathToFileURL(require.resolve('@typescript/typescript6')).href;

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(specifier === 'typescript' ? typescript6 : specifier, context),
});

const cliDir = path.dirname(require.resolve('openapi-typescript/package.json'));
await import(pathToFileURL(path.join(cliDir, 'bin', 'cli.js')).href);
