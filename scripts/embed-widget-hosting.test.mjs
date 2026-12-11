import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(ROOT, file), 'utf8');

// /embed/<version>/widget.js is an unhashed URL on other people's pages, so it must not get the
// one-year `immutable` cache the hashed app assets get, or a fix would never reach cached browsers.
describe.each(['Dockerfile.app', 'nginx/nginx.prod.conf'])('%s', file => {
  const text = read(file);
  const embedBlock = /location \^~ \/embed\/ \{[^}]*\}/.exec(text)?.[0] ?? '';

  it('serves /embed/ with a short, revalidating cache', () => {
    expect(embedBlock).toMatch(/Cache-Control "public, max-age=300, must-revalidate"/);
    expect(embedBlock).not.toMatch(/immutable|expires 1y/);
  });

  it('is a `^~` prefix location, which nginx prefers over the long-cache regex location', () => {
    expect(embedBlock).not.toBe('');
    expect(text).toMatch(/location ~\* \\\.\(js\|css/);
  });
});

describe('client service worker', () => {
  it('does not precache the embed widget', () => {
    expect(read('apps/client/vite.config.ts')).toMatch(/globIgnores: \['embed\/\*\*'\]/);
  });
});
