import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone tap-target rule is checked
// against the style source (the same approach LoginPage.styles.test.ts uses).
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('plan limit notice "View plans" link', () => {
  it('has a 44px tap target', () => {
    expect(read('./UpgradePrompt.css.ts')).toMatch(
      /export const viewPlansLink = style\(\{[\s\S]*display: 'inline-flex'[\s\S]*minHeight: vars\.size\.touchTarget/
    );
  });

  it('is applied to the link', () => {
    expect(read('./UpgradePrompt.tsx')).toMatch(
      /<Link to="\/plan" className=\{styles\.viewPlansLink\}>/
    );
  });
});
