import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findInjectedStylesheets } from './check-no-inline-style-injection.mjs';

const SCRIPT = join(import.meta.dirname, 'check-no-inline-style-injection.mjs');

let dist;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'inline-style-'));
  mkdirSync(join(dist, 'assets'));
});

afterEach(() => {
  rmSync(dist, { recursive: true, force: true });
});

describe('check-no-inline-style-injection', () => {
  it('passes a build whose library CSS ships as a .css file', () => {
    writeFileSync(join(dist, 'assets', 'legal-lib-abc.js'), 'export const a = 1;');
    writeFileSync(
      join(dist, 'assets', 'legal-lib-abc.css'),
      '[data-sonner-toaster]{position:fixed}'
    );

    expect(findInjectedStylesheets(dist)).toEqual([]);
  });

  it("flags a JS chunk that embeds sonner's stylesheet for runtime injection", () => {
    const file = join(dist, 'assets', 'legal-lib-abc.js');
    writeFileSync(file, 'E("[data-sonner-toaster][dir=ltr]{--toast-icon-margin-start:-3px}")');

    expect(findInjectedStylesheets(dist)).toEqual([{ file, library: 'sonner' }]);
  });

  it('exits non-zero from the CLI when a stylesheet is injected', () => {
    writeFileSync(join(dist, 'assets', 'x.js'), '"[data-sonner-toaster]"');

    const result = spawnSync('node', [SCRIPT, dist], { encoding: 'utf8' });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('sonner');
  });
});
