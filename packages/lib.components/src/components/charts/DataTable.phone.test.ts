import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone sizing rules are
// checked against the style source.
const css = readFileSync(path.resolve(__dirname, './DataTable.css.ts'), 'utf8');
const block = (name: string): string =>
  css.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('DataTable phone sizing', () => {
  it('raises the table text above 13px on narrow screens', () => {
    expect(block('table')).toMatch(
      /media\.down\('md'\)[\s\S]*fontSize: vars\.typography\.size\.sm/
    );
  });

  it('makes sort buttons a 44px target on narrow screens', () => {
    expect(block('sortButton')).toMatch(
      /media\.down\('md'\)[\s\S]*minHeight: vars\.size\.touchTarget/
    );
  });

  it('raises pagination text and lets it wrap on narrow screens', () => {
    expect(block('pagination')).toMatch(
      /media\.down\('md'\)[\s\S]*fontSize: vars\.typography\.size\.sm/
    );
    expect(block('pagination')).toMatch(/flexWrap: 'wrap'/);
  });
});

describe('DataTable card mode with long unbroken values', () => {
  const rule = (selector: string): string =>
    css.match(
      new RegExp(`globalStyle\\(\`\\$\\{cardsTable\\}${selector}\`, \\{[\\s\\S]*?\\n\\}\\);`)
    )?.[0] ?? '';

  it('stops the table stretching wider than the card on phones', () => {
    expect(css).toMatch(
      /globalStyle\(`\$\{cardsTable\}`, \{[\s\S]*?\[MOBILE\]: \{[^}]*display: 'block'[^}]*width: '100%'/
    );
    expect(rule(' tbody')).toMatch(/\[MOBILE\]: \{[^}]*display: 'block'/);
  });

  it('lets a long value shrink and wrap inside its cell', () => {
    expect(rule(' td')).toMatch(/minWidth: 0/);
    expect(rule(' td')).toMatch(/overflowWrap: 'anywhere'/);
  });

  it('keeps the row label on one line', () => {
    expect(rule(' td::before')).toMatch(/flexShrink: 0/);
  });
});
