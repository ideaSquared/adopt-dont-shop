import {
  PLAN_HIERARCHY,
  PLAN_LIMIT_REACHED,
  PLAN_LIMITS,
  planHasFeature,
  type PlanLimitKey,
  type RescuePlan,
} from '@adopt-dont-shop/lib.types';

export const PLAN_NAMES: Record<RescuePlan, string> = {
  free: 'Free',
  growth: 'Growth',
  professional: 'Professional',
};

const formatLimit = (limit: number | null): string =>
  limit === null ? 'Unlimited' : `Up to ${limit}`;

export type PlanComparisonRow = {
  label: string;
  values: Record<RescuePlan, string>;
};

const rowFor = (label: string, valueOf: (plan: RescuePlan) => string): PlanComparisonRow => ({
  label,
  values: {
    free: valueOf('free'),
    growth: valueOf('growth'),
    professional: valueOf('professional'),
  },
});

/**
 * What each plan includes. Built from PLAN_LIMITS so the table cannot drift
 * from what the backend enforces. Only lists what is actually limited today.
 */
export const PLAN_COMPARISON_ROWS: ReadonlyArray<PlanComparisonRow> = [
  rowFor('Pets you can list at once', plan => formatLimit(PLAN_LIMITS[plan].maxActivePets)),
  rowFor('Team members', plan => formatLimit(PLAN_LIMITS[plan].maxStaffSeats)),
  rowFor('Analytics', plan => (planHasFeature(plan, 'analytics') ? 'Included' : 'Not included')),
];

/** The next plan up, or null on the top plan. */
export const nextPlanUp = (plan: RescuePlan): RescuePlan | null =>
  PLAN_HIERARCHY[PLAN_HIERARCHY.indexOf(plan) + 1] ?? null;

const LIMIT_MESSAGES: Record<PlanLimitKey, string> = {
  active_pets:
    'Your plan has no room for another active pet. Upgrade your plan, or mark a pet as adopted or not available to free up space.',
  staff_seats:
    'Your plan has no staff seats left. Upgrade your plan, or remove someone who no longer needs access.',
};

const LIMIT_KEYS: ReadonlyArray<PlanLimitKey> = ['active_pets', 'staff_seats'];

/** Which plan limit an API failure reports, or null if it is some other error. */
export const planLimitOf = (error: unknown): PlanLimitKey | null => {
  if (!(error instanceof Error)) {
    return null;
  }
  return LIMIT_KEYS.find(key => error.message === PLAN_LIMIT_REACHED[key]) ?? null;
};

/** A sentence to show the user when an API failure is a plan limit, else null. */
export const planLimitMessage = (error: unknown): string | null => {
  const limit = planLimitOf(error);
  return limit ? LIMIT_MESSAGES[limit] : null;
};
