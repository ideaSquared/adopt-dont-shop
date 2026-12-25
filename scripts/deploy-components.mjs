#!/usr/bin/env node
// Turns what the deploy host recorded into one result per image of the release.
//
// deploy.yml reads two files back from /opt/ads/<env>, both keyed by run id:
//
//   .deploy_outcome  "<run id> <outcome> [<img,img>]" (scripts/deploy-rollout.sh),
//                    plus "<run id> also_rolled_back <img,img>" when a failed
//                    rollback left other images on their previous version
//   .deploy_changed  "<run id> changed <img,img>", the images this deploy changes
//                    (an empty list when it changes none)
//
// Lines from another run are ignored. Without this run's `changed` record
// the result is `[]`: the deploy stopped before it knew what it would change
// (or never reached the host), so there is nothing true to say per image. Images whose health was never
// confirmed are `failed`, never `deployed`.
//
// Statuses are ideaSquared/shipper's: deployed | failed | rolled-back | skipped.
//
// Usage: ENVIRONMENT=staging RUN_ID=<run id> MARKER="<both files>" node scripts/deploy-components.mjs
// Writes `components=<json>` to $GITHUB_OUTPUT and a table to $GITHUB_STEP_SUMMARY.

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { imagesFor } from './image-keys.mjs';

export const deployComponents = ({ images, marker, runId }) => {
  const records = marker
    .split('\n')
    .map(line => line.trim().split(/\s+/))
    .filter(([run]) => run === runId)
    .map(([, kind, list = '']) => ({ kind, names: list.split(',').filter(Boolean) }));
  const named = kind => records.find(r => r.kind === kind)?.names ?? [];
  const has = kind => records.some(r => r.kind === kind);

  if (!has('changed')) return [];

  const confirmed = has('success') || has('rolled_back') || has('rollback_failed');
  const result = image => {
    if (named('rollback_failed').includes(image)) {
      return { status: 'failed', detail: 'manual action needed' };
    }
    if ([...named('rolled_back'), ...named('also_rolled_back')].includes(image)) {
      return { status: 'rolled-back', detail: 'back on its previous version' };
    }
    if (!named('changed').includes(image)) return { status: 'skipped', detail: 'unchanged' };
    return confirmed
      ? { status: 'deployed', detail: 'healthy' }
      : { status: 'failed', detail: 'deploy stopped before its health was confirmed' };
  };
  return images.map(name => ({ name, ...result(name) }));
};

export const summaryTable = components =>
  [
    '## Deploy result per image',
    '',
    ...(components.length === 0
      ? ['No per-image result: the server recorded no image changes for this run. See the logs.']
      : [
          '| Image | Status | Detail |',
          '| --- | --- | --- |',
          ...components.map(c => `| ${c.name} | ${c.status} | ${c.detail} |`),
        ]),
    '',
  ].join('\n');

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { ENVIRONMENT, MARKER = '', RUN_ID, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const components = deployComponents({
    images: imagesFor(ENVIRONMENT),
    marker: MARKER,
    runId: RUN_ID,
  });
  const text = `components=${JSON.stringify(components)}\n`;
  process.stdout.write(text);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, text);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summaryTable(components));
}
