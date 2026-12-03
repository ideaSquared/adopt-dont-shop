import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
// lightTheme is not exported from the `/theme` entry (and the package root is
// mocked in setup-tests), so read the raw token values from source.
import { lightTheme } from '@adopt-dont-shop/lib.components/theme';

/**
 * ADS-1326: axe-core's Playwright smoke gate (e2e/tests/a11y/axe-smoke.spec.ts)
 * caught text elements in SwipeHero failing WCAG AA (4.5:1). The hero is now
 * rose (brandFixed.primaryHover -> brandFixed.primaryDeep). Contrast is
 * computed from the token VALUES (lightTheme.brandFixed / onMedia, which never
 * flip by theme), and the stylesheet is checked to reference those tokens.
 * Ratios are WCAG 2.x relative-luminance calculations, checked against BOTH
 * gradient stops.
 */
type Rgb = [number, number, number];

const hexToRgb = (hex: string): Rgb => {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16)) as Rgb;
};

/** Parses '#rrggbb' or 'rgb(r g b / a)' into an rgb triple and alpha. */
const parseColor = (value: string): { rgb: Rgb; alpha: number } => {
  if (value.startsWith('#')) {
    return { rgb: hexToRgb(value), alpha: 1 };
  }
  const match = value.match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)/);
  if (!match) {
    throw new Error(`Unparseable colour token: ${value}`);
  }
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: match[4] === undefined ? 1 : Number(match[4]),
  };
};

const relativeLuminance = ([r, g, b]: Rgb): number => {
  const [rs, gs, bs] = [r, g, b]
    .map(c => c / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
};

const contrastRatio = (a: Rgb, b: Rgb): number => {
  const [lA, lB] = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
};

/** Alpha-blends a translucent token colour over an opaque background. */
const blendOver = (token: string, bg: Rgb): Rgb => {
  const { rgb, alpha } = parseColor(token);
  return rgb.map((c, i) => Math.round(alpha * c + (1 - alpha) * bg[i])) as Rgb;
};

const { brandFixed, onMedia } = lightTheme;
const AA_NORMAL_TEXT = 4.5;
const GRADIENT_STOPS = [
  ['primaryHover', brandFixed.primaryHover],
  ['primaryDeep', brandFixed.primaryDeep],
] as const;
const white = parseColor(onMedia.text).rgb;

// vitest stubs vanilla-extract, so computed styles are not available: the
// stylesheet is read as text to check it references the tokens.
const source = readFileSync(path.resolve(__dirname, './SwipeHero.css.ts'), 'utf8');

const styleBlock = (selector: string): string =>
  source.match(new RegExp(`${selector}[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

const BLOCKS = {
  heroContainer: 'export const heroContainer = style\\(\\{',
  subtitle: 'export const subtitle = style\\(\\{',
  primaryButton: 'export const primaryButton = style\\(\\{',
  featureCardH2: 'globalStyle\\(`\\$\\{featureCard\\} h2`',
  featureCardP: 'globalStyle\\(`\\$\\{featureCard\\} p`',
} as const;

describe('SwipeHero text contrast against the rose heroContainer gradient (ADS-1326)', () => {
  it.each(GRADIENT_STOPS)('swipeBadge gold text clears AA over scrimSubtle on %s', (_n, stop) => {
    const bg = blendOver(onMedia.scrimSubtle, hexToRgb(stop));
    expect(contrastRatio(parseColor(brandFixed.accentGold).rgb, bg)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });

  it.each(GRADIENT_STOPS)(
    'secondaryButton white text clears AA over scrimSubtle on %s',
    (_n, stop) => {
      const bg = blendOver(onMedia.scrimSubtle, hexToRgb(stop));
      expect(contrastRatio(white, bg)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  );

  // The subtitle and feature-card text are rendered at full opacity: any
  // opacity below 1 blends the white text toward the background and drops
  // it under AA over the lighter stop.
  it.each(GRADIENT_STOPS)('subtitle white text clears AA over %s', (_n, stop) => {
    expect(contrastRatio(white, hexToRgb(stop))).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });

  it.each(GRADIENT_STOPS)(
    'featureCard white text clears AA over surfaceSubtle on %s',
    (_n, stop) => {
      const bg = blendOver(onMedia.surfaceSubtle, hexToRgb(stop));
      expect(contrastRatio(white, bg)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  );

  it('primaryButton primaryActive text clears AA on its white background', () => {
    expect(contrastRatio(parseColor(brandFixed.primaryActive).rgb, white)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });

  it('primaryButton primaryActive text clears AA on the hover (textMuted) background', () => {
    const hoverBg = blendOver(onMedia.textMuted, hexToRgb(brandFixed.primaryHover));
    expect(contrastRatio(parseColor(brandFixed.primaryActive).rgb, hoverBg)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });
});

describe('SwipeHero stylesheet references the tokens the contrast checks use', () => {
  it('heroContainer gradient runs from brandFixed.primaryHover to brandFixed.primaryDeep', () => {
    const block = styleBlock(BLOCKS.heroContainer);
    expect(block).toContain('vars.brandFixed.primaryHover');
    expect(block).toContain('vars.brandFixed.primaryDeep');
  });

  it('primaryButton uses a white background with primaryActive text', () => {
    const block = styleBlock(BLOCKS.primaryButton);
    expect(block).toMatch(/background: vars\.onMedia\.text/);
    expect(block).toMatch(/color: vars\.brandFixed\.primaryActive/);
  });

  it('swipeBadge uses the accentGold token', () => {
    expect(styleBlock('export const swipeBadge = style\\(\\{')).toMatch(
      /color: vars\.brandFixed\.accentGold/
    );
  });

  it.each([
    ['subtitle', BLOCKS.subtitle],
    ['featureCard p', BLOCKS.featureCardP],
  ])('%s sets no opacity', (_name, selector) => {
    const block = styleBlock(selector);
    expect(block).not.toBe('');
    expect(block).not.toMatch(/opacity:/);
  });
});

// GlobalStyles in lib.components colours every `p` and heading slate. Element
// rules beat the white inherited from heroContainer, so each text style must
// set the onMedia.text colour itself, or it renders dark-on-rose.
describe('SwipeHero text sets its own onMedia.text colour over the global p/heading colours', () => {
  it.each([
    ['subtitle', BLOCKS.subtitle],
    ['featureCard h2', BLOCKS.featureCardH2],
    ['featureCard p', BLOCKS.featureCardP],
  ])('%s sets color vars.onMedia.text', (_name, selector) => {
    expect(styleBlock(selector)).toMatch(/color: vars\.onMedia\.text/);
  });
});
