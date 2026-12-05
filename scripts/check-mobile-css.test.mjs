import { describe, expect, it } from 'vitest';

import { countInSource, findViolations, ratchetCeilings } from './check-mobile-css.mjs';

describe('viewportHeight', () => {
  it('counts 100vh but not 100dvh or 100svh', () => {
    const source = ["height: '100vh',", "minHeight: '100dvh',", "height: '100svh',"].join('\n');

    expect(countInSource(source).viewportHeight).toBe(1);
  });

  it('ignores 100vh in comments', () => {
    expect(countInSource("// was 100vh\n/* 100vh */\nheight: '100dvh',").viewportHeight).toBe(0);
  });
});

describe('hardWidthQuery', () => {
  it('counts literal width queries', () => {
    const source = ["'(max-width: 768px)': {", "'screen and (min-width: 640px)': {"].join('\n');

    expect(countInSource(source).hardWidthQuery).toBe(2);
  });

  it('does not count queries built with the media helper', () => {
    expect(countInSource("[media.down('md')]: { gap: 0 },").hardWidthQuery).toBe(0);
  });
});

describe('ratchet', () => {
  it('flags only categories above their ceiling', () => {
    const violations = findViolations(
      { viewportHeight: 3, hardWidthQuery: 10 },
      { viewportHeight: 4, hardWidthQuery: 10 }
    );

    expect(violations).toEqual([{ category: 'viewportHeight', count: 4, ceiling: 3, delta: 1 }]);
  });

  it('lowers a ceiling to the measured count and never raises it', () => {
    expect(
      ratchetCeilings(
        { viewportHeight: 3, hardWidthQuery: 10 },
        { viewportHeight: 5, hardWidthQuery: 7 }
      )
    ).toEqual({ viewportHeight: 3, hardWidthQuery: 7 });
  });
});
