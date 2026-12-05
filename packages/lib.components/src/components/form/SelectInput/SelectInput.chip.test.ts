import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so this is checked in the style source.
describe('SelectInput multi-value chip', () => {
  const css = readFileSync(path.resolve(__dirname, './SelectInput.css.ts'), 'utf8');
  const chip = css.match(/export const multiValue = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

  it('does not clip the enlarged remove tap area', () => {
    expect(chip).not.toMatch(/overflow: 'hidden'/);
  });

  it('keeps long labels truncating inside the chip', () => {
    const label = css.match(/export const multiValueLabel = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';
    expect(label).toMatch(/overflow: 'hidden'/);
    expect(label).toMatch(/textOverflow: 'ellipsis'/);
  });
});
