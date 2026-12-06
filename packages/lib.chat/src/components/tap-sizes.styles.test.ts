import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the touch sizes are checked against the style
// source.
const read = (file: string): string => readFileSync(path.resolve(__dirname, file), 'utf8');
const block = (source: string, name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

const grows = (css: string): boolean =>
  /\(pointer: coarse\)[\s\S]*width: vars\.size\.touchTarget[\s\S]*height: vars\.size\.touchTarget/.test(
    css
  ) || /minWidth: vars\.size\.touchTarget[\s\S]*height: vars\.size\.touchTarget/.test(css);

describe('chat controls are 44px tap targets on touch', () => {
  it.each([
    ['./ReactionPicker.css.ts', 'emojiButton'],
    ['./MessageBubbleComponent.css.ts', 'downloadButtonOwn'],
    ['./MessageBubbleComponent.css.ts', 'downloadButtonOther'],
    ['./PDFPreview.css.ts', 'pdfButtonDefault'],
    ['./PDFPreview.css.ts', 'pdfButtonPrimary'],
  ])('%s %s grows on coarse pointers', (file, name) => {
    expect(grows(block(read(file), name))).toBe(true);
  });

  it('the phone-only back button is 44px', () => {
    const back = block(read('./ChatWindow.css.ts'), 'backButton');
    expect(back).toMatch(/minWidth: vars\.size\.touchTarget/);
    expect(back).toMatch(/height: vars\.size\.touchTarget/);
    expect(back).not.toMatch(/'40px'/);
  });
});
