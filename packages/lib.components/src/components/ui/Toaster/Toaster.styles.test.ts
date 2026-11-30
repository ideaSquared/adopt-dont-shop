import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { darkTheme, lightTheme, normalTheme } from '../../../styles/theme';

/**
 * Each toast tone paints `colors.<tone>TextEmphasis` text on a
 * `colors.<tone>BgSubtle` surface (and the action button flips the pair).
 * Plain WCAG 2.x relative-luminance / contrast-ratio maths, as in
 * styles/colors.contrast.test.ts, checked on every theme.
 */
const hexToRgb = (hex: string): readonly number[] => {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16));
};

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex)
    .map(c => c / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrastRatio = (hexA: string, hexB: string): number => {
  const lA = relativeLuminance(hexA);
  const lB = relativeLuminance(hexB);
  return (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
};

const AA_NORMAL_TEXT = 4.5;

const THEMES = [
  ['light', lightTheme],
  ['normal', normalTheme],
  ['dark', darkTheme],
] as const;

const TONE_PAIRS = THEMES.flatMap(([themeName, theme]) => [
  [themeName, 'success', theme.colors.successTextEmphasis, theme.colors.successBgSubtle],
  [themeName, 'error', theme.colors.dangerTextEmphasis, theme.colors.dangerBgSubtle],
  [themeName, 'warning', theme.colors.warningTextEmphasis, theme.colors.warningBgSubtle],
  [themeName, 'info', theme.colors.infoTextEmphasis, theme.colors.infoBgSubtle],
]);

describe('Toaster tone contrast', () => {
  it.each(TONE_PAIRS)('%s theme: %s toast text clears AA', (_theme, _tone, text, surface) => {
    expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
});

// vitest stubs vanilla-extract, so media queries cannot be evaluated: assert the source.
describe('Toaster honours prefers-reduced-motion', () => {
  const source = readFileSync(path.resolve(__dirname, './Toaster.css.ts'), 'utf8');

  it('turns the entry animation off under reduced motion', () => {
    expect(source).toMatch(/'\(prefers-reduced-motion: reduce\)': \{[^}]*animation: 'none'/);
  });
});
