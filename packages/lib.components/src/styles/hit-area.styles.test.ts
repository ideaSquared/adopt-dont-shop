import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the rules are checked against the style source.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('expanded hit area', () => {
  const mixin = read('./hit-area.css.ts');

  it('grows the tap area to the touch target below md without a visual change', () => {
    expect(mixin).toMatch(/width: vars\.size\.touchTarget/);
    expect(mixin).toMatch(/height: vars\.size\.touchTarget/);
    expect(mixin).toMatch(/media\.down\('md'\)/);
    expect(mixin).toMatch(/'&::after'/);
  });

  it.each([
    ['../components/form/SelectInput/SelectInput.css.ts', 'expandHitAreaRelative', 2],
    ['../components/data/SearchToolbar/SearchToolbar.css.ts', 'expandHitAreaRelative', 1],
    ['../components/ui/Badge.css.ts', 'expandHitAreaRelative', 1],
    ['../components/ui/ImageGallery/ImageGallery.css.ts', 'expandHitAreaRelative', 1],
    ['../components/ui/Alert.css.ts', 'expandHitArea', 1],
  ])('%s composes the shared hit area', (file, name, uses) => {
    const source = read(file);
    expect(source.split(`  ${name},`).length - 1).toBe(uses);
  });

  it('does not override the absolute position of the alert close button', () => {
    expect(read('../components/ui/Alert.css.ts')).not.toMatch(/expandHitAreaRelative/);
  });

  it('enlarges the table row checkbox on phones', () => {
    expect(read('../components/charts/DataTable.css.ts')).toMatch(/1\.5rem/);
  });
});
