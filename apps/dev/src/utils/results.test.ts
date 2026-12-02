import { describe, expect, it } from 'vitest';

import { findIds, previewWarnings } from './results';

describe('previewWarnings', () => {
  it("reads the warnings from a preview's result", () => {
    expect(
      previewWarnings({ dryRun: 'preview-only', warnings: ['Creates real rows.', 3], request: {} })
    ).toEqual(['Creates real rows.']);
  });

  it('has none when the result carries none', () => {
    expect(previewWarnings({ request: {} })).toEqual([]);
    expect(previewWarnings('text')).toEqual([]);
  });
});

describe('findIds', () => {
  it('lists the ids a recipe returned, and nothing else', () => {
    expect(
      findIds({
        rescueId: 'r1',
        rescueName: 'Paws',
        petIds: ['p1'],
        ownerUserId: 'u1',
        emptyId: '',
      })
    ).toEqual([
      ['rescueId', 'r1'],
      ['ownerUserId', 'u1'],
    ]);
  });
});
