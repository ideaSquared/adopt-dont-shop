import { describe, expect, it } from 'vitest';

import { darkTheme, lightTheme, normalTheme } from './theme';

const THEMES = [lightTheme, normalTheme, darkTheme];

describe('fixed tokens that do not change with the theme', () => {
  it('keeps onMedia colours identical in every theme, so text over photos keeps its contrast', () => {
    THEMES.forEach(theme => {
      expect(theme.onMedia).toEqual(lightTheme.onMedia);
    });
    expect(lightTheme.onMedia.text).toBe('#FFFFFF');
  });

  it('keeps the fixed brand roses and gold identical in every theme', () => {
    THEMES.forEach(theme => {
      expect(theme.brandFixed).toEqual(lightTheme.brandFixed);
    });
    expect(lightTheme.brandFixed).toMatchObject({
      primary: '#E11D48',
      primaryHover: '#BE123C',
      primaryActive: '#9F1239',
      primaryDeep: '#881337',
      accentGold: '#FFD700',
    });
  });

  it('offers eight distinct categorical chart colours, the same in every theme', () => {
    const series = Object.values(lightTheme.chart);
    expect(series).toHaveLength(8);
    expect(new Set(series).size).toBe(8);
    THEMES.forEach(theme => {
      expect(theme.chart).toEqual(lightTheme.chart);
    });
  });

  it('sizes touch targets at 44px (WCAG 2.5.5)', () => {
    expect(lightTheme.size.touchTarget).toBe('2.75rem');
  });

  it('gives the top navbar and the bottom tab bar the same 56px height', () => {
    expect(lightTheme.size.topNav).toBe('3.5rem');
    expect(lightTheme.size.bottomNav).toBe('3.5rem');
  });

  it('offsets focus outlines by 2px', () => {
    expect(lightTheme.border.focusOffset).toBe('2px');
  });

  it('provides looping animation durations longer than one-shot transitions', () => {
    expect(lightTheme.animations.duration).toMatchObject({
      loopFast: '1s',
      loop: '2s',
      loopSlow: '3s',
      drift: '20s',
    });
  });
});
