import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
// lightTheme is not exported from the `/theme` entry (and the package root is
// mocked in setup-tests), so read the raw token values from source.
import { lightTheme } from '@adopt-dont-shop/lib.components/theme';

const WCAG_MIN_TOUCH_TARGET_PX = 44;
const REM_PX = 16;

// WCAG 2.5.5 AA recommends 44x44 minimum touch target. vitest stubs
// vanilla-extract, so the stylesheet is read as text to check it uses the
// touch-target token, and the token value is checked against the minimum.
describe('SwipeFloatingButton close button touch target', () => {
  it('sizes the close button from the touchTarget token', () => {
    const source = readFileSync(path.resolve(__dirname, './SwipeFloatingButton.css.ts'), 'utf8');

    const block = source.match(/export const closeButton = style\(\{[\s\S]*?\}\);/)?.[0] ?? '';
    expect(block).not.toBe('');

    expect(block).toMatch(/minWidth:\s*vars\.size\.touchTarget/);
    expect(block).toMatch(/minHeight:\s*vars.size\.touchTarget/);
  });

  it('keeps the touchTarget token at or above 44px', () => {
    const rem = Number.parseFloat(lightTheme.size.touchTarget);
    expect(lightTheme.size.touchTarget).toMatch(/rem$/);
    expect(rem * REM_PX).toBeGreaterThanOrEqual(WCAG_MIN_TOUCH_TARGET_PX);
  });
});
