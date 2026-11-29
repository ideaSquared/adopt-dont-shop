/**
 * Every alert an engineer can receive must say which runbook to open, and that
 * runbook must exist. The `runbook` annotation is a repo-relative path
 * (docs/runbooks/<name>.md). `Watchdog` (severity none) is the dead-man's
 * switch: it never reaches a person, so it has no runbook.
 */
import { existsSync, readFileSync, readdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULES_DIR = 'infra/prometheus/rules';

const alerts = readdirSync(join(ROOT, RULES_DIR))
  .filter(file => file.endsWith('.yml'))
  .flatMap(file =>
    readFileSync(join(ROOT, RULES_DIR, file), 'utf8')
      .split(/^\s*- alert:\s*/m)
      .slice(1)
      .map(block => ({
        file,
        name: block.split('\n')[0].trim(),
        severity: block.match(/^\s*severity:\s*(\S+)/m)?.[1],
        runbook: block.match(/^\s*runbook:\s*(\S+)/m)?.[1],
      }))
  )
  .filter(alert => alert.severity !== 'none');

describe('Prometheus alert runbooks', () => {
  it('finds the alert rules', () => {
    expect(alerts.length).toBeGreaterThan(20);
  });

  it.each(alerts)('$name ($file) links a runbook that exists', ({ runbook }) => {
    expect(runbook).toMatch(/^docs\/runbooks\/[a-z0-9-]+\.md$/);
    expect(existsSync(join(ROOT, runbook))).toBe(true);
  });
});
