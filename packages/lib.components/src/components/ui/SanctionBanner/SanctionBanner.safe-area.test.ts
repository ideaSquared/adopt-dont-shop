import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the safe-area rule is checked against the style
// source.
const source = readFileSync(path.resolve(__dirname, './SanctionBanner.css.ts'), 'utf8');
const region = source.match(/export const region = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

describe('SanctionBanner stuck to the top of the screen', () => {
  it('pads below the status bar / notch in a standalone app', () => {
    expect(region).toContain('env(safe-area-inset-top');
  });
});
