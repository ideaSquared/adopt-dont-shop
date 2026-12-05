import { describe, it, expect } from 'vitest';
import { pageTitleFor } from './page-title';

describe('pageTitleFor', () => {
  it.each([
    ['/', 'Dashboard'],
    ['/users', 'Users'],
    ['/users/abc-123', 'Users'],
    ['/moderation/report-1', 'Moderation'],
    ['/support', 'Support Tickets'],
    ['/notifications/broadcast', 'Broadcast'],
    ['/content-management', 'Content Management'],
    ['/security/sessions', 'Security Center'],
    ['/reports/new', 'Reports'],
    ['/account', 'Account Settings'],
  ])('names %s as %s', (pathname, title) => {
    expect(pageTitleFor(pathname)).toBe(title);
  });

  it('returns no title for a route it does not know', () => {
    expect(pageTitleFor('/nowhere')).toBeUndefined();
  });
});
