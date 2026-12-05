import { describe, expect, it } from 'vitest';
import { humanise } from './humanise';

describe('humanise', () => {
  it.each([
    ['pending', 'Pending'],
    ['veterinarian', 'Veterinarian'],
    ['medical_hold', 'Medical hold'],
    ['scheduledAt', 'Scheduled at'],
    ['old-status', 'Old status'],
    ['', ''],
  ])('turns the stored value %j into %j', (value, expected) => {
    expect(humanise(value)).toBe(expected);
  });
});
