import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// jsdom does not lay out CSS, so this reads the vanilla-extract source. A long
// email or rescue name must wrap inside the user detail card on a phone, and
// the status badges must not squeeze the name into a sliver.
const source = readFileSync(path.resolve(__dirname, './UserDetailPanel.css.ts'), 'utf8');

const blockOf = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('User detail panel with long values on phones', () => {
  it('lets overview items shrink below their content width', () => {
    expect(blockOf('detailItem')).toMatch(/minWidth:\s*0/);
  });

  it('wraps long overview values instead of overflowing the card', () => {
    expect(blockOf('detailValue')).toMatch(/overflowWrap:\s*'anywhere'/);
  });

  it('stacks the header badges on phones so the name keeps its width', () => {
    const block = blockOf('headerBadges');

    expect(block).toMatch(/media\.down\('sm'\)/);
    expect(block).toMatch(/flexDirection:\s*'column'/);
  });
});
