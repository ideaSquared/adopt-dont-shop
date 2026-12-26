import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { WORKFLOWS } from './ship-verify.mjs';

// The merge queue runs the required checks on `main` plus the queued pull requests (the
// `merge_group` event). Those runs must do what a pull request run does, with nothing published,
// except that they run the full E2E suite: nothing may land on main with a broken journey. The
// production image boot runs once per deploy instead (scripts/ship-verify.mjs).

const read = path => readFileSync(join(import.meta.dirname, '..', path), 'utf8');
const workflow = file => read(join('.github/workflows', file));

const ruleset = JSON.parse(read('.github/rulesets/main-required-checks.json'));
const rule = type => ruleset.rules.find(candidate => candidate.type === type);

// A "not a pull request" test that lets a merge-queue run through as if it were a push to main.
const UNGUARDED = /github\.event_name != 'pull_request'(?! && github\.event_name != 'merge_group')/;

describe('merge queue', () => {
  it('is required on main and squash-merges', () => {
    expect(rule('merge_queue')?.parameters.merge_method).toBe('SQUASH');
  });

  it('does not also ask for an up-to-date branch: the queue tests what lands', () => {
    expect(rule('required_status_checks').parameters.strict_required_status_checks_policy).toBe(
      false
    );
  });

  it('gets a run of every workflow behind a required check', () => {
    WORKFLOWS.forEach(file => {
      expect(workflow(file)).toMatch(/^ {2}merge_group:/m);
    });
  });

  it('never treats a queue run as a push to main', () => {
    WORKFLOWS.forEach(file => {
      expect(workflow(file)).not.toMatch(UNGUARDED);
    });
    // The E2E jobs only read the dev image and its layer cache, whatever the event.
    expect(read('.github/actions/e2e-suite/action.yml')).not.toMatch(/cache-to|docker push/);
  });

  it('runs the full E2E suite, not the smoke subset or the production image boot', () => {
    const ci = workflow('ci.yml');
    const smoke = ci.slice(ci.indexOf('  test-e2e-smoke:'), ci.indexOf('  coverage-report:'));
    const full = ci.slice(ci.indexOf('  test-e2e-shard:'), ci.indexOf('  test-e2e-smoke:'));
    const docker = workflow('docker.yml');
    const boot = docker.slice(
      docker.indexOf('  prod-image-smoke:'),
      docker.indexOf('  prod-image-smoke-notify:')
    );
    expect(full).toMatch(
      /github\.event_name == 'merge_group' && needs\.changes\.outputs\.e2e == 'true'/
    );
    expect(smoke).not.toMatch(/merge_group/);
    expect(boot).not.toMatch(/merge_group/);
  });

  it('does not alert when a newer run supersedes a pull request smoke run', () => {
    const docker = workflow('docker.yml');
    const notify = docker.slice(
      docker.indexOf('  prod-image-smoke-notify:'),
      docker.indexOf('  prod-image-smoke-gate:')
    );
    const condition = notify.slice(notify.indexOf('    if:'), notify.indexOf('    runs-on:'));
    // The PR concurrency group cancels the older of two runs; only a failure alerts there.
    expect(docker).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    expect(condition).toMatch(/needs\.prod-image-smoke\.result == 'failure'/);
    expect(condition).toMatch(
      /needs\.prod-image-smoke\.result == 'cancelled' &&\s+github\.event_name != 'pull_request'/
    );
    expect(condition).not.toMatch(/!= 'success'/);
  });
});
