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

  it('pads the navbar away from the notch at the sides in landscape', () => {
    const navbar = styleBlock(read('./AppNavbar.css.ts'), 'navbarContainer');
    expect(navbar).toMatch(/paddingLeft: 'env\(safe-area-inset-left, 0px\)'/);
    expect(navbar).toMatch(/paddingRight: 'env\(safe-area-inset-right, 0px\)'/);
  });

  it('keeps the chat height in step with the taller navbar', () => {
    expect(read('../chat/ChatPage.css.ts')).toMatch(
      /- \$\{vars\.size\.topNav\} - env\(safe-area-inset-top, 0px\) - \$\{vars\.size\.bottomNav\}/
    );
  });
});

// A landscape phone is wider than the `md` breakpoint but only about 390px high, so the desktop
// navbar did not fit once the notch insets were applied. Phones in landscape now get the same
// compact layout as phones in portrait: everything that depends on the bottom tab bar being there
// has to switch together, or the navbar links would vanish with no tab bar to replace them.
describe('phone layout on landscape phones', () => {
  it('defines the phone layout as narrow screens or short landscape screens', () => {
    const source = read('./phone-layout.ts');
    expect(source).toMatch(/media\.down\('md'\)/);
    expect(source).toMatch(/\(max-height: 500px\) and \(orientation: landscape\)/);
  });

  it.each([
    ['./AppNavbar.css.ts', 'navContent'],
    ['./AppNavbar.css.ts', 'primaryLinks'],
    ['./AppNavbar.css.ts', 'desktopAccountMenu'],
    ['./BottomTabBar.css.ts', 'bar'],
    ['../layout/AppShell.css.ts', 'shellWithBottomNav'],
    ['../chat/ChatPage.css.ts', 'chatContainer'],
  ])('%s %s follows the shared phone layout', (file, exportName) => {
    const block = styleBlock(read(file), exportName);
    expect(block).toMatch(/\[phoneLayout\]/);
    expect(block).not.toMatch(/media\.down\('md'\)/);
  });
});
