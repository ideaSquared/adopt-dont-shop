// Plan-expiry rule shared by ApplyBillingEvent and ClearRescuePlanOverride (#2354).

export const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

// When the paid plan stops applying. A failed payment gets the grace period from the first
// failure (or the paid period's end if that is later).
export const planExpiry = (
  status: string,
  currentPeriodEnd: Date | null,
  pastDueSince: Date | null
): Date | null => {
  if (status !== 'past_due' || pastDueSince === null) {
    return currentPeriodEnd;
  }
  const graceEnd = new Date(pastDueSince.getTime() + GRACE_PERIOD_MS);
  return currentPeriodEnd !== null && currentPeriodEnd > graceEnd ? currentPeriodEnd : graceEnd;
};
