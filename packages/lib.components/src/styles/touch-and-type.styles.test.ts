import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so these rules are checked against the style source.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');
const globals = read('./GlobalStyles.css.ts');

describe('hover effects on touch devices', () => {
  it('does not leave links nudged after a tap', () => {
    expect(globals).toMatch(
      /globalStyle\('a:hover'[\s\S]*'\(hover: none\)': \{ transform: 'none' \}/
    );
  });

  it('only lifts and scales hoverable cards where a pointer can hover', () => {
    const card = read('../components/ui/Card.css.ts');
    expect(card).toMatch(
      /'\(hover: hover\)': \{\s*selectors: \{\s*'&:hover': \{ transform: 'translateY\(-4px\) scale\(1\.02\)'/
    );
  });

  it('does not leave buttons lifted after a tap', () => {
    expect(read('../components/ui/Button.css.ts')).toMatch(
      /'\(hover: none\)': \{ selectors: \{ '&:hover:not\(:disabled\)': \{ transform: 'none' \} \} \}/
    );
  });

  it('keeps a visible tap highlight instead of switching it off', () => {
    expect(globals).not.toMatch(/WebkitTapHighlightColor: 'transparent'/);
    expect(globals).toMatch(/WebkitTapHighlightColor:/);
  });
});

describe('typography', () => {
  it('follows the browser font-size setting instead of forcing 16px', () => {
    expect(globals).toMatch(/globalStyle\('html', \{[\s\S]*?fontSize: '100%'/);
    expect(globals).not.toMatch(/fontSize: '16px'/);
  });

  it.each(['h1', 'h2', 'h3'])('steps %s down on narrow screens', tag => {
    expect(globals).toMatch(
      new RegExp(`globalStyle\\('${tag}', \\{[\\s\\S]*?media\\.down\\('md'\\)`)
    );
  });

  it('steps the largest Heading sizes down on narrow screens', () => {
    const heading = read('../components/ui/Heading.css.ts');
    expect(heading.match(/\.\.\.down\(/g)).toHaveLength(4);
    expect(heading).toMatch(/media\.down\('md'\)/);
  });
});
