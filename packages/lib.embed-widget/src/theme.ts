import { isRecord } from './guards';

export type Theme = {
  primary: string;
  background: string;
  text: string;
  // Colour for text that wants the brand colour: the primary if it is readable on the background.
  accent: string;
  // Colour for borders and the focus ring: the primary if it reaches 3:1 on the background.
  ring: string;
};

export const DEFAULT_COLOURS = {
  primary: '#e11d48',
  background: '#ffffff',
  text: '#1f2937',
} as const;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
export const MIN_TEXT_CONTRAST = 4.5;
const MIN_UI_CONTRAST = 3;

// Only #rgb / #rrggbb survive, normalised to #rrggbb: anything else could carry CSS.
const toHex = (value: unknown): string | null => {
  if (typeof value !== 'string' || !HEX.test(value.trim())) {
    return null;
  }
  const digits = value.trim().slice(1).toLowerCase();
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits;
  return `#${full}`;
};

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrastRatio = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

// The rescue picks the colours, so they are checked rather than trusted: unreadable text falls
// back to the defaults, and a brand colour that is too faint is kept for decoration only.
export const resolveTheme = (input: unknown): Theme => {
  const raw = isRecord(input) ? input : {};
  const chosenBackground = toHex(raw.background) ?? DEFAULT_COLOURS.background;
  const chosenText = toHex(raw.text) ?? DEFAULT_COLOURS.text;
  const readable = contrastRatio(chosenText, chosenBackground) >= MIN_TEXT_CONTRAST;
  const background = readable ? chosenBackground : DEFAULT_COLOURS.background;
  const text = readable ? chosenText : DEFAULT_COLOURS.text;
  const primary = toHex(raw.primary) ?? DEFAULT_COLOURS.primary;
  const primaryContrast = contrastRatio(primary, background);
  return {
    primary,
    background,
    text,
    accent: primaryContrast >= MIN_TEXT_CONTRAST ? primary : text,
    ring: primaryContrast >= MIN_UI_CONTRAST ? primary : text,
  };
};

const themeVariables = (theme: Theme): Record<string, string> => ({
  '--ads-primary': theme.primary,
  '--ads-bg': theme.background,
  '--ads-text': theme.text,
  '--ads-accent': theme.accent,
  '--ads-ring': theme.ring,
});

export const applyTheme = (container: HTMLElement, theme: Theme): void =>
  Object.entries(themeVariables(theme)).forEach(([name, value]) =>
    container.style.setProperty(name, value)
  );
