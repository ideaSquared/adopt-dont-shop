import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');
const block = (source: string, name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('FileUpload phone layout', () => {
  const css = read('./FileUpload/FileUpload.css.ts');

  it('truncates a long file name so the remove button stays in the row', () => {
    expect(block(css, 'fileInfo')).toMatch(/minWidth: 0/);
    const name = block(css, 'fileName');
    expect(name).toMatch(/minWidth: 0/);
    expect(name).toMatch(/textOverflow: 'ellipsis'/);
    expect(name).toMatch(/whiteSpace: 'nowrap'/);
  });

  it('keeps the remove button visible and at least 44px on narrow screens', () => {
    const remove = block(css, 'removeButton');
    expect(remove).toMatch(/flexShrink: 0/);
    expect(remove).toMatch(/media\.down\('md'\)/);
    expect(remove).toMatch(/minHeight: vars\.size\.touchTarget/);
  });
});

describe('SelectInput phone layout', () => {
  const css = read('./SelectInput/SelectInput.css.ts');

  it('drops the 200px trigger floor on narrow screens', () => {
    expect(css).toMatch(/minWidth: '200px',[\s\S]*media\.down\('md'\)\]: \{ minWidth: 0 \}/);
  });

  it('caps the menu at the available height Radix measures', () => {
    expect(css).toMatch(/radix-select-content-available-height/);
    expect(css).not.toMatch(/maxHeight: '300px'/);
  });
});
