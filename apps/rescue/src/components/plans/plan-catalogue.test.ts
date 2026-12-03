import { describe, expect, it } from 'vitest';
import { nextPlanUp, planLimitMessage, planLimitOf } from './plan-catalogue';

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
