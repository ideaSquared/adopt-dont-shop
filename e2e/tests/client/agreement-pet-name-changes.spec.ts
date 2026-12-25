import { readFile } from 'node:fs/promises';

import type { Page } from '@playwright/test';

import { test, expect } from '../../fixtures';
import type { ApiClient } from '../../fixtures/api';
import { createVerifiedAdopter, loginAccountViaApi } from '../../helpers/accounts';
import { createApplicationAwaitingSignature } from '../../helpers/approved-agreement';
import { dismissCookieBannerWhenShown } from '../../helpers/cookie-banner';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { openAccountContext } from '../../helpers/cross-app-sessions';
import { uniquePetName } from '../../helpers/factories';
import { embeddedFontText } from '../../helpers/pdf-text';
import { expectOk, patchWithCsrf } from '../../helpers/seeds';
import { openSignedInSession } from '../../helpers/signed-in-session';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';
import { URLS } from '../../playwright.config';

const AGREEMENT = {
  title: 'Adopting {{pet_name}}',
  body: 'I, {{adopter_name}}, will care for {{pet_name}}.',
};

// "Ł" makes the PDF embed its own font, which embeddedFontText needs to read it back.
const ADOPTER_NAME = 'Łukasz Wiśniewski';

const renamePet = async (rescueApi: ApiClient, petId: string, name: string): Promise<void> =>
  expectOk(
    await patchWithCsrf(rescueApi.context, `/api/v1/pets/${petId}`, { name }),
    'rename the pet'
  );

const consentBox = (page: Page) =>
  page.getByRole('checkbox', { name: /I have read and agree to this adoption agreement/ });

const fillAndSign = async (page: Page): Promise<void> => {
  await page.getByText('I have read and agree to this adoption agreement').click();
  await page.getByRole('textbox', { name: /type your full name/i }).fill(ADOPTER_NAME);
  await page.getByRole('button', { name: 'Sign agreement' }).click();
};

const signedHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Your adoption agreement is signed' });

/**
 * ENG-1525: the pet's name is part of what the adopter signs, and the rescue can change it at any
 * time. Covers the apps, gateway and services together, on a rescue of its own.
 */
test.describe('the pet’s name in the adoption agreement', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: { cookies: [], origins: [] } });

  test('a rename while the agreement is open must be read and agreed to before signing', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'AgreementRename');
    const rescueApi = await loginAccountViaApi(rescue.owner);
    const session = await openSignedInSession(browser, await createVerifiedAdopter('rename'));
    const { page } = session;

    try {
      const { applicationId, petId } = await createApplicationAwaitingSignature(
        session.api,
        rescueApi,
        rescue.rescueId,
        AGREEMENT
      );
      await dismissCookieBannerPatiently(page);
      await page.goto(`/applications/${applicationId}`);
      await expect(page.getByRole('heading', { name: /^Adopting / })).toBeVisible({
        timeout: 20_000,
      });

      const newName = uniquePetName('Renamed');
      await renamePet(rescueApi, petId, newName);
      await fillAndSign(page);

      await expect(page.getByText(/the rescue has changed this agreement/i)).toBeVisible();
      await expect(page.getByRole('heading', { name: `Adopting ${newName}` })).toBeVisible();
      await expect(consentBox(page)).not.toBeChecked();
      const unsigned = await session.api.context.get(
        `/api/v1/applications/${applicationId}/agreement`
      );
      expect(unsigned.status()).toBe(404);

      await fillAndSign(page);
      await expect(signedHeading(page)).toBeVisible();
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: /download signed agreement/i }).click();
      const text = embeddedFontText(await readFile(await (await downloading).path()));
      expect(text).toContain(`Pet: ${newName}`);
    } finally {
      await session.close();
      await rescueApi.dispose();
    }
  });

  test('an emoji in the name is shown to the rescue, and signing works once it is removed', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'AgreementEmoji');
    const rescueApi = await loginAccountViaApi(rescue.owner);
    const session = await openSignedInSession(browser, await createVerifiedAdopter('emoji'));
    const rescueContext = await openAccountContext(browser, rescue.owner, URLS.rescue);
    const { page } = session;

    try {
      const { applicationId, petId } = await createApplicationAwaitingSignature(
        session.api,
        rescueApi,
        rescue.rescueId,
        AGREEMENT
      );
      const plainName = uniquePetName('Emoji');
      await renamePet(rescueApi, petId, `${plainName} 🐶`);

      const rescuePage = await rescueContext.newPage();
      await dismissCookieBannerWhenShown(rescuePage);
      await rescuePage.goto(`/applications/${applicationId}`);
      const panel = rescuePage.getByRole('region', { name: 'Adoption agreement' });
      const warning = panel.getByText(/the adopter cannot sign yet.*the pet’s name/i);
      await expect(warning).toBeVisible({ timeout: 20_000 });

      await dismissCookieBannerPatiently(page);
      await page.goto(`/applications/${applicationId}`);
      await fillAndSign(page);
      await expect(page.getByText(/cannot be signed at the moment/i)).toBeVisible();

      await renamePet(rescueApi, petId, plainName);
      await rescuePage.reload();
      await expect(panel.getByText('Awaiting the adopter’s signature.')).toBeVisible({
        timeout: 20_000,
      });
      await expect(warning).toBeHidden();

      await page.reload();
      await fillAndSign(page);
      await expect(signedHeading(page)).toBeVisible();
    } finally {
      await rescueContext.close();
      await session.close();
      await rescueApi.dispose();
    }
  });
});
