import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The shipped file, built the way `pnpm build` builds it. A host page decodes a classic script in
// its own encoding, so the file has to survive being read as latin-1 as well as UTF-8.
describe('the built widget.js', () => {
  let outDir: string;
  let bytes: Buffer;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'embed-widget-'));
    await build({ root: join(__dirname, '..'), logLevel: 'silent', build: { outDir } });
    bytes = readFileSync(join(outDir, 'widget.js'));
  }, 30_000);

  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it('is ASCII only, so a non-UTF-8 host page cannot garble it', () => {
    const offending = [...bytes].filter((byte) => byte > 0x7f);

    expect(offending).toEqual([]);
  });

  it('still carries the middle dot and ellipsis, as escapes', () => {
    const text = bytes.toString('latin1');

    expect(text).toMatch(/\\u00b7/i);
    expect(text).toMatch(/\\u2026/i);
  });

  it('stays within the 5,000 byte gzip budget', () => {
    expect(gzipSync(bytes, { level: 9 }).length).toBeLessThanOrEqual(5_000);
  });
});
