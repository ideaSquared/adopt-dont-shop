import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the safe-area rules are checked against the
// style source.
const source = readFileSync(path.resolve(__dirname, './ImageLightbox.css.ts'), 'utf8');
const block = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('ImageLightbox keeps its pinned controls out of the notch and home indicator', () => {
  it('insets the close/zoom controls from the top and right edges', () => {
    const controls = block('lightboxControls');
    expect(controls).toContain('env(safe-area-inset-top');
    expect(controls).toContain('env(safe-area-inset-right');
  });

  it('insets the previous and next buttons from the left and right edges', () => {
    expect(block('navigationButtonPrev')).toContain('env(safe-area-inset-left');
    expect(block('navigationButtonNext')).toContain('env(safe-area-inset-right');
  });
});
