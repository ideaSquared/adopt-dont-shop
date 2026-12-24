import { readFile } from 'node:fs/promises';

import { test, expect } from '../../fixtures';
import { createVerifiedAdopter, loginAccountViaApi } from '../../helpers/accounts';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { embeddedFontText } from '../../helpers/pdf-text';
import {
  createAdopterApplication,
  expectOk,
  patchWithCsrf,
  postWithCsrf,
  putWithCsrf,
} from '../../helpers/seeds';
import { openSignedInSession } from '../../helpers/signed-in-session';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';

/**
 * #1956: an approved adopter reads the rescue's agreement, signs it and downloads the signed PDF.
 *
 * The name and the agreement use letters a PDF's built-in font lacks ("Ł", "ŵ"), so this covers the
 * embedded font through the real services. It runs on a rescue of its own: turning agreements on
 * for the shared seeded rescue would change what other specs see.
 */
test.describe('signing the adoption agreement', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an adopter called Łukasz signs and downloads a PDF with that name', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'Agreement');
    const rescueApi = await loginAccountViaApi(rescue.owner);
    const session = await openSignedInSession(browser, await createVerifiedAdopter('agreement'));
    const { page } = session;

    try {
      const agreementUrl = `/api/v1/rescues/${rescue.rescueId}/adoption-agreement`;
      await expectOk(
        await postWithCsrf(rescueApi.context, `${agreementUrl}/template/versions`, {
          title: 'Cytundeb mabwysiadu',
          body: '# Croeso i’r cŵn\n\nI, {{adopter_name}}, will care for {{pet_name}}.',
        }),
        'save the agreement'
      );
      await expectOk(
        await putWithCsrf(rescueApi.context, `${agreementUrl}/settings`, { enabled: true }),
        'turn agreements on'
      );
      const { applicationId, petId } = await createAdopterApplication(session.api, rescueApi);
      const applicationUrl = `/api/v1/applications/${applicationId}`;
      await expectOk(
        await postWithCsrf(rescueApi.context, `${applicationUrl}/review`, {}),
        'start the review'
      );
      await expectOk(
        await patchWithCsrf(rescueApi.context, `${applicationUrl}/status`, { status: 'approved' }),
        'approve the application'
      );
      const pet = (await (await rescueApi.context.get(`/api/v1/pets/${petId}`)).json()) as {
        data: { name: string };
      };

      await dismissCookieBannerPatiently(page);
      await page.goto(`/applications/${applicationId}`);
      await expect(
        page.getByRole('heading', { name: 'Review and sign your adoption agreement' })
      ).toBeVisible({ timeout: 20_000 });
      await page.getByText('I have read and agree to this adoption agreement').click();
      const name = page.getByRole('textbox', { name: /type your full name/i });
      const sign = page.getByRole('button', { name: 'Sign agreement' });

      // The PDF has no Chinese font, so this name is refused and nothing is signed.
      await name.fill('王芳');
      await sign.click();
      await expect(page.getByText(/type it in latin letters/i)).toBeVisible();

      await name.fill('Łukasz Wiśniewski');
      await sign.click();
      await expect(
        page.getByRole('heading', { name: 'Your adoption agreement is signed' })
      ).toBeVisible();

      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: /download signed agreement/i }).click();
      const text = embeddedFontText(await readFile(await (await downloading).path()));

      expect(text).toContain('Cytundeb mabwysiadu');
      expect(text).toContain('Croeso i’r cŵn');
      expect(text).toContain('I, Łukasz Wiśniewski, will care for');
      expect(text).toContain(`Pet: ${pet.data.name}`);
      expect(text).toContain('Signed by: Łukasz Wiśniewski');

      // The signed copy, not the form, is there on the next visit.
      await page.reload();
      await expect(
        page.getByRole('heading', { name: 'Your adoption agreement is signed' })
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      await session.close();
      await rescueApi.dispose();
    }
  });
});
