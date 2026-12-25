import { describe, expect, it } from 'vitest';

import { isReleased, nextRelease } from './release.mjs';

describe('next release version', () => {
  it('starts at v1.0.0 when nothing has been released', () => {
    const { tag } = nextRelease({ tags: [], messages: ['fix: a'], channel: 'stable' });
    expect(tag).toBe('v1.0.0');
  });

  it('bumps the patch for a fix', () => {
    const { tag } = nextRelease({ tags: ['v1.2.3'], messages: ['fix(api): a'], channel: 'stable' });
    expect(tag).toBe('v1.2.4');
  });

  it('bumps the patch when only chores were merged', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['chore: a', 'docs: b'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.2.4');
  });

  it('bumps the minor for a feature and resets the patch', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['fix: a', 'feat(web): b'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.3.0');
  });

  it('bumps the major for a breaking marker on any type', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['feat: a', 'fix(api)!: b'],
      channel: 'stable',
    });
    expect(tag).toBe('v2.0.0');
  });

  it('bumps the major for a BREAKING CHANGE footer', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['feat: a\n\nBREAKING CHANGE: b'],
      channel: 'stable',
    });
    expect(tag).toBe('v2.0.0');
  });

  it('ignores a BREAKING CHANGE note quoted by a dependency bump', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['chore(deps): Bump a\n\nBREAKING CHANGE: b'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.2.4');
  });

  it('does not treat a mention of feat in the body as a feature', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.3'],
      messages: ['fix: a\n\nfeat: b'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.2.4');
  });

  it('counts from the highest version, not the alphabetically last tag', () => {
    const { tag } = nextRelease({
      tags: ['v1.9.0', 'v1.10.0'],
      messages: ['feat: a'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.11.0');
  });

  it('starts the first beta at v1.0.0-beta.1', () => {
    const { tag } = nextRelease({ tags: [], messages: ['feat: a'], channel: 'beta' });
    expect(tag).toBe('v1.0.0-beta.1');
  });

  it('counts up betas of the same version', () => {
    const { tag } = nextRelease({
      tags: ['v1.0.0-beta.9', 'v1.0.0-beta.10'],
      messages: ['feat: a'],
      channel: 'beta',
    });
    expect(tag).toBe('v1.0.0-beta.11');
  });

  it('restarts at 1 when moving from alpha to beta', () => {
    const { tag } = nextRelease({
      tags: ['v1.0.0-alpha.4'],
      messages: ['feat: a'],
      channel: 'beta',
    });
    expect(tag).toBe('v1.0.0-beta.1');
  });

  it('finishes a beta as the stable version without the suffix', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.0', 'v1.3.0-beta.2'],
      messages: ['feat: a'],
      channel: 'stable',
    });
    expect(tag).toBe('v1.3.0');
  });

  it('moves the beta to a new major when a breaking change lands', () => {
    const { tag } = nextRelease({
      tags: ['v1.2.0', 'v1.3.0-beta.2'],
      messages: ['feat: a', 'feat!: b'],
      channel: 'beta',
    });
    expect(tag).toBe('v2.0.0-beta.1');
  });

  it('refuses an alpha once the version is in beta', () => {
    const alpha = () =>
      nextRelease({ tags: ['v1.0.0-beta.1'], messages: ['fix: a'], channel: 'alpha' });
    expect(alpha).toThrow('already in beta');
  });
});

describe('already released commits', () => {
  it('does not repeat a release of the same kind', () => {
    expect(isReleased(['v1.0.0-beta.1'], 'beta')).toBe(true);
    expect(isReleased(['v1.0.0'], 'stable')).toBe(true);
    expect(isReleased(['v1.0.0'], 'beta')).toBe(true);
  });

  it('lets a beta commit become the stable release', () => {
    expect(isReleased(['v1.0.0-beta.1'], 'stable')).toBe(false);
  });

  it('ignores tags that are not versions', () => {
    expect(isReleased(['last-mit-release'], 'stable')).toBe(false);
  });
});
