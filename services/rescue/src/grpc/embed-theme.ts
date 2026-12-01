// Validation for a rescue's website-embed colour theme. The theme is later
// injected into third-party pages, so the service accepts a strict 6-digit hex
// colour (#RRGGBB) and nothing else: no 3-digit or 8-digit hex, no named
// colours, no rgb()/url() functions, no whitespace. Mirrors the CHECK in
// migration 017.

export type EmbedThemeValue = {
  primary: string;
  background: string;
  text: string;
};

// `$` without the `m` flag only matches at the very end, so a trailing
// newline does not slip through.
const HEX_COLOUR = /^#[0-9A-Fa-f]{6}$/;

export const isValidHexColour = (value: unknown): value is string =>
  typeof value === 'string' && HEX_COLOUR.test(value);

// Names the first invalid colour, or undefined when the whole theme is valid.
export const findInvalidThemeColour = (theme: EmbedThemeValue): keyof EmbedThemeValue | undefined =>
  (['primary', 'background', 'text'] as const).find(key => !isValidHexColour(theme[key]));
