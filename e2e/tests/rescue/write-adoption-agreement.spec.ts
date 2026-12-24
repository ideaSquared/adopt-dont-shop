import { test, expect } from '../../fixtures';
import { dismissCookieBannerWhenShown } from '../../helpers/cookie-banner';
import { openAccountContext } from '../../helpers/cross-app-sessions';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';
import { URLS } from '../../playwright.config';

/**
 * #1955: a rescue writes its adoption agreement in Settings and turns signing on. The text has
 * Welsh letters, which the editor used to refuse. Runs on a rescue of its own, so the shared
 * seeded rescue never starts asking adopters to sign.
 */
test.describe('writing the adoption agreement', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });

  test('Welsh text and the signing setting are saved and survive a reload', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'WelshAgreement');
    const context = await openAccountContext(browser, rescue.owner, URLS.rescue);
    try {
      const page = await context.newPage();
      await dismissCookieBannerWhenShown(page);
      const title = page.getByRole('textbox', { name: 'Title' });
      const body = page.getByRole('textbox', { name: 'Agreement' });
      const askToSign = page.getByRole('checkbox', { name: /ask adopters to sign/i });
      const welsh = 'Croeso i’r cŵn. Byddaf yn gofalu am {{pet_name}} yn fy nhŷ.';

      await page.goto('/settings#agreement');
      await title.fill('Cytundeb mabwysiadu');
      await body.fill(welsh);
      await page.getByRole('button', { name: 'Save as new version' }).click();
      await expect(page.getByText('Version 1 (current)')).toBeVisible();
      await page.getByText('Ask adopters to sign an adoption agreement').click();
      await expect(askToSign).toBeChecked();

      await page.reload();
      await expect(title).toHaveValue('Cytundeb mabwysiadu');
      await expect(body).toHaveValue(welsh);
      await expect(askToSign).toBeChecked();
    } finally {
      await context.close();
    }
  });
});
