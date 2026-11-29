import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// A sticky element only sticks within its parent. AppNavbar used to be the
// sticky element, but AppShell wraps it in a <header> of the same height, so
// it scrolled off with the header. The header, a child of the full-height
// shell, must be the sticky element. vitest stubs vanilla-extract, so computed
// styles are not available; assert the source of truth instead.
const read = (file: string) => readFileSync(path.resolve(__dirname, file), 'utf8');

const styleBlock = (source: string, exportName: string): string =>
  source.match(new RegExp(`export const ${exportName} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ??
  '';

describe('AppShell keeps the top navbar on screen while scrolling', () => {
  it('renders the navbar inside a header that uses the header style', () => {
    expect(read('./AppShell.tsx')).toMatch(
      /<header className=\{styles\.header\}>\s*<AppNavbar \/>/
    );
  });

  it('makes the header sticky at the top of the viewport', () => {
    const block = styleBlock(read('./AppShell.css.ts'), 'header');
    expect(block).toMatch(/position: 'sticky'/);
    expect(block).toMatch(/top: 0/);
  });
});
