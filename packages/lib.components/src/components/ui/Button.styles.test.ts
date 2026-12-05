import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone sizing rules are
// checked against the style source.
const source = readFileSync(path.resolve(__dirname, './Button.css.ts'), 'utf8');
const sizeBlock = (size: string): string =>
  source.match(new RegExp(`\\n      ${size}: \\{[\\s\\S]*?\\n      \\},`))?.[0] ?? '';

describe('Button phone sizing', () => {
  it.each(['sm', 'md'])('keeps the %s size at the 44px touch target on narrow screens', size => {
    const block = sizeBlock(size);
    expect(block).toMatch(/media\.down\('md'\)/);
    expect(block).toMatch(/minHeight:\s*vars\.size\.touchTarget/);
  });

  it('does not rely on a base-level min-height that the size variants would override', () => {
    expect(source).not.toMatch(/max-width: 768px/);
  });

  it('lets long labels wrap inside the available width at every screen size', () => {
    const base =
      source.match(/export const button = recipe\(\{\s*base: \{[\s\S]*?\n {4}'@media'/)?.[0] ?? '';
    expect(base).toMatch(/whiteSpace:\s*'normal'/);
    expect(base).toMatch(/maxWidth:\s*'100%'/);
    expect(source).not.toMatch(/nowrap/);
  });

  it('does not pin a button to its single-line width, so a long label can shrink and wrap', () => {
    expect(source).not.toMatch(/flexShrink:\s*0,\s*\n\s*textDecoration/);
    expect(source.match(/flexShrink/g)).toHaveLength(1); // the icon container only
  });

  it('only tightens the line height on narrow screens', () => {
    expect(source).toMatch(/media\.down\('md'\)\]:\s*\{\s*lineHeight:\s*'1\.25'\s*\}/);
  });
});
