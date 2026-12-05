/// <reference types="node" />
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// The banner is fixed to the bottom of the screen. The client's bottom tab bar is fixed there too,
// at vars.zIndex.sticky, and used to cover the banner's buttons on phones because the banner sat at
// a fixed 1000. Vanilla-extract is stubbed under vitest, so assert the style source.
const css = readFileSync(path.resolve(__dirname, './CookieBanner.css.ts'), 'utf8');
const banner = css.match(/export const banner = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

describe('CookieBanner layering', () => {
  it('sits above sticky bars such as the bottom tab bar, and below modals and toasts', () => {
    expect(banner).toMatch(/zIndex: vars\.zIndex\.overlay/);
  });
});
