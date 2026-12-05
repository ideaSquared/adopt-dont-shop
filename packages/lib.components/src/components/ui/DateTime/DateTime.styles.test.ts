import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { darkTheme, lightTheme, normalTheme } from '../../../styles/theme';

// Plain WCAG 2.x relative-luminance / contrast-ratio maths, as in styles/colors.contrast.test.ts.
const relativeLuminance = (hex: string): number => {
  const [r, g, b] = [0, 2, 4]
    .map(i => parseInt(hex.replace('#', '').slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrastRatio = (a: string, b: string): number => {
  const [la, lb] = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const AA_NORMAL_TEXT = 4.5;

// Vanilla-extract styles are stubbed in jsdom, so the colours are checked against the style source.
const source = readFileSync(path.resolve(__dirname, './DateTime.css.ts'), 'utf8');
const block = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('DateTime tooltip colours', () => {
  it('paints text.primary on a background.body label, the same pairing as Tooltip', () => {
    const content = block('tooltipContent');
    expect(content).toMatch(/backgroundColor: vars\.text\.primary/);
    expect(content).toMatch(/color: vars\.background\.body/);
    expect(block('tooltipArrow')).toMatch(/fill: vars\.text\.primary/);
  });

  it.each([
    ['light', lightTheme],
    ['normal', normalTheme],
    ['dark', darkTheme],
  ] as const)('%s theme: that pairing clears WCAG AA for normal text', (_name, theme) => {
    expect(contrastRatio(theme.background.body, theme.text.primary)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });

  it('does not use the semi-transparent modal scrim as a surface', () => {
    expect(source).not.toMatch(/background\.overlay/);
  });

  it('keeps each clock row transparent, so its text sits on the tooltip surface', () => {
    const row = block('clockContainer');
    expect(row).not.toMatch(/backgroundColor/);
    expect(row).not.toMatch(/boxShadow/);
  });
});
