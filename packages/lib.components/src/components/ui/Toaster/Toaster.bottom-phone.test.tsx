import { render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { Toaster } from './index';

const OFFSET_PROPERTY = '--toaster-bottom-offset';
const viewport = () => screen.getByRole('region', { name: /notifications/i });

describe('Toaster mobileBottomOffset', () => {
  it('passes the offset to the stylesheet through a custom property', () => {
    render(<Toaster mobileBottomOffset='4rem' />);
    expect(viewport().style.getPropertyValue(OFFSET_PROPERTY)).toBe('4rem');
  });

  it('accepts any CSS length, such as an app-defined variable', () => {
    render(<Toaster mobileBottomOffset='var(--tab-bar-height)' />);
    expect(viewport().style.getPropertyValue(OFFSET_PROPERTY)).toBe('var(--tab-bar-height)');
  });

  it('sets nothing when the prop is not used', () => {
    render(<Toaster />);
    expect(viewport().style.getPropertyValue(OFFSET_PROPERTY)).toBe('');
  });

  it('follows the prop when it changes and clears it when removed', () => {
    const { rerender } = render(<Toaster mobileBottomOffset='4rem' />);
    rerender(<Toaster mobileBottomOffset='6rem' />);
    expect(viewport().style.getPropertyValue(OFFSET_PROPERTY)).toBe('6rem');
    rerender(<Toaster />);
    expect(viewport().style.getPropertyValue(OFFSET_PROPERTY)).toBe('');
  });
});

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const css = readFileSync(path.resolve(__dirname, './Toaster.css.ts'), 'utf8');
const viewportBase = css.match(/const viewportBase = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

describe('Toaster bottom placement on phones', () => {
  it('moves every position to the bottom, full width, below md', () => {
    expect(viewportBase).toMatch(/media\.down\('md'\)/);
    expect(viewportBase).toMatch(/top: 'auto'/);
    expect(viewportBase).toMatch(/transform: 'none'/);
    expect(viewportBase).toMatch(/width: 'auto'/);
  });

  it('clears the safe area and the app-supplied offset', () => {
    expect(viewportBase).toMatch(/bottom: `calc\(\$\{inset\('bottom'\)\}/);
    expect(css).toMatch(/env\(safe-area-inset-\$\{side\}, 0px\)/);
    expect(viewportBase).toMatch(/var\(--toaster-bottom-offset, 0px\)/);
  });

  it('slides up into place on phones instead of down from the top', () => {
    expect(css).toMatch(/const enterUp = keyframes/);
    expect(css).toMatch(/media\.down\('md'\)[\s\S]*animation: `\$\{enterUp\}/);
  });

  it('leaves the reduced-motion rule last so it still wins', () => {
    const toastBase = css.match(/export const toast = recipe\(\{[\s\S]*?variants:/)?.[0] ?? '';
    expect(toastBase.indexOf("media.down('md')")).toBeLessThan(
      toastBase.indexOf('prefers-reduced-motion')
    );
  });
});
