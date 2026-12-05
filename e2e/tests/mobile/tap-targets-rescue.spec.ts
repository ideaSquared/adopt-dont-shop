import { test, expect } from '../../fixtures';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { createAdopterApplication } from '../../helpers/seeds';
import { expectTapTargets } from '../../helpers/tap-target';

/**
 * Tap targets on the rescue app's main phone surfaces: sign-in, the menu button
 * that replaces the sidebar, the drawer's links, and the Move stage / Change
 * status buttons pinned to the bottom of the full-screen application review.
 */
test.describe('rescue tap targets on a phone @smoke', () => {
  test('login: the sign-in button is at least 44px tall', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
      hasTouch: true,
      isMobile: true,
      viewport: { width: 412, height: 915 },
    });
    try {
      const page = await context.newPage();
      await page.goto('/login');
      await expectTapTargets(page.getByRole('button', { name: /^sign in$/i }), 'Sign In');
    } finally {
      await context.close();
    }
  });

  test('dashboard: the menu button and the drawer links are at least 44px tall', async ({
    page,
  }) => {
    await page.goto('/');
    await dismissCookieBannerPatiently(page);
    const menu = page.getByRole('button', { name: 'Open navigation menu' });
    await expectTapTargets(menu, 'menu button');

    await menu.click();
    await expectTapTargets(
      page.getByRole('complementary').getByRole('navigation').getByRole('link'),
      'drawer navigation links'
    );
  });

  test('application review: the pinned Move stage and Change status buttons are at least 44px tall', async ({
    page,
    apiAs,
  }) => {
    await createAdopterApplication(await apiAs('adopter'), await apiAs('rescue'));
    await page.goto('/applications');
    await dismissCookieBannerPatiently(page);

    await page.getByRole('button', { name: 'View' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expectTapTargets(
      dialog.getByRole('button', { name: /^(move stage|change status)$/i }),
      'pinned review buttons'
    );
  });
});
