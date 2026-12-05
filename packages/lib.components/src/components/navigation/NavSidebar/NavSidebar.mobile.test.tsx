import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import path from 'path';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { NavSidebar } from './NavSidebar';

const groups = [{ id: 'main', items: [{ to: '/', label: 'Dashboard', end: true }] }];

const setViewport = (isNarrow: boolean): void => {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: isNarrow,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList; // test double: only `matches` is read
};

const renderDrawer = (mobileOpen: boolean) =>
  render(
    <MemoryRouter>
      <NavSidebar groups={groups} mobileOpen={mobileOpen} onMobileClose={() => undefined} />
    </MemoryRouter>
  );

afterEach(() => {
  document.body.style.overflow = '';
});

describe('NavSidebar drawer scroll lock', () => {
  it('locks page scroll while the drawer is open on a narrow screen, and releases it on close', () => {
    setViewport(true);
    const { rerender } = renderDrawer(true);
    expect(document.body.style.overflow).toBe('hidden');

    rerender(
      <MemoryRouter>
        <NavSidebar groups={groups} mobileOpen={false} onMobileClose={() => undefined} />
      </MemoryRouter>
    );
    expect(document.body.style.overflow).toBe('');
  });

  it('leaves page scroll alone on a wide screen, where the sidebar is not a drawer', () => {
    setViewport(false);
    renderDrawer(true);
    expect(document.body.style.overflow).toBe('');
  });

  it('leaves page scroll alone while the drawer is closed', () => {
    setViewport(true);
    renderDrawer(false);
    expect(document.body.style.overflow).toBe('');
  });
});

// Vanilla-extract styles are stubbed in jsdom, so the drawer sizing rules are
// checked against the style source.
describe('NavSidebar drawer sizing', () => {
  const css = readFileSync(path.resolve(__dirname, './NavSidebar.css.ts'), 'utf8');

  it('sizes the drawer from the visible viewport with safe-area padding', () => {
    expect(css).toMatch(/height: \['100vh', '100dvh'\]/);
    expect(css).toMatch(/env\(safe-area-inset-bottom\)/);
  });

  it('makes the close button and links 44px targets', () => {
    expect(css).toMatch(/mobileCloseButton[\s\S]*?width: vars\.size\.touchTarget/);
    expect(css).toMatch(/\[MOBILE\]: \{ minHeight: vars\.size\.touchTarget \}/);
  });

  it('widens the drawer and tightens the header so the brand is not clipped beside the close button', () => {
    expect(css).toMatch(/min\(20rem, 90vw\)/);
    expect(css).toMatch(
      /export const header = style\(\{[\s\S]*?\[MOBILE\]: \{\s*paddingLeft: vars\.spacing\['3'\]/
    );
  });
});
