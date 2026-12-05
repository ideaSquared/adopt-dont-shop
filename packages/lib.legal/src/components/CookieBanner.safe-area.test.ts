/// <reference types="node" />
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// The cookie banner is fixed to the bottom edge of an app that is drawn edge to edge, so it has to
// keep its text clear of the notch, the rounded corners and the home indicator on every side it
// touches, at phone width and from `sm` up. Vanilla-extract is stubbed under vitest, so assert the
// style source.
const css = readFileSync(path.resolve(__dirname, './CookieBanner.css.ts'), 'utf8');
const banner = css.match(/export const banner = style\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';
const smRules = banner.match(/media\.up\('sm'\)\]: \{[\s\S]*?\n {4}\},/)?.[0] ?? '';

describe('CookieBanner safe-area insets', () => {
  it.each(['left', 'right', 'bottom'])('pads the %s edge at phone width', side => {
    expect(banner).toMatch(
      new RegExp(
        `padding${side[0].toUpperCase()}${side.slice(1)}: 'max\\([^']*env\\(safe-area-inset-${side}\\)\\)'`
      )
    );
  });

  it.each(['left', 'right', 'bottom'])('keeps the %s inset from `sm` up', side => {
    expect(smRules).toMatch(
      new RegExp(
        `padding${side[0].toUpperCase()}${side.slice(1)}: 'max\\([^']*env\\(safe-area-inset-${side}\\)\\)'`
      )
    );
  });

  it('does not reset the longhand paddings with a shorthand from `sm` up', () => {
    expect(smRules).not.toMatch(/\bpadding: /);
  });
});
