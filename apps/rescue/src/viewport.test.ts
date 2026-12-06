import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The chat composer and the pinned Save / action bars sit at the bottom of the screen. By default
 * Chrome on Android draws the on-screen keyboard over the page without resizing it, which covers
 * them. `interactive-widget=resizes-content` makes the page shrink to the space above the keyboard
 * instead. (iOS Safari ignores it.)
 */
describe('app.rescue viewport meta', () => {
  const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
  const viewport =
    html.match(/<meta\s+name=["']viewport["']\s+content=["']([^"']*)["']/)?.[1] ?? '';

  it('resizes the page above the on-screen keyboard', () => {
    expect(viewport).toContain('interactive-widget=resizes-content');
  });

  it('still draws edge to edge, with the usual width and scale', () => {
    expect(viewport).toContain('width=device-width');
    expect(viewport).toContain('initial-scale=1.0');
    expect(viewport).toContain('viewport-fit=cover');
  });
});
