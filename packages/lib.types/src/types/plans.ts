import { z } from 'zod';

export type RescuePlan = 'free' | 'growth' | 'professional';

export type PlanFeature =
  | 'analytics'
  | 'analytics_export'
  | 'reports'
  | 'scheduled_reports'
  | 'custom_questions'
  | 'bulk_operations';

export type PlanLimits = {
  /** Maximum active staff members. null = unlimited. */
  maxStaffSeats: number | null;
  /** Maximum active/available pet listings. null = unlimited. */
  maxActivePets: number | null;
  /** Analytics history window in days. null = no analytics; 0 = full history. */
  analyticsHistoryDays: number | null;
  /** Maximum custom application questions. null = unlimited. */
  maxCustomQuestions: number | null;
  /** Named features available on this plan. */
  features: ReadonlyArray<PlanFeature>;
};

/** Ordered from lowest to highest so index comparison works for tier checks. */
export const PLAN_HIERARCHY: ReadonlyArray<RescuePlan> = ['free', 'growth', 'professional'];

export const PLAN_LIMITS: Record<RescuePlan, PlanLimits> = {
  free: {
    maxStaffSeats: 5,
    maxActivePets: 25,
    analyticsHistoryDays: null,
    maxCustomQuestions: 0,
    features: [],
  },
  growth: {
    maxStaffSeats: 15,
    maxActivePets: 100,
    analyticsHistoryDays: 90,
    maxCustomQuestions: 5,
    features: ['analytics', 'reports'],
  },
  professional: {
    maxStaffSeats: null,
    maxActivePets: null,
    analyticsHistoryDays: 0,
    maxCustomQuestions: null,
    features: [
      'analytics',
      'analytics_export',
      'reports',
      'scheduled_reports',
      'custom_questions',
      'bulk_operations',
    ],
  },
} as const;

/** Returns true if candidatePlan meets or exceeds the required minimum tier. */
export const meetsMinPlan = (candidatePlan: RescuePlan, minPlan: RescuePlan): boolean =>
  PLAN_HIERARCHY.indexOf(candidatePlan) >= PLAN_HIERARCHY.indexOf(minPlan);

/** Returns true if the plan includes the given feature. */
export const planHasFeature = (plan: RescuePlan, feature: PlanFeature): boolean =>
  (PLAN_LIMITS[plan].features as ReadonlyArray<PlanFeature>).includes(feature);

const isRescuePlan = (value: string): value is RescuePlan =>
  (PLAN_HIERARCHY as ReadonlyArray<string>).includes(value);

/**
 * The plan a rescue is actually on right now. A paid plan whose expiry has
 * passed, and any value that is not a known plan, count as `free`.
 */
export const resolveEffectivePlan = (
  plan: string | null | undefined,
  planExpiresAt: Date | string | null | undefined,
  now: Date
): RescuePlan => {
  if (!plan || !isRescuePlan(plan)) {
    return 'free';
  }
  if (planExpiresAt && new Date(planExpiresAt).getTime() <= now.getTime()) {
    return 'free';
  }
  return plan;
};

/** The count limits a service enforces when something new is added. */
export type PlanLimitKey = 'active_pets' | 'staff_seats';

/**
 * Error text a service throws (FAILED_PRECONDITION) when a plan limit blocks an
 * addition. The gateway forwards exactly these strings so the apps can show an
 * upgrade prompt.
 */
export const PLAN_LIMIT_REACHED: Record<PlanLimitKey, string> = {
  active_pets: 'plan_limit_reached:active_pets',
  staff_seats: 'plan_limit_reached:staff_seats',
};

/** Returns true if one more can be added: `used` is below the limit (null = unlimited). */
export const isWithinPlanLimit = (limit: number | null, used: number): boolean =>
  limit === null || used < limit;

export const planStatusSchema = z.enum(['draft', 'published', 'retired']);
export type PlanStatus = z.infer<typeof planStatusSchema>;

/** Price in whole pence per interval. A plan with no price yet has `pricing: null`. */
export const planPricingSchema = z.object({
  amountPence: z.number().int().nonnegative(),
  interval: z.literal('month'),
});
export type PlanPricing = z.infer<typeof planPricingSchema>;

export const planCatalogueEntrySchema = z.object({
  planKey: z.enum(['free', 'growth', 'professional']),
  status: planStatusSchema,
  pricing: planPricingSchema.nullable(),
});
export type PlanCatalogueEntry = z.infer<typeof planCatalogueEntrySchema>;

/**
 * Lifecycle and pricing of each plan, in PLAN_HIERARCHY order. Limits and
 * features stay in PLAN_LIMITS. A draft plan is never enforced or offered.
 */
export const PLAN_CATALOGUE: ReadonlyArray<PlanCatalogueEntry> = PLAN_HIERARCHY.map(planKey =>
  planCatalogueEntrySchema.parse({ planKey, status: 'published', pricing: null })
);
