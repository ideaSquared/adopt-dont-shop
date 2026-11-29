#!/usr/bin/env node
/**
 * Fails when a built app's JavaScript carries a stylesheet it would inject as a
 * <style> element at runtime.
 *
 * Every SPA is served with `style-src 'self'` and no 'unsafe-inline' (see
 * deploy/gateway/nginx.conf and Dockerfile.app), so the browser blocks an
 * injected <style> element and the styles never apply. sonner, the toast
 * library, did exactly that on staging: the console showed "Applying inline
 * style violates the following Content Security Policy directive" four times
 * on every page load, from the legal-lib chunk. vite.shared.config.ts
 * (sonnerNoInlineStyles) stubs the injector and lib.components' Toaster imports
 * sonner's CSS file instead; this guard keeps the stylesheet out of the JS.
 *
 * Usage: node scripts/check-no-inline-style-injection.mjs <dist-dir> [<dist-dir> ...]
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

// A selector that belongs to a library's stylesheet. It appears in the built
// .css files; finding it inside a .js file means the CSS was bundled as a string.
const INJECTED_STYLESHEETS = [{ library: 'sonner', marker: '[data-sonner-toaster]' }];

const listJsFiles = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listJsFiles(path);
    }
    return entry.name.endsWith('.js') ? [path] : [];
  });

/** `{ file, library }` for each JS file under `distDir` that embeds a library stylesheet. */
export const findInjectedStylesheets = distDir =>
  listJsFiles(distDir).flatMap(file => {
    const code = readFileSync(file, 'utf8');
    return INJECTED_STYLESHEETS.filter(({ marker }) => code.includes(marker)).map(
      ({ library }) => ({ file, library })
    );
  });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.slice(2);
  const failures = dirs.flatMap(findInjectedStylesheets);
  if (failures.length > 0) {
    console.error(
      `ERROR: built JavaScript embeds a stylesheet that is injected as a <style> element, which the CSP blocks:\n${failures
        .map(f => `  ${f.file}: ${f.library}`)
        .join('\n')}\nStub the library's injector and import its CSS file instead ` +
        '(see sonnerNoInlineStyles in vite.shared.config.ts).'
    );
    process.exit(1);
  }
  console.log(`OK: no injected stylesheets in ${dirs.join(', ')}`);
}
