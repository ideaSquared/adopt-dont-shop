import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout is checked against the source.
const read = (file: string): string => readFileSync(path.resolve(__dirname, file), 'utf8');
const css = read('./FilterPanel.css.ts');
const tsx = read('./FilterPanel.tsx');

describe('FilterPanel select width', () => {
  it('hands the select a class that FilterPanel styles', () => {
    expect(tsx).toMatch(/<SelectInput[\s\S]*?className=\{styles\.filterSelect\}/);
  });

  it('makes the select fill its field below md, where a field fills the row', () => {
    expect(css).toMatch(
      /globalStyle\(`\$\{filtersContainer\} \$\{filterSelect\}`,\s*\{[\s\S]*?media\.down\('md'\)\]:\s*\{\s*display:\s*'block',\s*width:\s*'100%'/
    );
  });

  it('also stretches the trigger button, which does not fill its container by itself', () => {
    expect(css).toMatch(
      /globalStyle\(`\$\{filtersContainer\} \$\{filterSelect\} \[role="combobox"\]`,\s*\{[\s\S]*?media\.down\('md'\)\]:\s*\{\s*width:\s*'100%'/
    );
  });

  it('leaves the select content-sized above md (the rule is only inside the phone query)', () => {
    const rule =
      css.match(/globalStyle\(`\$\{filtersContainer\} \$\{filterSelect\}`[\s\S]*?\n\}\);/)?.[0] ??
      '';
    expect(rule).not.toBe('');
    const outsideQuery = rule.replace(/'@media':\s*\{[\s\S]*\}\s*,?\s*\n\}\);$/, '');
    expect(outsideQuery).not.toMatch(/width|display/);
  });
});
