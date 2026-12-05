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
