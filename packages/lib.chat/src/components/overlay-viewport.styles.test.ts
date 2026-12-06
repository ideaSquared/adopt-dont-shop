import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the sizing rules are checked against the
// style source.
const read = (file: string): string => readFileSync(path.resolve(__dirname, file), 'utf8');

describe('chat overlays size from the visible viewport on phones', () => {
  it('caps the lightbox image and container with dvh, keeping vh as the fallback', () => {
    const source = read('./ImageLightbox.css.ts');
    expect(source).toContain("maxHeight: ['90vh', '90dvh']");
    expect(source).toContain("maxHeight: ['85vh', '85dvh']");
    expect(source).not.toMatch(/maxHeight: '\d+vh'/);
  });

  it('sizes the PDF preview with dvh, keeping vh as the fallback', () => {
    const source = read('./PDFPreview.css.ts');
    expect(source).toContain("height: ['90vh', '90dvh']");
    expect(source).not.toMatch(/height: '90vh'/);
  });
});
