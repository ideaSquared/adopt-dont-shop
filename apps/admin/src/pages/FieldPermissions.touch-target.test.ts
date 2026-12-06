import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// jsdom does not lay out CSS, so this reads the vanilla-extract source and checks
// that the access selects get the touch-target token (44px) as their minimum
// height on phones. Same approach as RescueDetailModal.touch-target.test.ts.
describe('Field Permissions access selects on phones', () => {
  it('have a 44px minimum height from the touch-target token', () => {
    const source = readFileSync(path.resolve(__dirname, './FieldPermissions.css.ts'), 'utf8');

    const block = source.match(/const accessSelect = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/minHeight:\s*vars\.size\.touchTarget/);
  });
});
