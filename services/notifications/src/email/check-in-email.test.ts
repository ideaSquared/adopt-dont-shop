import { describe, expect, it } from 'vitest';

import { renderCheckInEmail } from './check-in-email.js';

describe('renderCheckInEmail', () => {
  it('uses the notification title as the subject and links to the check-in page', () => {
    const email = renderCheckInEmail({
      siteUrl: 'http://localhost:3000',
      title: 'How is Rex settling in?',
      message: 'Let the rescue know how things are going with Rex.',
      actionUrl: 'http://localhost:3000/check-ins/ci-1',
      recipientName: 'Ada',
    });

    expect(email.subject).toBe('How is Rex settling in?');
    expect(email.html).toMatch(/<p[^>]*>Hello Ada,<\/p>/);
    expect(email.html).toMatch(
      /<a href="http:\/\/localhost:3000\/check-ins\/ci-1"[^>]*>Answer the check-in<\/a>/
    );
    expect(email.text).toContain('Answer the check-in: http://localhost:3000/check-ins/ci-1');
  });

  it('escapes interpolated values so a pet or person name cannot inject markup', () => {
    const email = renderCheckInEmail({
      siteUrl: 'http://localhost:3000',
      title: 'How is <b>Rex</b> settling in?',
      message: 'Things with <script>x</script>?',
      recipientName: '<img>',
    });

    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img>');
    expect(email.html).toContain('&lt;script&gt;');
  });

  it('still renders, without a link, when the notification has no action URL', () => {
    const email = renderCheckInEmail({
      siteUrl: 'http://localhost:3000',
      title: 'T',
      message: 'M',
    });

    expect(email.html).not.toContain('Answer the check-in');
    expect(email.text.startsWith('Hello,')).toBe(true);
  });
});
