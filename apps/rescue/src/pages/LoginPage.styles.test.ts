import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone tap-target rules are checked
// against the style source (the same approach lib.components uses for its controls).
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('login page tap targets', () => {
  const styles = read('./LoginPage.css.ts');

  it('gives the links in the sign-in form (Forgot your password?, Register your rescue) a 44px tap target', () => {
    expect(styles).toMatch(
      /globalStyle\(`\$\{authLinks\} a`, \{[\s\S]*minHeight: vars\.size\.touchTarget/
    );
  });

  it('wraps the sign-in form in that container', () => {
    const page = read('./LoginPage.tsx');
    expect(page).toMatch(/<div className=\{styles\.authLinks\}>[\s\S]*<LoginForm/);
  });
});
