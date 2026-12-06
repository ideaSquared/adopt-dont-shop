import { readFileSync } from 'fs';
import path from 'path';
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
  it('builds a min-width query for up()', () => {
    expect(media.up('md')).toBe('screen and (min-width: 768px)');
  });

  it('builds a max-width query for down()', () => {
    expect(media.down('lg')).toBe('screen and (max-width: 1024px)');
  });

  it('describes a landscape phone as short and wide: height-limited, in landscape', () => {
    expect(media.landscapePhone).toBe(
      'screen and (max-height: 500px) and (orientation: landscape)'
    );
  });

  it('describes the phone layout as a narrow screen OR a landscape phone', () => {
    expect(media.phone).toBe(`${media.down('md')}, ${media.landscapePhone}`);
  });

  it('produces a valid media condition for every breakpoint (no var() inside)', () => {
    (Object.keys(breakpoints) as (keyof typeof breakpoints)[]).forEach(name => {
      expect(media.up(name)).toMatch(/^screen and \(min-width: \d+px\)$/);
      expect(media.down(name)).toMatch(/^screen and \(max-width: \d+px\)$/);
    });
  });
});

describe('breakpoint usage', () => {
  const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

  it('does not expose breakpoints as theme variables, which are invalid inside a media query', () => {
    expect(read('./theme.css.ts')).not.toMatch(/breakpoints/);
  });

  it.each([
    '../components/ui/ErrorBoundary/ErrorBoundary.css.ts',
    '../components/ui/InstallPwaBanner/InstallPwaBanner.css.ts',
    '../components/ui/Stepper/Stepper.css.ts',
    '../components/ui/EmptyState/EmptyState.css.ts',
    '../components/ui/SanctionBanner/SanctionBanner.css.ts',
    '../components/form/FormField/FormField.css.ts',
    '../components/charts/DataTable.css.ts',
  ])('%s uses the media helper instead of hard-coded pixel queries', file => {
    const source = read(file);
    expect(source).toMatch(/media\.(up|down)\(/);
    expect(source).not.toMatch(/\((?:min|max)-width: \d+px\)/);
  });
});
