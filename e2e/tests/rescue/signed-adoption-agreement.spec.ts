import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { devices, type Page } from '@playwright/test';

import { test, expect } from '../../fixtures';
import { createVerifiedAdopter, loginAccountViaApi } from '../../helpers/accounts';
import { dismissCookieBannerWhenShown } from '../../helpers/cookie-banner';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { openAccountContext } from '../../helpers/cross-app-sessions';
import {
  createAdopterApplication,
  expectOk,
  patchWithCsrf,
  postWithCsrf,
  putWithCsrf,
} from '../../helpers/seeds';
import { openSignedInSession } from '../../helpers/signed-in-session';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';
import { URLS } from '../../playwright.config';

const ADOPTER_DEVICES = [
  { name: 'desktop', device: devices['Desktop Chrome'] },
  { name: 'phone', device: devices['Pixel 7'] },
];

const savedFile = async (page: Page): Promise<Buffer> => {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: /download signed agreement/i }).click();
  return readFile(await (await downloading).path());
};

/**
 * #1958: the whole adoption agreement journey. A rescue asks adopters to sign, approves an
 * application, sees that it is waiting for a signature, and downloads the copy the adopter signed.
 * The adopter signs on a desktop and on a phone. Runs on a rescue of its own, so the shared seeded
 * rescue never starts asking adopters to sign.
 */
test.describe('the signed adoption agreement', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });

  for (const { name, device } of ADOPTER_DEVICES) {
    test(`the rescue downloads the copy an adopter signed on a ${name}`, async ({
      browser,
      apiAs,
    }) => {
      const rescue = await createRescueWithOwner(await apiAs('admin'), 'SignedAgreement');
      const rescueApi = await loginAccountViaApi(rescue.owner);
      const adopter = await openSignedInSession(
        browser,
        await createVerifiedAdopter('signed'),
        device
      );
      const rescueContext = await openAccountContext(browser, rescue.owner, URLS.rescue);

      try {
        const agreementUrl = `/api/v1/rescues/${rescue.rescueId}/adoption-agreement`;
        await expectOk(
          await postWithCsrf(rescueApi.context, `${agreementUrl}/template/versions`, {
            title: 'Adoption agreement',
            body: 'I, {{adopter_name}}, will care for {{pet_name}}.',
          }),
          'save the agreement'
        );
        await expectOk(
          await putWithCsrf(rescueApi.context, `${agreementUrl}/settings`, { enabled: true }),
          'turn agreements on'
        );
        const { applicationId } = await createAdopterApplication(adopter.api, rescueApi);
        const applicationUrl = `/api/v1/applications/${applicationId}`;
        await expectOk(
          await postWithCsrf(rescueApi.context, `${applicationUrl}/review`, {}),
          'start the review'
        );
        await expectOk(
          await patchWithCsrf(rescueApi.context, `${applicationUrl}/status`, {
            status: 'approved',
          }),
          'approve the application'
        );

        const rescuePage = await rescueContext.newPage();
        await dismissCookieBannerWhenShown(rescuePage);
        await rescuePage.goto(`/applications/${applicationId}`);
        const panel = rescuePage.getByRole('region', { name: 'Adoption agreement' });
        await expect(panel.getByText('Awaiting the adopter’s signature.')).toBeVisible({
          timeout: 20_000,
        });

        const { page } = adopter;
        await dismissCookieBannerPatiently(page);
        await page.goto(`/applications/${applicationId}`);
        await page.getByText('I have read and agree to this adoption agreement').click();
        await page.getByRole('textbox', { name: /type your full name/i }).fill('Jamie Rivers');
        await page.getByRole('button', { name: 'Sign agreement' }).click();
        await expect(
          page.getByRole('heading', { name: 'Your adoption agreement is signed' })
        ).toBeVisible();

        await rescuePage.reload();
        await expect(panel.getByText(/^Signed on .+ \(version 1\)\.$/)).toBeVisible({
          timeout: 20_000,
        });

        // Both sides hold the file whose hash was recorded when it was signed.
        const recorded = (await (
          await rescueApi.context.get(`${applicationUrl}/agreement`)
        ).json()) as { data: { pdfSha256: string } };
        const files = [await savedFile(rescuePage), await savedFile(page)];
        expect(files.map(file => createHash('sha256').update(file).digest('hex'))).toEqual([
          recorded.data.pdfSha256,
          recorded.data.pdfSha256,
        ]);

        // Staff of another rescue can neither see its status nor download it.
        const otherRescue = await apiAs('rescue');
        for (const path of ['status', 'download']) {
          const refused = await otherRescue.context.get(`${applicationUrl}/agreement/${path}`);
          expect(refused.status(), path).toBe(404);
        }
      } finally {
        await rescueContext.close();
        await adopter.close();
        await rescueApi.dispose();
      }
    });
  }
});
