import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { WORKFLOWS, liveSha, nextStep, runState } from './ship-verify.mjs';

const run = (status, conclusion = null, event = 'workflow_dispatch') => ({
  status,
  conclusion,
  event,
});

const step = (states, overrides = {}) =>
  nextStep({
    states: { 'ci.yml': 'passed', 'docker.yml': 'passed', ...states },
    dispatched: [],
    isHead: true,
    ...overrides,
  });

describe('runState', () => {
  it('is missing when the workflow has not run on the commit', () => {
    expect(runState([])).toBe('missing');
  });

  it('is running until the newest run completes', () => {
    expect(runState([run('queued')])).toBe('running');
    expect(runState([run('in_progress')])).toBe('running');
  });

  it('judges the newest run, so a green re-run supersedes an older red one', () => {
    expect(runState([run('completed', 'success'), run('completed', 'failure')])).toBe('passed');
  });

  it('fails on a run that did not succeed', () => {
    expect(runState([run('completed', 'failure')])).toBe('failed');
    expect(runState([run('completed', 'timed_out')])).toBe('failed');
  });

  it('treats a push run cancelled in the queue as never having run', () => {
    expect(runState([run('completed', 'cancelled', 'push')])).toBe('missing');
  });

  it('fails on a cancelled run that was started on purpose', () => {
    expect(runState([run('completed', 'cancelled', 'workflow_dispatch')])).toBe('failed');
  });
});

describe('nextStep', () => {
  it('deploys once every workflow has passed', () => {
    expect(step({})).toEqual({ action: 'deploy' });
  });

  it('starts the workflows that have not run on the commit', () => {
    expect(step({ 'ci.yml': 'missing', 'docker.yml': 'running' })).toEqual({
      action: 'dispatch',
      workflows: ['ci.yml'],
    });
  });

  it('starts a workflow only once', () => {
    expect(step({ 'ci.yml': 'missing' }, { dispatched: ['ci.yml'] })).toEqual({ action: 'wait' });
  });

  it('waits while a workflow is running', () => {
    expect(step({ 'ci.yml': 'running' })).toEqual({ action: 'wait' });
  });

  it('blocks the deploy when a workflow failed, even while others are running', () => {
    expect(step({ 'ci.yml': 'failed', 'docker.yml': 'running' })).toEqual({
      action: 'fail',
      workflows: ['ci.yml'],
    });
  });

  it('stops without deploying when a newer commit landed before a check could be started', () => {
    expect(step({ 'ci.yml': 'missing' }, { isHead: false })).toEqual({ action: 'superseded' });
    expect(step({ 'ci.yml': 'missing' }, { isHead: false, dispatched: ['ci.yml'] })).toEqual({
      action: 'superseded',
    });
  });

  it('keeps verifying a commit whose checks are all running when a newer commit lands', () => {
    expect(step({ 'ci.yml': 'running' }, { isHead: false })).toEqual({ action: 'wait' });
  });

  it('still deploys a fully verified commit that is no longer the head', () => {
    expect(step({}, { isHead: false })).toEqual({ action: 'deploy' });
  });
});

describe('liveSha', () => {
  it('is the newest deployment that succeeded, skipping failed ones and the ones it replaced', () => {
    expect(
      liveSha([
        { sha: 'c', state: 'failure' },
        { sha: 'b', state: 'success' },
        { sha: 'a', state: 'inactive' },
      ])
    ).toBe('b');
  });

  it('is undefined when nothing is live', () => {
    expect(liveSha([])).toBeUndefined();
    expect(liveSha([{ sha: 'a', state: 'failure' }])).toBeUndefined();
  });
});

describe('WORKFLOWS', () => {
  const workflow = file =>
    readFileSync(join(import.meta.dirname, '../.github/workflows', file), 'utf8');

  it('can each be started by ship.yml', () => {
    WORKFLOWS.forEach(file => {
      expect(workflow(file)).toMatch(/^ {2}workflow_dispatch:/m);
    });
  });

  it('can pass the deployed commit to CI and Docker', () => {
    ['ci.yml', 'docker.yml'].forEach(file => {
      expect(workflow(file)).toMatch(/^ {2}workflow_dispatch:\n {4}inputs:\n {6}base:/m);
    });
  });

  it('leaves the two deploy-only workflows off pushes to main, so they run once per deploy', () => {
    ['ci.yml', 'docker.yml'].forEach(file => {
      expect(workflow(file)).toMatch(/^ {2}push:\n {4}branches: \[develop\]/m);
    });
  });
});

describe("shipper's gate", () => {
  const directory = join(import.meta.dirname, '../.github/workflows');
  const jobs = readdirSync(directory)
    .filter(file => file.endsWith('.yml'))
    .flatMap(file =>
      readFileSync(join(directory, file), 'utf8')
        .split(/^(?= {2}[\w-]+:\s*$)/m)
        .map(source => ({ file, source }))
    );
  const callers = jobs.filter(({ source }) =>
    /^ {4}uses: ideaSquared\/shipper\/\.github\/workflows\/(gate|deploy)\.yml@/m.test(source)
  );

  it('may read workflow runs in every job that calls it', () => {
    expect(callers.map(({ file }) => file)).toContain('ship.yml');
    // A called workflow gets no more than its caller job grants.
    callers.forEach(({ source }) => {
      expect(source).toMatch(/^ {4}permissions:\n(?: {6}.*\n)*? {6}actions: read$/m);
    });
  });
});
