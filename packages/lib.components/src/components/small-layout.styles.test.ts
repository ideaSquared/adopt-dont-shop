import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('error and not-found screens on phones', () => {
  it('sizes the error screen from the visible viewport with less card padding', () => {
    const css = read('./ui/ErrorBoundary/ErrorBoundary.css.ts');
    expect(css).toMatch(/minHeight: \['100vh', '100dvh'\]/);
    expect(css).toMatch(/media\.down\('md'\)\]: \{ padding: vars\.spacing\['4'\] \}/);
  });

  it('reduces not-found padding and makes suggestion links 44px targets', () => {
    const css = read('./ui/NotFoundPage/NotFoundPage.css.ts');
    expect(css).toMatch(/media\.down\('md'\)\]: \{ padding: vars\.spacing\['4'\] \}/);
    expect(css).toMatch(/media\.down\('md'\)\]: \{[^}]*minHeight: vars\.size\.touchTarget/);
  });
});

describe('shared layout pieces on phones', () => {
  it('keeps the container side gutters at 16px instead of shrinking them', () => {
    const css = read('./layout/Container/Container.css.ts');
    expect(css).not.toMatch(/max-width/);
    expect(css).not.toMatch(/paddingLeft: vars\.spacing\['2'\]/);
  });

  it('makes the detail panel close button a 44px target on narrow screens', () => {
    const css = read('./data/EntityInspector/EntityInspector.css.ts');
    expect(css).toMatch(
      /closeButton = style\(\{[\s\S]*media\.down\('md'\)[\s\S]*width: vars\.size\.touchTarget/
    );
  });

  it('lets badge text wrap inside a narrow card', () => {
    const css = read('./ui/Badge.css.ts');
    expect(css).toMatch(/maxWidth: '100%'/);
    expect(css).toMatch(
      /media\.down\('md'\)\]: \{ whiteSpace: 'normal', overflowWrap: 'anywhere' \}/
    );
  });

  it('lets card footer actions wrap', () => {
    expect(read('./ui/Card.css.ts')).toMatch(/cardFooter = recipe\(\{[\s\S]*flexWrap: 'wrap'/);
  });
});
