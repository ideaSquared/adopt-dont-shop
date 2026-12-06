/// <reference types="node" />
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)?.[1] ?? '';

describe('viewport meta', () => {
  it('lets the layout shrink when the on-screen keyboard opens, so fixed bars and the chat composer stay visible', () => {
    expect(viewport).toContain('interactive-widget=resizes-content');
  });

  it('keeps the settings the app already relies on', () => {
    expect(viewport).toContain('width=device-width');
    expect(viewport).toContain('viewport-fit=cover');
  });
});
