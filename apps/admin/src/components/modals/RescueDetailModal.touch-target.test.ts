import { readFileSync } from 'fs';
import path from 'path';
import { lightTheme } from '@adopt-dont-shop/lib.components/theme';
import { describe, expect, it } from 'vitest';

const MIN_TOUCH_TARGET_REM = 2.75; // 44px at the 16px root size

// WCAG 2.5.5 AA recommends 44x44 minimum touch target. This test reads the
// vanilla-extract source so the constraint is enforced regardless of how the
// test environment stubs the CSS modules, and checks the token's value.
describe('RescueDetailModal close button touch target', () => {
  it('sizes the close button from the touch-target token', () => {
    const source = readFileSync(path.resolve(__dirname, './RescueDetailModal.css.ts'), 'utf8');

    const closeButtonBlock = source.match(/export const closeButton = style\(\{[\s\S]*?\}\);/);
    expect(closeButtonBlock).not.toBeNull();
    const block = closeButtonBlock?.[0] ?? '';

    expect(block).toMatch(/minWidth:\s*vars\.size\.touchTarget/);
    expect(block).toMatch(/minHeight:\s*vars\.size\.touchTarget/);
  });

  it('keeps the touch-target token at or above 44px', () => {
    expect(parseFloat(lightTheme.size.touchTarget)).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_REM);
    expect(lightTheme.size.touchTarget).toMatch(/rem$/);
  });
});
