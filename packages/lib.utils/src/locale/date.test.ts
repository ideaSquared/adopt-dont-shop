import { describe, it, expect } from 'vitest';
import { formatAppointment, formatDisplayDate } from './date';

describe('formatDisplayDate', () => {
  it('formats an ISO string to "d MMM yyyy"', () => {
    expect(formatDisplayDate('2026-05-24T10:30:00.000Z')).toBe('24 May 2026');
  });

  it('formats a Date object', () => {
    expect(formatDisplayDate(new Date(2025, 0, 1))).toBe('1 Jan 2025');
  });

  it('formats a timestamp number', () => {
    // 1 Jan 2024 00:00:00 UTC
    expect(formatDisplayDate(1704067200000)).toBe('1 Jan 2024');
  });

  it('includes time when includeTime option is true', () => {
    expect(formatDisplayDate('2026-05-24T14:30:00.000Z', { includeTime: true })).toMatch(
      /24 May 2026, \d{2}:\d{2}/
    );
  });

  it('returns "Invalid date" for an invalid string', () => {
    expect(formatDisplayDate('not-a-date')).toBe('Invalid date');
  });

  it('returns "Invalid date" for NaN', () => {
    expect(formatDisplayDate(NaN)).toBe('Invalid date');
  });
});

describe('formatAppointment', () => {
  it('shows summer times in British Summer Time', () => {
    expect(formatAppointment('2030-06-14T10:00:00.000Z')).toBe('Friday 14 June 2030 at 11:00');
  });

  it('shows winter times in Greenwich Mean Time', () => {
    expect(formatAppointment(new Date('2030-01-14T09:05:00.000Z'))).toBe(
      'Monday 14 January 2030 at 09:05'
    );
  });

  it('does not depend on the time zone of the device', () => {
    const deviceZone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      expect(formatAppointment('2030-06-14T23:30:00.000Z')).toBe('Saturday 15 June 2030 at 00:30');
    } finally {
      if (deviceZone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = deviceZone;
      }
    }
  });

  it('returns "Invalid date" for an invalid string', () => {
    expect(formatAppointment('not-a-date')).toBe('Invalid date');
  });
});
