import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// jsdom does not lay out CSS, so this reads the vanilla-extract source. With a
// dozen bars on a phone each bar is about 20px wide, so a one-line "08 Jan" label
// runs into its neighbours. Under the sm breakpoint the label must be able to
// wrap inside the width of its bar.
describe('Analytics bar labels on phones', () => {
  it('wrap within the bar instead of staying on one line', () => {
    const source = readFileSync(path.resolve(__dirname, './Analytics.css.ts'), 'utf8');

    const block = source.match(/export const barLabel = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/whiteSpace:\s*'normal'/);
    expect(block).toMatch(/width:\s*'100%'/);
  });

  it('leave room under the bars for a two-line label', () => {
    const source = readFileSync(path.resolve(__dirname, './Analytics.css.ts'), 'utf8');

    const block = source.match(/export const barChart = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/paddingBottom:/);
  });
});
