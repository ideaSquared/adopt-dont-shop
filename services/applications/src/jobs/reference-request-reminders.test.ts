import { describe, expect, it } from 'vitest';

import { REFERENCE_REQUEST_TTL_DAYS } from '../grpc/reference-request-tokens.js';
import {
  REFERENCE_REMINDER_AFTER_DAYS,
  REFERENCE_REMINDER_MIN_REMAINING_HOURS,
} from './reference-request-reminders.js';

describe('reference request reminder thresholds', () => {
  it('reminds a week after the request was sent', () => {
    expect(REFERENCE_REMINDER_AFTER_DAYS).toBe(7);
  });

  it('reminds while the link still has time left to be used', () => {
    expect(REFERENCE_REMINDER_AFTER_DAYS).toBeGreaterThan(0);
    expect(REFERENCE_REMINDER_AFTER_DAYS).toBeLessThan(REFERENCE_REQUEST_TTL_DAYS);
  });

  it('expires requests at the link lifetime sent in the email', () => {
    expect(REFERENCE_REQUEST_TTL_DAYS).toBe(14);
  });

  it('skips a reminder for a link with less than a day left', () => {
    expect(REFERENCE_REMINDER_MIN_REMAINING_HOURS).toBe(24);
  });
});
