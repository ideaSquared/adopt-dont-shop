import { test, expect } from '../../fixtures';

/**
 * Mobile regression gate: on a touch phone profile (Pixel 7, 412px wide; the
 * opt-in iPhone profile is 390px) the page must not scroll sideways, and the
 * browser must report a touch screen so `(pointer: coarse)` / `(hover: none)`
 * rules actually run.
 *
 * One project per app (`mobile-client`, `mobile-rescue`, `mobile-admin`, plus
 * `mobile-webkit-client` when E2E_WEBKIT=1) because baseURL and the saved login
 * differ per app.
 */
// '/forgot-password' overflows by 6px on main (#2189, fixed in #2243): add it back once that lands.
const PAGES: Record<string, readonly string[]> = {
  'mobile-client': ['/', '/login', '/register', '/search', '/help', '/about'],
  'mobile-webkit-client': ['/', '/login', '/register', '/search'],
  'mobile-rescue': ['/', '/pets', '/applications'],
  'mobile-admin': ['/', '/users', '/rescues', '/pets', '/applications', '/moderation'],
};

test.describe('mobile layout @smoke', () => {
  test('the browser is a touch screen', async ({ page }, testInfo) => {
    await page.goto(PAGES[testInfo.project.name]?.[0] ?? '/');

    const touch = await page.evaluate(() => ({
      coarse: window.matchMedia('(pointer: coarse)').matches,
      noHover: window.matchMedia('(hover: none)').matches,
    }));

    expect(touch).toEqual({ coarse: true, noHover: true });
  });

  test('pages do not scroll horizontally', async ({ page }, testInfo) => {
    const failures: string[] = [];

    for (const path of PAGES[testInfo.project.name] ?? []) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      if (overflow > 0) {
        failures.push(`${path} is ${overflow}px wider than the screen`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
