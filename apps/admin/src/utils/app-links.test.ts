import { describe, it, expect } from 'vitest';
import { configuredAppUrl } from './app-links';

describe('configuredAppUrl', () => {
  it('returns an http(s) URL as written', () => {
    expect(configuredAppUrl('https://app.example.org')).toBe('https://app.example.org/');
    expect(configuredAppUrl('http://localhost:3000')).toBe('http://localhost:3000/');
  });

  it('ignores surrounding whitespace', () => {
    expect(configuredAppUrl('  https://app.example.org  ')).toBe('https://app.example.org/');
  });

  it.each([undefined, '', '   ', 'not a url', '/relative', 'javascript:alert(1)', 'ftp://x.org'])(
    'returns nothing for %s so the caller renders plain text',
    value => {
      expect(configuredAppUrl(value)).toBeUndefined();
    }
  );
});
