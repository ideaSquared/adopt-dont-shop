import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the notch / home-indicator padding is checked
// against the style source. The app asks for edge-to-edge (viewport-fit=cover), so in landscape
// the notch sits at the left or right edge: anything that touches those edges must pad for it.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

const EDGE_TO_EDGE = [
  { name: 'the page content', file: './components/shared/Layout.css.ts', block: 'mainContent' },
  { name: 'the footer strip', file: './components/shared/Layout.css.ts', block: 'layoutFooter' },
  {
    name: 'the profile Save bar',
    file: './components/rescue/RescueProfileForm.css.ts',
    block: 'buttonGroup',
  },
  {
    name: 'the adoption policy Save bar',
    file: './components/rescue/AdoptionPolicyForm.css.ts',
    block: 'buttonGroup',
  },
  {
    name: 'the registration Back / Next bar',
    file: './pages/RegisterRescue.css.ts',
    block: 'buttonRow',
  },
  {
    name: 'the pet bulk action bar',
    file: './components/pets/PetBulkActionBar.css.ts',
    block: 'container',
  },
  {
    name: 'the application bulk action bar',
    file: './components/applications/BulkActionBar.css.ts',
    block: 'container',
  },
];

// The text of one `export const <block> = style({ ... });` declaration.
const blockSource = (source: string, block: string): string => {
  const start = source.indexOf(`export const ${block} = style(`);
  const end = source.indexOf('\n});', start);
  return source.slice(start, end);
};

describe('landscape safe-area padding (notch at the left or right edge)', () => {
  it.each(EDGE_TO_EDGE)('pads $name for both side insets', ({ file, block }) => {
    const source = blockSource(read(file), block);
    expect(source).toContain('env(safe-area-inset-left');
    expect(source).toContain('env(safe-area-inset-right');
  });
});
