import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// jsdom does not lay out CSS, so this reads the vanilla-extract source. On a
// phone the metric cards must sit two to a row (a 150px minimum fits two columns
// down to 360px wide) instead of one tall card per row, matching the Dashboard,
// Moderation, Support and Messages metric grids.
describe('Analytics metric cards on phones', () => {
  it('use a 150px minimum column under the sm breakpoint', () => {
    const source = readFileSync(path.resolve(__dirname, './Analytics.css.ts'), 'utf8');

    const block = source.match(/export const statsGrid = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/minmax\(150px, 1fr\)/);
  });
});

// At 360px the time-range select and the Export Report button do not fit side by
// side; without wrapping the button is pushed past the right edge and clipped.
describe('Analytics header controls on phones', () => {
  it('wrap under the sm breakpoint so the Export Report button stays on screen', () => {
    const source = readFileSync(path.resolve(__dirname, './Analytics.css.ts'), 'utf8');

    const block = source.match(/export const headerActions = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/flexWrap:\s*'wrap'/);
  });
});
