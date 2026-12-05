import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone sizing rules are
// checked against the style source.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');
const count = (source: string, needle: string): number => source.split(needle).length - 1;

describe('shared control phone sizing', () => {
  const control = read('./control.css.ts');

  it('sizes single-line controls from the touch target token with 16px text below md', () => {
    expect(control).toMatch(
      /controlNarrow = \{[\s\S]*media\.down\('md'\)[\s\S]*height: vars\.size\.touchTarget[\s\S]*fontSize: vars\.typography\.size\.base/
    );
    expect(control).toMatch(/controlNarrowMin = \{[\s\S]*minHeight: vars\.size\.touchTarget/);
  });

  it.each([
    ['../ui/Input.css.ts', '...controlNarrow,', 2],
    ['./TextInput/TextInput.css.ts', '...controlNarrow,', 4],
    ['./SelectInput/SelectInput.css.ts', '...controlNarrowMin,', 2],
    ['./DateInput/DateInput.css.ts', '...controlNarrow,', 1],
    ['./TextArea/TextArea.css.ts', '...controlNarrowFont,', 1],
    ['./MarkdownEditor/MarkdownEditor.css.ts', '...controlNarrowFont,', 1],
  ])('%s applies the phone sizing to its sm and md controls', (file, spread, expected) => {
    expect(count(read(file), spread)).toBe(expected);
  });

  it('gives the checkbox row, radio option and date preset buttons a 44px tap target', () => {
    for (const file of [
      './CheckboxInput/CheckboxInput.css.ts',
      './RadioInput/RadioInput.css.ts',
      './DateRangePicker/DateRangePicker.css.ts',
    ]) {
      const source = read(file);
      expect(source).toMatch(/media\.down\('md'\)/);
      expect(source).toMatch(/minHeight: vars\.size\.touchTarget/);
    }
  });
});
