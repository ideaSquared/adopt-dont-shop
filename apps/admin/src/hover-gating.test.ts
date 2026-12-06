import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// On a touch screen a plain `:hover` rule sticks after a tap, so a card or button
// stays highlighted until the next tap elsewhere. Every hover style in the admin
// app must therefore sit inside `@media (hover: hover)`. jsdom has no layout or
// hover, so this reads the vanilla-extract source.
const styleFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return styleFiles(full);
    }
    return entry.name.endsWith('.css.ts') ? [full] : [];
  });

const WINDOW = 4; // lines either side in which the media query must appear

const ungatedHoverLines = (file: string): string[] => {
  const lines = readFileSync(file, 'utf8').split('\n');
  return lines.flatMap((line, index) => {
    if (!line.includes(':hover') || line.trim().startsWith('//')) {
      return [];
    }
    const nearby = lines.slice(Math.max(0, index - WINDOW), index + WINDOW + 1).join('\n');
    return nearby.includes('(hover: hover)')
      ? []
      : [`${path.relative(__dirname, file)}:${index + 1}: ${line.trim()}`];
  });
};

describe('admin hover styles', () => {
  it('are all inside @media (hover: hover) so they do not stick after a tap', () => {
    const ungated = styleFiles(__dirname).flatMap(ungatedHoverLines);

    expect(ungated).toEqual([]);
  });
});
