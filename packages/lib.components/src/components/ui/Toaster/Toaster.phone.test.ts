import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const css = readFileSync(path.resolve(__dirname, './Toaster.css.ts'), 'utf8');

describe('Toaster phone layout', () => {
  it.each(['top', 'right', 'bottom', 'left'])(
    'adds the %s safe-area inset to the viewport offset',
    side => {
      expect(css).toContain(`env(safe-area-inset-\${side}, 0px)`);
      expect(css).toMatch(new RegExp(`inset\\('${side}'\\)`));
    }
  );

  it('no longer pins toasts a bare 16px from the screen edge', () => {
    expect(css).not.toMatch(/top: vars\.spacing\['3'\]/);
    expect(css).not.toMatch(/bottom: vars\.spacing\['3'\]/);
  });

  it('makes the close button a 44px target on narrow screens', () => {
    expect(css).toMatch(
      /closeButton = style\(\[[\s\S]*media\.down\('md'\)[\s\S]*width: vars\.size\.touchTarget[\s\S]*height: vars\.size\.touchTarget/
    );
  });
});
