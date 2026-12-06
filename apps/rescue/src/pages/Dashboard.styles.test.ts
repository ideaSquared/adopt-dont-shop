import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone tap-target rules are checked
// against the style source (the same approach LoginPage.styles.test.ts uses).
const styles = readFileSync(path.resolve(__dirname, './Dashboard.css.ts'), 'utf8');

// The text of one `export const <name> = style({ ... });` declaration.
const blockOf = (name: string): string => {
  const start = styles.indexOf(`export const ${name} = style(`);
  return styles.slice(start, styles.indexOf('\n});', start));
};

describe('dashboard onboarding banner tap targets', () => {
  it('gives the Add your first pet / Invite team members links a 44px tap target', () => {
    expect(blockOf('onboardingLink')).toMatch(/minHeight: vars\.size\.touchTarget/);
  });

  it('centres the link text in that taller target', () => {
    expect(blockOf('onboardingLink')).toMatch(/display: 'inline-flex'/);
    expect(blockOf('onboardingLink')).toMatch(/alignItems: 'center'/);
  });

  it('makes the dismiss button 44px wide as well as tall', () => {
    expect(blockOf('onboardingDismiss')).toMatch(/minWidth: vars\.size\.touchTarget/);
    expect(blockOf('onboardingDismiss')).toMatch(/minHeight: vars\.size\.touchTarget/);
  });
});
