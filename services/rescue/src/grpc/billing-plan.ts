// Plan-expiry rule shared by ApplyBillingEvent and ClearRescuePlanOverride (#2354).

export const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

// When the paid plan stops applying. A failed payment gets the grace period from the first
// failure and no longer (ADR 0019): at renewal the provider has already moved the period end to
// the end of the unpaid period, so that date must not extend it. A cancellation that follows a
// failed payment ends at the grace period's end if that comes first.
export const planExpiry = (
  status: string,
  currentPeriodEnd: Date | null,
  pastDueSince: Date | null
): Date | null => {
  if (pastDueSince === null) {
    return currentPeriodEnd;
  }
  const graceEnd = new Date(pastDueSince.getTime() + GRACE_PERIOD_MS);
  if (status === 'past_due') {
    return graceEnd;
  }
  if (status === 'canceled') {
    return currentPeriodEnd !== null && currentPeriodEnd < graceEnd ? currentPeriodEnd : graceEnd;
  }
  return currentPeriodEnd;
};
