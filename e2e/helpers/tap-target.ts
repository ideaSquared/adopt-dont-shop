import { expect, type Locator } from '@playwright/test';

/** Minimum touch target height in CSS px (WCAG 2.5.5 / platform guidance). */
export const MIN_TAP_HEIGHT = 44;

/**
 * Assert every visible element the locator matches is at least 44px tall.
 * Reports all short ones at once, by name, so one CI log shows the full set.
 * Pass the main actions only (primary buttons, nav controls), never a blanket scan.
 */
export async function expectTapTargets(locator: Locator, what: string): Promise<void> {
  await expect(locator.first(), `${what} should be on screen`).toBeVisible({ timeout: 30_000 });

  const heights = await locator.evaluateAll(elements =>
    elements
      .map(element => {
        const box = element.getBoundingClientRect();
        const label =
          element.getAttribute('aria-label') ?? (element.textContent ?? '').trim().slice(0, 40);
        return { label, height: box.height, visible: box.width > 0 && box.height > 0 };
      })
      .filter(entry => entry.visible)
  );

  const tooShort = heights
    .filter(entry => entry.height < MIN_TAP_HEIGHT - 0.5)
    .map(entry => `"${entry.label}" is ${entry.height.toFixed(1)}px tall`);

  expect(
    tooShort,
    `${what}: tap targets under ${MIN_TAP_HEIGHT}px\n${tooShort.join('\n')}`
  ).toEqual([]);
}
