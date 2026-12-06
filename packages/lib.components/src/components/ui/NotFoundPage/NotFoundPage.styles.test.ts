import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the sizing rule is checked against the style
// source.
const source = readFileSync(path.resolve(__dirname, './NotFoundPage.css.ts'), 'utf8');

describe('NotFoundPage sizing', () => {
  it('centres in the visible viewport on phones, keeping vh as the fallback', () => {
    expect(source).toContain("minHeight: ['70vh', '70dvh']");
    expect(source).not.toMatch(/minHeight: '70vh'/);
  });
});
