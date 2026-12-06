import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the touch behaviour is checked against the
// style source. A hover effect that moves or fades something sticks after a tap on a touch screen,
// so it only applies where the device can really hover.
const read = (rel: string): string => readFileSync(path.resolve(__dirname, rel), 'utf8');

const HOVER_EFFECTS = [
  {
    name: 'the pet card lift',
    file: './components/pets/PetCard.css.ts',
    effect: "transform: 'translateY(-2px)'",
  },
  {
    name: 'the funnel row nudge',
    file: './components/analytics/ConversionFunnelChart.css.ts',
    effect: "transform: 'translateX(4px)'",
  },
  {
    name: 'the donut segment fade',
    file: './components/analytics/StageDistributionChart.css.ts',
    effect: 'opacity: 0.8',
  },
];

describe('hover effects that move or fade things', () => {
  it.each(HOVER_EFFECTS)('apply $name only on devices that can hover', ({ file, effect }) => {
    const source = read(file);
    const at = source.indexOf(effect);
    expect(at).toBeGreaterThan(-1);

    const before = source.slice(0, at);
    // The nearest hover opener before the effect must be the gated one, inside (hover: hover).
    const gated = before.lastIndexOf("'(hover: hover)'");
    const bare = before.lastIndexOf("':hover'");
    expect(gated).toBeGreaterThan(-1);
    expect(gated).toBeGreaterThan(bare);
  });
});
