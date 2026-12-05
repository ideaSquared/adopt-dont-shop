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

  it('lets long labels wrap inside the available width on narrow screens', () => {
    expect(source).toMatch(
      /media\.down\('md'\)\]:\s*\{\s*whiteSpace:\s*'normal',\s*maxWidth:\s*'100%'/
    );
  });
});
