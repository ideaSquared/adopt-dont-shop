import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const read = (file: string): string => readFileSync(path.resolve(__dirname, file), 'utf8');
const source = read('./Modal.css.ts');
const block = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('Modal phone layout', () => {
  it('sizes dialogs from the visible viewport, not the iOS Safari layout viewport', () => {
    expect(source).not.toMatch(/maxHeight: '90vh'/);
    expect(source.match(/maxHeight: \['90vh', '90dvh'\]/g)).toHaveLength(4);
  });

  it('turns the full size into a full-screen sheet below sm', () => {
    expect(source).toMatch(
      /full: \{[\s\S]*media\.down\('sm'\)[\s\S]*width: '100%'[\s\S]*100dvh[\s\S]*borderRadius: 0/
    );
  });

  it('makes the close button a 44px target on narrow screens', () => {
    const close = block('closeButton');
    expect(close).toMatch(/media\.down\('md'\)/);
    expect(close).toMatch(/width: vars\.size\.touchTarget/);
    expect(close).toMatch(/height: vars\.size\.touchTarget/);
  });

  it('keeps the title clear of the close button', () => {
    const header = block('modalHeaderClosable');
    expect(header).toMatch(/paddingRight:[^\n]*vars\.size\.touchTarget/);
  });

  it('lets footer buttons wrap instead of overflowing', () => {
    expect(block('modalFooter')).toMatch(/flexWrap: 'wrap'/);
    expect(read('./ConfirmDialog.css.ts')).toMatch(/flexWrap: 'wrap'/);
  });
});
