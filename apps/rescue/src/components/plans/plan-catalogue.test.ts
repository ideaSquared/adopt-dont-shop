import { describe, expect, it } from 'vitest';
import type { PlanCatalogueEntry } from '@adopt-dont-shop/lib.types';
import {
  nextPlanUp,
  planComparisonRows,
  planLimitMessage,
  planLimitOf,
  planPriceLabel,
  visiblePlans,
} from './plan-catalogue';

describe('plan limit errors', () => {
  it('recognises the pet limit and explains how to get past it', () => {
    const error = new Error('plan_limit_reached:active_pets');
    expect(planLimitOf(error)).toBe('active_pets');
    expect(planLimitMessage(error)).toMatch(/no room for another active pet/i);
  });

  it('recognises the staff seat limit and explains how to get past it', () => {
    const error = new Error('plan_limit_reached:staff_seats');
    expect(planLimitOf(error)).toBe('staff_seats');
    expect(planLimitMessage(error)).toMatch(/no staff seats left/i);
  });

  it('leaves any other failure alone', () => {
    expect(planLimitMessage(new Error('Network request failed'))).toBeNull();
    expect(planLimitMessage('plan_limit_reached:active_pets')).toBeNull();
  });
});

describe('nextPlanUp', () => {
  it('offers the next plan, and nothing above the top one', () => {
    expect(nextPlanUp('free')).toBe('growth');
    expect(nextPlanUp('growth')).toBe('professional');
    expect(nextPlanUp('professional')).toBeNull();
  });
});

// Obviously fake prices: the real catalogue has none yet.
const CATALOGUE: ReadonlyArray<PlanCatalogueEntry> = [
  { planKey: 'free', status: 'published', pricing: null },
  { planKey: 'growth', status: 'published', pricing: { amountPence: 1234, interval: 'month' } },
  { planKey: 'professional', status: 'draft', pricing: { amountPence: 4321, interval: 'month' } },
];

describe('planPriceLabel', () => {
  it('shows a published plan with a price in pounds a month, with no VAT wording', () => {
    expect(planPriceLabel(CATALOGUE[1])).toBe('£12.34 / month');
  });

  it('calls the free plan free, though it has no price', () => {
    expect(planPriceLabel(CATALOGUE[0])).toBe('Free');
  });

  it('says pricing is to be confirmed for a published plan with no price yet', () => {
    expect(planPriceLabel({ planKey: 'growth', status: 'published', pricing: null })).toBe(
      'Pricing to be confirmed'
    );
  });

  it('says pricing is to be confirmed for a draft plan, even one with a price', () => {
    expect(planPriceLabel(CATALOGUE[2])).toBe('Pricing to be confirmed');
  });
});

describe('visiblePlans', () => {
  it('lists the published plans in order, and hides drafts', () => {
    expect(visiblePlans(CATALOGUE, false)).toEqual(['free', 'growth']);
  });

  it('adds the draft plans for a preview', () => {
    expect(visiblePlans(CATALOGUE, true)).toEqual(['free', 'growth', 'professional']);
  });

  it('never lists a retired plan', () => {
    const retired = CATALOGUE.map(e =>
      e.planKey === 'growth' ? { ...e, status: 'retired' as const } : e
    );
    expect(visiblePlans(retired, true)).toEqual(['free', 'professional']);
  });
});

describe('planComparisonRows', () => {
  it('leads with the price of each plan', () => {
    const [price] = planComparisonRows(CATALOGUE);

    expect(price.label).toBe('Price');
    expect(price.values).toEqual({
      free: 'Free',
      growth: '£12.34 / month',
      professional: 'Pricing to be confirmed',
    });
  });

  it('still lists what each plan includes', () => {
    const labels = planComparisonRows(CATALOGUE).map(row => row.label);

    expect(labels).toEqual(['Price', 'Pets you can list at once', 'Team members', 'Analytics']);
  });
});
