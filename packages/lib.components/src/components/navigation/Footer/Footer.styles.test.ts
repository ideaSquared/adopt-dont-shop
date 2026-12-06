import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the touch rules are checked against the style
// source.
const css = readFileSync(path.resolve(__dirname, './Footer.css.ts'), 'utf8');
const block = (name: string): string =>
  css.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('footer links on phone-width touch screens', () => {
  const link = block('footerLink');

  it('are 44px tap targets only when the screen is phone-width AND the pointer is coarse', () => {
    expect(css).toMatch(/PHONE_TOUCH = `\$\{media\.down\('md'\)\} and \(pointer: coarse\)`/);
    expect(link).toMatch(/\[PHONE_TOUCH\]: \{[\s\S]*minHeight: vars\.size\.touchTarget/);
    expect(link).toMatch(/\[PHONE_TOUCH\]: \{[\s\S]*minWidth: vars\.size\.touchTarget/);
  });

  it('centre their text in the larger target', () => {
    expect(link).toMatch(/\[PHONE_TOUCH\]: \{[\s\S]*display: 'inline-flex'/);
    expect(link).toMatch(/\[PHONE_TOUCH\]: \{[\s\S]*alignItems: 'center'/);
    expect(link).toMatch(/\[PHONE_TOUCH\]: \{[\s\S]*justifyContent: 'center'/);
  });

  it('keep their compact size for mouse users (no unconditional size)', () => {
    const outsideMedia = link.replace(/'@media'[\s\S]*$/, '');
    expect(outsideMedia).not.toMatch(/minHeight|minWidth|inline-flex/);
  });

  it('drop the row gap in the links row so the larger targets do not add extra space', () => {
    expect(block('footerLinks')).toMatch(/\[PHONE_TOUCH\]: \{[^}]*rowGap: 0/);
  });
});
