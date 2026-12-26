import { devices } from '@playwright/test';

import { test, expect } from '../../fixtures';
import type { ApiClient } from '../../fixtures/api';
import { URLS } from '../../playwright.config';
import { createVerifiedAdopter, loginAccountViaApi } from '../../helpers/accounts';
import { dismissCookieBannerPatiently } from '../../helpers/cookie-banner-patient';
import { chooseSelectOption } from '../../helpers/radix-select';
import { createAdopterApplication, expectOk, postWithCsrf } from '../../helpers/seeds';
import { openSignedInSession } from '../../helpers/signed-in-session';
import { createRescueWithOwner } from '../../helpers/throwaway-rescue';

/**
 * #1753: an adopter books a visit from their application, moves it and cancels it, and the rescue
 * sees the booking.
 *
 * It runs on a rescue of its own, so no other spec can publish to, or book from, its slots. The
 * adopter's browser is in New York: visit times must show in UK time wherever the device is.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DURATION_MINUTES = 60;

/** An instant well outside the 24 hour limit on changes. */
const daysAhead = (days: number, utcHour: number): Date => {
  const date = new Date(Date.now() + days * DAY_MS);
  date.setUTCHours(utcHour, 0, 0, 0);
  return date;
};

/** The parts of an instant on a UK clock, so no offset is assumed either side of a clock change. */
const ukParts = (date: Date, month: 'long' | '2-digit'): Record<string, string> =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'long',
      day: month === 'long' ? 'numeric' : '2-digit',
      month,
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map(part => [part.type, part.value])
  );

/** As the client app writes it: "Friday 14 June 2030 at 11:00". */
const appointment = (date: Date): string => {
  const p = ukParts(date, 'long');
  return `${p.weekday} ${p.day} ${p.month} ${p.year} at ${p.hour}:${p.minute}`;
};

/** As the rescue app's slot list writes it: "14/06/2030 11:00". */
const slotListTime = (date: Date): string => {
  const p = ukParts(date, '2-digit');
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};

const optionLabel = (date: Date): string =>
  `${appointment(date)}, ${DURATION_MINUTES} minutes, in person`;

const publishSlot = async (
  rescueApi: ApiClient,
  rescueId: string,
  startsAt: Date
): Promise<string> => {
  const res = await postWithCsrf(rescueApi.context, `/api/v1/rescues/${rescueId}/visit-slots`, {
    startsAt: startsAt.toISOString(),
    durationMinutes: DURATION_MINUTES,
    visitType: 'home_check',
    mode: 'in_person',
  });
  await expectOk(res, 'publish a visit slot');
  const body = (await res.json()) as { data: { slotId: string } };
  return body.data.slotId;
};

type StaffVisit = { status: string; visitType: string; slotId?: string; scheduledAt?: string };

const staffVisits = async (rescueApi: ApiClient, applicationId: string): Promise<StaffVisit[]> => {
  const res = await rescueApi.context.get(`/api/v1/applications/${applicationId}/home-visits`);
  await expectOk(res, 'staff list the visits');
  const body = (await res.json()) as { visits: StaffVisit[] };
  return body.visits;
};

const bookedSlotIds = async (rescueApi: ApiClient, rescueId: string): Promise<string[]> => {
  const res = await rescueApi.context.get(`/api/v1/rescues/${rescueId}/visit-slots`);
  await expectOk(res, 'staff list the slots');
  const body = (await res.json()) as { data: { slotId: string; booked: boolean }[] };
  return body.data.filter(slot => slot.booked).map(slot => slot.slotId);
};

