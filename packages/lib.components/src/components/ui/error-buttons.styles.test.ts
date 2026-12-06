import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the touch rules are checked against the style
// source.
const read = (file: string): string => readFileSync(path.resolve(__dirname, file), 'utf8');
const block = (source: string, name: string): string =>
  source.match(new RegExp(`(?:export )?const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ??
  '';

describe('error recovery buttons are 44px tap targets on phones', () => {
  it('ErrorState retry button', () => {
    const retry = block(read('./ErrorState/ErrorState.css.ts'), 'retryButton');
    expect(retry).toMatch(/media\.down\('md'\)[\s\S]*minHeight: vars\.size\.touchTarget/);
  });

  it('ErrorBoundary Try again and Reload page buttons', () => {
    const base = block(read('./ErrorBoundary/ErrorBoundary.css.ts'), 'buttonBase');
    expect(base).toMatch(/media\.down\('md'\)[\s\S]*minHeight: vars\.size\.touchTarget/);
  });
});
