import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract styles are stubbed in jsdom, so the sizing rule is checked against the style
// source.
const source = readFileSync(path.resolve(__dirname, './DevPanel.css.ts'), 'utf8');
const devPanel = source.match(/export const devPanel = recipe\(\{[\s\S]*?\n\}\);/)?.[0] ?? '';

describe('DevPanel on a narrow screen', () => {
  it('never grows wider than the screen', () => {
    expect(devPanel).toMatch(/width: '420px'/);
    expect(devPanel).toMatch(/maxWidth: '100%'/);
  });
});