test.describe('booking a visit', () => {
  // Creating the rescue accepts an invitation, which is rate limited across the whole stack.
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an adopter books, moves and cancels a home check, and the rescue sees it', async ({
    browser,
    apiAs,
  }) => {
    const rescue = await createRescueWithOwner(await apiAs('admin'), 'Visits');
    const rescueApi = await loginAccountViaApi(rescue.owner);
    const session = await openSignedInSession(browser, await createVerifiedAdopter('visits'), {
      timezoneId: 'America/New_York',
    });
    const rescueContext = await browser.newContext({
      ...devices['Desktop Chrome'],
      baseURL: URLS.rescue,
      storageState: await rescueApi.context.storageState(),
      timezoneId: 'Europe/London',
    });
    const { page } = session;

    try {
      const firstTime = daysAhead(30, 10);
      const secondTime = daysAhead(31, 14);
      const firstSlotId = await publishSlot(rescueApi, rescue.rescueId, firstTime);
      const secondSlotId = await publishSlot(rescueApi, rescue.rescueId, secondTime);
      const { applicationId } = await createAdopterApplication(session.api, rescueApi);

      const visits = page.getByRole('region', { name: 'Visits' });
      const history = page.getByRole('region', { name: 'History' });
      const bookedEntry = history
        .getByRole('listitem')
        .filter({ hasText: `Home check booked for ${appointment(firstTime)}` });

      await dismissCookieBannerPatiently(page);
      await page.goto(`/applications/${applicationId}`);

      await test.step('book the first time', async () => {
        await chooseSelectOption(
          page,
          visits.getByRole('combobox', { name: 'Time for your home check' }),
          optionLabel(firstTime)
        );
        await visits.getByRole('button', { name: 'Book home check' }).click();

        await expect(visits.getByText(`${appointment(firstTime)}, in person`)).toBeVisible();
        await expect(bookedEntry).toContainText('by you');
      });

      await test.step('the booking is still there after a reload', async () => {
        await page.reload();

        await expect(visits.getByText(`${appointment(firstTime)}, in person`)).toBeVisible({
          timeout: 20_000,
        });
        await expect(visits.getByRole('button', { name: 'Move home check' })).toBeVisible();
        await expect(visits.getByRole('button', { name: 'Book home check' })).toBeHidden();
        await expect(bookedEntry).toBeVisible();
      });

      await test.step('the rescue sees the booking', async () => {
        expect(await staffVisits(rescueApi, applicationId)).toEqual([
          expect.objectContaining({
            visitType: 'home_check',
            status: 'scheduled',
            slotId: firstSlotId,
            scheduledAt: firstTime.toISOString(),
          }),
        ]);

        const rescuePage = await rescueContext.newPage();
        await dismissCookieBannerPatiently(rescuePage);
        await rescuePage.goto('/visit-slots');
        const row = (date: Date) =>
          rescuePage.getByRole('row').filter({ hasText: slotListTime(date) });
        await expect(row(firstTime)).toContainText('Booked', { timeout: 20_000 });
        await expect(row(secondTime)).toContainText('Free');
      });

      await test.step('move it to the other time', async () => {
        await visits.getByRole('button', { name: 'Move home check' }).click();
        await chooseSelectOption(
          page,
          visits.getByRole('combobox', { name: 'New time' }),
          optionLabel(secondTime)
        );
        await visits
          .getByRole('textbox', { name: /Why do you need to move it\?/ })
          .fill('My shift changed');
        await visits.getByRole('button', { name: 'Move visit' }).click();

        await expect(visits.getByText(`${appointment(secondTime)}, in person`)).toBeVisible();
        await expect(visits.getByText(`${appointment(firstTime)}, in person`)).toBeHidden();
        await expect(history).toContainText(`Home check moved to ${appointment(secondTime)}`);
        // The history keeps the time the visit was first booked for.
        await expect(bookedEntry).toBeVisible();
        expect(await bookedSlotIds(rescueApi, rescue.rescueId)).toEqual([secondSlotId]);
      });

      await test.step('cancel it', async () => {
        await visits.getByRole('button', { name: 'Cancel home check' }).click();
        await visits
          .getByRole('textbox', { name: /Why do you need to cancel\?/ })
          .fill('We are away that week');
        await visits.getByRole('button', { name: 'Cancel this visit' }).click();

        // With no visit open, both times are on offer again.
        await expect(visits.getByRole('button', { name: 'Book home check' })).toBeVisible();
        await expect(visits.getByRole('button', { name: 'Move home check' })).toBeHidden();
        await expect(history.getByRole('listitem').first()).toContainText('Home check cancelled');

        await page.reload();
        await expect(visits.getByRole('button', { name: 'Book home check' })).toBeVisible({
          timeout: 20_000,
        });
        await expect(history).toContainText('Home check cancelled');
        expect(await staffVisits(rescueApi, applicationId)).toEqual([
          expect.objectContaining({ status: 'cancelled' }),
        ]);
        expect(await bookedSlotIds(rescueApi, rescue.rescueId)).toEqual([]);
      });
    } finally {
      await rescueContext.close();
      await session.close();
      await rescueApi.dispose();
    }
  });
});
