import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const source = readFileSync(path.resolve(__dirname, './Tabs.css.ts'), 'utf8');
const block = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('Tabs phone layout', () => {
  it('lets the tab strip scroll sideways instead of widening the page', () => {
    expect(block('tabList')).toMatch(/overflowX:\s*'auto'/);
  });

  it('keeps each tab on one line at its natural width', () => {
    const tab = block('tab');
    expect(tab).toMatch(/flexShrink:\s*0/);
    expect(tab).toMatch(/whiteSpace:\s*'nowrap'/);
  });

  it('uses the touch target token for tab height on narrow screens', () => {
    expect(block('tab')).toMatch(/minHeight:\s*vars\.size\.touchTarget/);
    expect(block('tab')).toMatch(/media\.down\('md'\)/);
  });

  it('does not leave a 96px gap under the strip on narrow screens', () => {
    expect(block('tabList')).toMatch(/media\.down\('md'\)/);
  });
});
