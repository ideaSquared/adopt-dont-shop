import type { Browser, Page } from '@playwright/test';

import { test, expect } from '../../fixtures';
import { loginAccountViaApi } from '../../helpers/accounts';
import { expectNoAxeViolations } from '../../helpers/axe';
import { dismissCookieBannerWhenShown } from '../../helpers/cookie-banner';
import { openAccountContext } from '../../helpers/cross-app-sessions';
import { transitionPetStatus } from '../../helpers/pet-status';
import { createAvailablePet } from '../../helpers/seeds';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';
import { serveWidgetHost } from '../../helpers/widget-host';
import { URLS } from '../../playwright.config';

/**
 * Opens the rescue's own website as a new visitor and waits for the widget's feed. A new context
 * has an empty HTTP cache, so it sees what a returning visitor sees once the feed's cached copy
 * has expired.
 */
const visit = async (browser: Browser, url: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const feed = page.waitForResponse(/\/widget-pets$/);
  await page.goto(url);
  return { page, feed: await feed, close: () => context.close() };
};

const petLinks = (page: Page) =>
  page.getByRole('list', { name: 'Pets available for adoption' }).getByRole('link');

/** #1947: the widget from the rescue app, on a plain page outside the platform. */
test.describe('website widget', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });

  test('the copied code shows only this rescue’s available pets, once switched on', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'Widget');
    const rescueApi = await loginAccountViaApi(rescue.owner);
    const staff = await openAccountContext(browser, rescue.owner, URLS.rescue);
    await staff.grantPermissions(['clipboard-read', 'clipboard-write']);
    try {
      const shown = await createAvailablePet(rescueApi, 'WidgetShown');
      const reserved = await createAvailablePet(rescueApi, 'WidgetReserved');
      await transitionPetStatus(rescueApi, reserved.petId, 'pending');

      const settings = await staff.newPage();
      await dismissCookieBannerWhenShown(settings);
      await settings.goto('/settings#widget');
      await expect(settings.getByRole('tab', { name: 'Website Widget' })).toBeInViewport({
        ratio: 1,
      });
      await settings.getByRole('button', { name: 'Copy code' }).click();
      await expect(settings.getByText('Code copied.')).toBeVisible();
      const snippet = await settings.evaluate(() => navigator.clipboard.readText());
      const host = await serveWidgetHost(snippet);

      try {
        await test.step('nothing shows while the widget is off', async () => {
          const visitor = await visit(browser, host.url);
          expect(visitor.feed.status()).toBe(404);
          await expect(visitor.page.locator('ads-pets')).toBeHidden();
          await visitor.close();
        });

        await settings.getByText('Show our pets on our own website').click();
        await expect(
          settings.getByRole('checkbox', { name: 'Show our pets on our own website' })
        ).toBeChecked();

        await test.step('switched on, only the available pet shows', async () => {
          const visitor = await visit(browser, host.url);
          await expect(petLinks(visitor.page)).toHaveCount(1);
          await expect(petLinks(visitor.page)).toContainText(shown.name);
          await expectNoAxeViolations(visitor.page, 'widget host page');
          await visitor.close();
        });

        await test.step('the keyboard reaches the pet and opens its page', async () => {
          const visitor = await visit(browser, host.url);
          const { page } = visitor;
          await expect(petLinks(page)).toHaveCount(1);
          await page.getByRole('link', { name: 'About us' }).focus();
          await page.keyboard.press('Tab');
          await expect(petLinks(page)).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(page.getByRole('link', { name: 'Contact us' })).toBeFocused();
          await page.keyboard.press('Shift+Tab');

          const opened = page.waitForEvent('popup');
          await page.keyboard.press('Enter');
          const petPage = await opened;
          await expect(petPage).toHaveURL(`${URLS.client}/pets/${shown.petId}`);
          await expect(petPage.getByRole('heading', { name: shown.name, level: 1 })).toBeVisible();
          await visitor.close();
        });

        await test.step('a status change shows once the cached feed has expired', async () => {
          await transitionPetStatus(rescueApi, shown.petId, 'pending');
          const visitor = await visit(browser, host.url);
          expect(visitor.feed.headers()['cache-control']).toBe('public, max-age=60, s-maxage=300');
          await expect(visitor.page.getByText(/no pets are available/i)).toBeVisible();
          await expect(petLinks(visitor.page)).toHaveCount(0);
          await visitor.close();
        });
      } finally {
        await host.close();
      }
    } finally {
      await rescueApi.dispose();
      await staff.close();
    }
  });
});
