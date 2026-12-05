import { test } from '../../fixtures';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { skipSwipeIntro } from '../../helpers/swipe-intro';
import { expectTapTargets } from '../../helpers/tap-target';

/**
 * Tap targets on the client app's main phone surfaces: the bottom tab bar, the
 * home call to action and the sign-in button. Signed out, so the tab bar is the
 * public one (Discover, Search). Main actions only; no blanket element scan.
 */
test.describe('client tap targets on a phone @smoke', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test.beforeEach(async ({ page }) => {
    await skipSwipeIntro(page);
    await dismissCookieBannerPatiently(page);
  });

  test('home: the bottom tab bar and "View All Pets" are at least 44px tall', async ({ page }) => {
    await page.goto('/');
    await expectTapTargets(
      page.getByRole('navigation', { name: 'Primary' }).getByRole('link'),
      'bottom tab bar'
    );
    await expectTapTargets(page.getByRole('button', { name: /view all pets/i }), 'View All Pets');
  });

  test('search: the bottom tab bar is at least 44px tall', async ({ page }) => {
    await page.goto('/search');
    await expectTapTargets(
      page.getByRole('navigation', { name: 'Primary' }).getByRole('link'),
      'bottom tab bar'
    );
  });

  test('login: the sign-in button is at least 44px tall', async ({ page }) => {
    await page.goto('/login');
    await expectTapTargets(page.getByRole('button', { name: /^sign in$/i }), 'Sign In');
  });
});
