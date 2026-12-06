import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSupportEmail, supportMailtoHref } from './support-contact';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getSupportEmail', () => {
  it('reads the address the deployment configured', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'help@rescues.example.test');

    expect(getSupportEmail()).toBe('help@rescues.example.test');
  });

  it('trims stray whitespace', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '  help@rescues.example.test \n');

    expect(getSupportEmail()).toBe('help@rescues.example.test');
  });

  it.each([[''], ['   '], ['not an email'], ['help@'], ['@example.test']])(
    'treats "%s" as no address',
    value => {
      vi.stubEnv('VITE_SUPPORT_EMAIL', value);

      expect(getSupportEmail()).toBeUndefined();
    }
  );

  it('has no address when nothing is configured', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', undefined);

    expect(getSupportEmail()).toBeUndefined();
  });

  it.each([
    ['extra recipients', 'a@example.test,b@example.test'],
    ['header injection', 'a@example.test?bcc=b@example.test'],
    ['a second address', 'a@example.test;b@example.test'],
    ['an angle-bracket form', 'Help <a@example.test>'],
  ])('refuses %s, so the mailto link can only address one mailbox', (_name, value) => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', value);

    expect(getSupportEmail()).toBeUndefined();
  });
});

describe('supportMailtoHref', () => {
  it('addresses the mailbox with an encoded subject', () => {
    expect(supportMailtoHref('help@rescues.example.test', 'Change my rescue’s plan')).toBe(
      'mailto:help@rescues.example.test?subject=Change%20my%20rescue%E2%80%99s%20plan'
    );
  });
});
