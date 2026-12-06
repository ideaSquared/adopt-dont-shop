import {
  PLAN_CATALOGUE,
  PLAN_HIERARCHY,
  PLAN_LIMIT_REACHED,
  PLAN_LIMITS,
  planHasFeature,
  type PlanCatalogueEntry,
  type PlanLimitKey,
  type RescuePlan,
} from '@adopt-dont-shop/lib.types';
import { formatCurrency } from '@adopt-dont-shop/lib.utils';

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

export const PRICING_TO_BE_CONFIRMED = 'Pricing to be confirmed';

/**
 * What a plan costs, as the page shows it. A published plan with a price reads
 * "£X / month" (plain pence in GBP, no VAT shown while the rescue charity is not
 * VAT-registered). The free plan is free. Anything else (a draft, or a plan with
 * no price yet) says pricing is to be confirmed: no price is ever guessed.
 */
export const planPriceLabel = (entry: PlanCatalogueEntry): string => {
  if (entry.planKey === 'free') {
    return 'Free';
  }
  if (entry.status === 'published' && entry.pricing !== null) {
    return `${formatCurrency(entry.pricing.amountPence / 100)} / ${entry.pricing.interval}`;
  }
  return PRICING_TO_BE_CONFIRMED;
};

/** A plan can be bought only when it is published and has a price. The free plan cannot. */
export const isPurchasable = (entry: PlanCatalogueEntry): boolean =>
  entry.planKey !== 'free' && entry.status === 'published' && entry.pricing !== null;

/** The plans above the current one that can be bought, lowest first. */
export const purchasablePlansAbove = (
  current: RescuePlan,
  catalogue: ReadonlyArray<PlanCatalogueEntry>
): PlanCatalogueEntry[] =>
  PLAN_HIERARCHY.slice(PLAN_HIERARCHY.indexOf(current) + 1)
    .map(plan => catalogue.find(entry => entry.planKey === plan))
    .filter((entry): entry is PlanCatalogueEntry => entry !== undefined && isPurchasable(entry));

/**
 * The plans to show, in catalogue order. A draft is offered to nobody, so it
 * stays hidden unless the preview is on; a retired plan is never shown.
 */
export const visiblePlans = (
  catalogue: ReadonlyArray<PlanCatalogueEntry>,
  showDrafts: boolean
): RescuePlan[] =>
  catalogue
    .filter(entry => entry.status === 'published' || (showDrafts && entry.status === 'draft'))
    .map(entry => entry.planKey);

const entryFor = (catalogue: ReadonlyArray<PlanCatalogueEntry>, plan: RescuePlan) =>
  catalogue.find(entry => entry.planKey === plan);

/**
 * What each plan costs and includes. The limits come from PLAN_LIMITS so the
 * table cannot drift from what the backend enforces, and only what is actually
 * limited today is listed. The price comes from the catalogue.
 */
export const planComparisonRows = (
  catalogue: ReadonlyArray<PlanCatalogueEntry> = PLAN_CATALOGUE
): ReadonlyArray<PlanComparisonRow> => [
  rowFor('Price', plan => {
    const entry = entryFor(catalogue, plan);
    return entry ? planPriceLabel(entry) : PRICING_TO_BE_CONFIRMED;
  }),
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
