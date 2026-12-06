import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the touch size is checked against the style
// source.
const source = readFileSync(path.resolve(__dirname, './ReactionDisplay.css.ts'), 'utf8');
const base = source.match(/const reactionBadgeBase = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

describe('ReactionDisplay chips on touch screens', () => {
  it('are at least 28px tall on a coarse pointer', () => {
    expect(base).toMatch(/\(pointer: coarse\)[\s\S]*minHeight: '1\.75rem'/);
  });

  it('keep their compact desktop height (no unconditional minHeight)', () => {
    expect(base.replace(/'@media'[\s\S]*$/, '')).not.toMatch(/minHeight/);
  });
});
