import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the rules are checked against the style source.
// A hover lift (transform on :hover) that is not behind `(hover: hover)` sticks after a tap on a
// touch screen, so every one must be gated.
const packages = path.resolve(__dirname, '../../..');
const FILES = [
  'lib.components/src/components/ui/NotFoundPage/NotFoundPage.css.ts',
  'lib.chat/src/components/MessageBubbleComponent.css.ts',
  'lib.chat/src/components/ReactionDisplay.css.ts',
  'lib.chat/src/components/ReactionPicker.css.ts',
];

const HOVER_KEY = /['"]?&?:hover['"]?:\s*\{/;
const LIFT = /transform:\s*'(scale\(1\.\d+\)|translate)/;

// Lines (1-based) of hover rules that contain a lift but have no `(hover: hover)` just above.
const ungatedHoverLifts = (source: string): number[] => {
  const lines = source.split('\n');
  return lines.flatMap((line, i) => {
    if (!HOVER_KEY.test(line)) return [];
    const block =
      lines
        .slice(i, i + 6)
        .join('\n')
        .split('},')[0] ?? '';
    if (!LIFT.test(block)) return [];
    const gated = lines.slice(Math.max(0, i - 4), i).some(l => l.includes('(hover: hover)'));
    return gated ? [] : [i + 1];
  });
};

describe('hover lifts only apply where a pointer can hover', () => {
  it.each(FILES)('%s has no ungated hover lift', file => {
    const source = readFileSync(path.join(packages, file), 'utf8');
    expect(ungatedHoverLifts(source)).toEqual([]);
  });
});
