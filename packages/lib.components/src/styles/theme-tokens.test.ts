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

  it('offsets focus outlines by 2px', () => {
    expect(lightTheme.border.focusOffset).toBe('2px');
  });

  it('provides looping animation durations longer than one-shot transitions', () => {
    expect(lightTheme.animations.duration).toMatchObject({
      loopFast: '1s',
      loop: '2s',
      loopSlow: '3s',
    });
  });
});
