#!/usr/bin/env node
// Tags the checked-out commit with the next semantic version and publishes a GitHub Release for it.
// The git tag is the version: nothing is committed, so a release needs no pull request.
//
//   node scripts/release.mjs                  stable release, e.g. v1.3.0
//   node scripts/release.mjs beta             pre-release, e.g. v1.3.0-beta.1 (or alpha)
//   node scripts/release.mjs beta --dry-run   only print the version it would release
//
// The bump comes from the Conventional Commits since the last stable v* tag: a breaking change is a
// major, a feat is a minor and anything else is a patch. The first version is 1.0.0. A pre-release is
// numbered towards that next stable version: v1.3.0-alpha.1, v1.3.0-beta.1, v1.3.0-beta.2, v1.3.0.
// A commit that is already released is left alone, so running this twice is safe.
//
// Needs the full git history and tags. Env: GH_TOKEN (contents: write), GITHUB_OUTPUT (gets `tag`,
// only when a release was made).

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FIRST_TAG = 'v1.0.0';
const CHANNELS = ['alpha', 'beta', 'stable'];

const isFeature = message => /^feat(\([^)]*\))?!?:/.test(message);

// Dependency bumps can quote the package's own "BREAKING CHANGE" notes, so only a `!` counts there.
const isBreaking = message =>
  /^\w+(\([^)]*\))?!:/.test(message) ||
  (!/^\w+\(deps[^)]*\):/.test(message) && /^BREAKING[ -]CHANGE: /m.test(message));

const partsOf = tag => tag.slice(1).split('.').map(Number);

const byVersion = (a, b) => {
  const [left, right] = [partsOf(a), partsOf(b)];
  const index = left.findIndex((part, i) => part !== right[i]);
  return index === -1 ? 0 : left[index] - right[index];
};

// The highest stable tag in `tags`, undefined before the first stable release.
export const lastStable = tags =>
  tags
    .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag))
    .toSorted(byVersion)
    .at(-1);

const nextStable = (last, messages) => {
  if (last === undefined) return FIRST_TAG;
  const [major, minor, patch] = partsOf(last);
  if (messages.some(isBreaking)) return `v${major + 1}.0.0`;
  if (messages.some(isFeature)) return `v${major}.${minor + 1}.0`;
  return `v${major}.${minor}.${patch + 1}`;
};

const numbersOf = (tags, prefix) =>
  tags.filter(tag => tag.startsWith(prefix)).map(tag => Number(tag.slice(prefix.length)));

// `tags` is every tag up to this commit, `messages` every full commit message since the last stable
// one. `previous` is the tag the release notes start from.
export const nextRelease = ({ tags, messages, channel }) => {
  const last = lastStable(tags);
  const stable = nextStable(last, messages);
  if (channel === 'stable') return { tag: stable, previous: last };

  if (channel === 'alpha' && numbersOf(tags, `${stable}-beta.`).length > 0) {
    throw new Error(`${stable} is already in beta; an alpha would be a lower version.`);
  }
  const prefix = `${stable}-${channel}.`;
  const latest = Math.max(0, ...numbersOf(tags, prefix));
  return {
    tag: `${prefix}${latest + 1}`,
    previous: latest === 0 ? last : `${prefix}${latest}`,
  };
};

// Whether the commit carrying `headTags` already has a release this one would only repeat. A
// pre-release commit can still become a beta or stable release.
export const isReleased = (headTags, channel) =>
  lastStable(headTags) !== undefined ||
  headTags.some(tag => new RegExp(`^v[\\d.]+-${channel}\\.\\d+$`).test(tag));

const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

const lines = text => text.split('\n').filter(line => line !== '');

const main = () => {
  const dryRun = process.argv.includes('--dry-run');
  const [channel = 'stable'] = process.argv.slice(2).filter(arg => arg !== '--dry-run');
  if (!CHANNELS.includes(channel)) {
    throw new Error(`Unknown channel '${channel}'; use ${CHANNELS.join(', ')}.`);
  }
  if (run('git', ['rev-parse', '--is-shallow-repository']) === 'true') {
    throw new Error(
      'This is a shallow clone; the version needs the full history (fetch-depth: 0).'
    );
  }

  const headTags = lines(run('git', ['tag', '--points-at', 'HEAD']));
  if (isReleased(headTags, channel)) {
    console.log(`Nothing to release: this commit is already ${headTags.join(', ')}.`);
    return;
  }

  const tags = lines(run('git', ['tag', '--merged', 'HEAD', '--list', 'v*']));
  const last = lastStable(tags);
  const range = last === undefined ? 'HEAD' : `${last}..HEAD`;
  const messages = run('git', ['log', '-z', '--format=%B', range]).split('\0');

  const { tag, previous } = nextRelease({ tags, messages, channel });
  console.log(`${previous ?? 'No release yet'} -> ${tag}`);
  if (dryRun) return;

  // With no earlier tag the notes would list every pull request ever merged, which can exceed
  // GitHub's limit.
  const notes =
    previous === undefined
      ? ['--notes', `First ${channel} release.`]
      : ['--generate-notes', '--notes-start-tag', previous];
  const flags = channel === 'stable' ? [] : ['--prerelease'];
  const sha = run('git', ['rev-parse', 'HEAD']);
  console.log(
    run('gh', ['release', 'create', tag, '--target', sha, '--title', tag, ...flags, ...notes])
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
