/// <reference types="node" />
/**
 * ADS-586: checks that the Oxlint config (`.oxlintrc.json` at the repo root) forbids native
 * `alert(...)` and `confirm(...)` calls in app.rescue. They must use `useConfirm` and `toast.*`
 * from @adopt-dont-shop/lib.components.
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';

type Diagnostic = { code: string; severity: string };

const appRoot = path.resolve(__dirname, '../..');
// Inside src/, so the app's rules in the root config apply to the fixture.
const fixtureDir = mkdtempSync(path.join(appRoot, 'src', '.lint-fixture-'));

afterAll(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
});

const lint = (source: string): Diagnostic[] => {
  const file = path.join(fixtureDir, 'fixture.ts');
  writeFileSync(file, source);
  const result = spawnSync('pnpm', ['exec', 'oxlint', '--format=json', file], {
    cwd: appRoot,
    encoding: 'utf8',
  });
  const report: { diagnostics: Diagnostic[] } = JSON.parse(result.stdout);
  return report.diagnostics.filter(d => d.code === 'eslint(no-restricted-globals)');
};

describe('no-restricted-globals (ADS-586)', () => {
  it('flags alert(...) as an error', () => {
    const diagnostics = lint('alert("oops");');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.severity).toBe('error');
  });

  it('flags confirm(...) as an error', () => {
    const diagnostics = lint('if (confirm("really?")) {}');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.severity).toBe('error');
  });

  it('allows toast.error(...) and useConfirm() replacements', () => {
    const diagnostics = lint(
      'const toast = { error: (_m: string) => {} }; toast.error("nope"); const useConfirm = () => ({ confirm: async () => true }); useConfirm();'
    );
    expect(diagnostics).toHaveLength(0);
  });
});
