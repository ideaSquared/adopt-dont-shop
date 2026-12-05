import { describe, expect, it } from 'vitest';

import { breakpoints, media } from './breakpoints';
import { darkTheme, lightTheme, normalTheme } from './theme';

describe('breakpoints', () => {
  it('lists the documented widths in ascending order', () => {
    expect(Object.values(breakpoints).map(width => parseInt(width, 10))).toEqual([
      480, 640, 768, 1024, 1280, 1536,
    ]);
  });

  it('matches the theme contract values in every theme', () => {
    [lightTheme, normalTheme, darkTheme].forEach(theme => {
      expect(theme.breakpoints).toEqual(breakpoints);
    });
  });
});

describe('media', () => {
  it('builds a min-width query that starts just past the breakpoint for up()', () => {
    expect(media.up('md')).toBe('screen and (min-width: 768.02px)');
  });

  it('builds a max-width query for down()', () => {
    expect(media.down('lg')).toBe('screen and (max-width: 1024px)');
  });

  it('never lets up() and down() of the same breakpoint match at the same width', () => {
    (Object.keys(breakpoints) as (keyof typeof breakpoints)[]).forEach(name => {
      const downMax = parseFloat(media.down(name).match(/max-width: ([\d.]+)px/)?.[1] ?? 'NaN');
      const upMin = parseFloat(media.up(name).match(/min-width: ([\d.]+)px/)?.[1] ?? 'NaN');

      expect(upMin).toBeGreaterThan(downMax);
    });
  });

  it('produces a valid media condition for every breakpoint (no var() inside)', () => {
    (Object.keys(breakpoints) as (keyof typeof breakpoints)[]).forEach(name => {
      expect(media.up(name)).toMatch(/^screen and \(min-width: \d+\.02px\)$/);
      expect(media.down(name)).toMatch(/^screen and \(max-width: \d+px\)$/);
    });
  });
});
