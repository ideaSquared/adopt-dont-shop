import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// On phones vh is the tall viewport, taller than what is visible while the browser toolbars show,
// so the swipe card must use dvh, with vh only as the fallback for browsers without it. vitest
// stubs vanilla-extract, so assert the style source.
const css = readFileSync(path.resolve(__dirname, './SwipeStack.css.ts'), 'utf8');

describe('SwipeStack card height on phones', () => {
  it('sizes the card with dvh and keeps vh only as a fallback', () => {
    expect(css).toContain("height: ['min(70vh, 640px)', 'min(70dvh, 640px)']");
  });

  it('has no other viewport-height value without a dvh pair', () => {
    const vhLengths = css.match(/\d+vh\b/g) ?? [];
    const dvhLengths = css.match(/\d+dvh\b/g) ?? [];
    expect(vhLengths.length).toBeLessThanOrEqual(dvhLengths.length);
  });
});
