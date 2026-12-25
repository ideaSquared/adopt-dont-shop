import type { Page } from '@playwright/test';

import { test, expect } from '../../fixtures';
import { createVerifiedAdopter } from '../../helpers/accounts';
import { openProfileSettings, openSettingsSection } from '../../helpers/account-settings';
import { dismissCookieBannerWhenShown } from '../../helpers/cookie-banner';
import { openSignedInSession } from '../../helpers/signed-in-session';

// Passkeys through the screens, on a throwaway adopter. Chromium's virtual
// authenticator stands in for the fingerprint reader: it makes real keys and
// signatures, so the auth service verifies them as it would a real device's.

const addVirtualAuthenticator = async (page: Page): Promise<void> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
};

test.describe('Passkeys', () => {
  test('an adopter adds a passkey, signs in with it, and removes it', async ({ browser }) => {
    test.slow();
    const account = await createVerifiedAdopter('passkey');
    const session = await openSignedInSession(browser, account);
    const { page, context } = session;
    try {
      await addVirtualAuthenticator(page);
      await dismissCookieBannerWhenShown(page);

      await openProfileSettings(page);
      let panel = await openSettingsSection(page, 'Passkeys');
      await panel.getByRole('button', { name: 'Add a passkey' }).click();
      await panel.getByLabel('Passkey name').fill('Test laptop');
      await panel.getByLabel('Current password').fill(account.password);
      await panel.getByRole('button', { name: 'Continue' }).click();
      await expect(panel.getByText('Test laptop', { exact: true })).toBeVisible();
      await expect(panel.getByText('1 passkey', { exact: true })).toBeVisible();

      // Signed out, the passkey alone gets back in: no email or password.
      await context.clearCookies();
      await page.goto('/login');
      await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
      await page.waitForURL(url => !url.pathname.startsWith('/login'), { timeout: 20_000 });

      await openProfileSettings(page);
      panel = await openSettingsSection(page, 'Passkeys');
      await expect(panel.getByText(/Last used/)).toBeVisible();
      await panel.getByRole('button', { name: 'Remove Test laptop' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
      await expect(panel.getByText('Test laptop', { exact: true })).toBeHidden();

      // The device still holds the key, but the account no longer accepts it.
      await context.clearCookies();
      await page.goto('/login');
      await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
      await expect(page.getByText("That passkey didn't work.", { exact: false })).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await session.close();
    }
  });
});
