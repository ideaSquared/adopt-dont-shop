import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone tap-target rules are checked
// against the style source (the same approach LoginPage.styles.test.ts uses).
const styles = readFileSync(path.resolve(__dirname, './PetCard.css.ts'), 'utf8');

const selectBox = styles.slice(
  styles.indexOf('export const selectCheckboxLabel = style('),
  styles.indexOf('\n});', styles.indexOf('export const selectCheckboxLabel = style(')) + 4
);

describe('pet card selection checkbox on a phone', () => {
  it('is a 44px box', () => {
    expect(selectBox).toMatch(
      /media\.down\('md'\)[\s\S]*boxSizing: 'content-box'[\s\S]*width: vars\.size\.touchTarget[\s\S]*height: vars\.size\.touchTarget/
    );
  });

  it('stretches the shared checkbox rows to fill that box, so the whole box is the tap target', () => {
    expect(styles).toMatch(
      /globalStyle\(`\$\{selectCheckboxLabel\} > div`, \{[\s\S]*media\.down\('md'\)[\s\S]*width: '100%'[\s\S]*height: '100%'/
    );
    expect(styles).toMatch(
      /globalStyle\(`\$\{selectCheckboxLabel\} > div > div`, \{[\s\S]*media\.down\('md'\)[\s\S]*flex: 1[\s\S]*justifyContent: 'center'/
    );
  });
});
