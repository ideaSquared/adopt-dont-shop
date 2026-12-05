import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// The client is installed as a standalone app drawn edge to edge (viewport-fit=cover), so a bar
// that sits against the screen edge has to pad for the notch and the home indicator. vitest stubs
// vanilla-extract, so assert the style sources.
const read = (relative: string) => readFileSync(path.resolve(__dirname, relative), 'utf8');

const styleBlock = (source: string, exportName: string): string =>
  source.match(new RegExp(`export const ${exportName} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ??
  '';

describe('safe-area insets', () => {
  it('pads the top navbar below the notch', () => {
    const block = styleBlock(read('./AppNavbar.css.ts'), 'navbarContainer');
    expect(block).toMatch(/paddingTop: 'env\(safe-area-inset-top, 0px\)'/);
  });

  it('pads the bottom tab bar away from the left and right screen edges', () => {
    const block = styleBlock(read('./BottomTabBar.css.ts'), 'bar');
    expect(block).toMatch(/paddingLeft: 'env\(safe-area-inset-left, 0px\)'/);
    expect(block).toMatch(/paddingRight: 'env\(safe-area-inset-right, 0px\)'/);
  });

  it('keeps the chat height in step with the taller navbar', () => {
    expect(read('../chat/ChatPage.css.ts')).toMatch(
      /- \$\{vars\.size\.topNav\} - env\(safe-area-inset-top, 0px\) - \$\{vars\.size\.bottomNav\}/
    );
  });
});
