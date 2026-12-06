import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  loadBillingConfig,
  parsePort,
  readSecret,
  requireDistinctSecrets,
  requireHexSecret,
  requireSecret,
} from './index.js';

describe('readSecret', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'config-secrets-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns the trimmed contents of the file when NAME_FILE is set', () => {
    const file = join(tmp, 'jwt');
    writeFileSync(file, '  super-secret-value\n');

    expect(readSecret('JWT_SECRET', { JWT_SECRET_FILE: file })).toBe('super-secret-value');
  });

  it('returns the env value as-is when NAME is set and NAME_FILE is not', () => {
    expect(readSecret('JWT_SECRET', { JWT_SECRET: 'plain-env-value' })).toBe('plain-env-value');
  });

  it('returns undefined when neither NAME nor NAME_FILE is set', () => {
    expect(readSecret('JWT_SECRET', {})).toBeUndefined();
  });

  it('refuses to guess when both NAME and NAME_FILE are set', () => {
    const file = join(tmp, 'jwt');
    writeFileSync(file, 'file-value');

    expect(() =>
      readSecret('JWT_SECRET', { JWT_SECRET: 'env-value', JWT_SECRET_FILE: file })
    ).toThrow(/JWT_SECRET and JWT_SECRET_FILE are both set/);
  });

  it('propagates fs errors when NAME_FILE points at a missing file', () => {
    expect(() =>
      readSecret('JWT_SECRET', { JWT_SECRET_FILE: join(tmp, 'does-not-exist') })
    ).toThrow();
  });

  it('preserves an empty-string env value (treats it as set, not absent)', () => {
    expect(readSecret('JWT_SECRET', { JWT_SECRET: '' })).toBe('');
  });

  it('returns an empty string when the file is empty / whitespace only', () => {
    const file = join(tmp, 'jwt');
    writeFileSync(file, '   \n');

    expect(readSecret('JWT_SECRET', { JWT_SECRET_FILE: file })).toBe('');
  });

  // ADS-1259: the placeholder check must fire for every resolved secret, not
  // only ones read through requireSecret — readOptionalSecret-style callers
  // (e.g. the gateway's PRINCIPAL_SIGNING_KEY / UPLOAD_SIGNING_SECRET loaders)
  // call readSecret directly and must not boot production with a placeholder.
  it('rejects a CHANGE_THIS placeholder env value in production', () => {
    expect(() =>
      readSecret('PRINCIPAL_SIGNING_KEY', {
        NODE_ENV: 'production',
        PRINCIPAL_SIGNING_KEY: 'CHANGE_THIS_principal_signing_key',
      })
    ).toThrow(/PRINCIPAL_SIGNING_KEY is set to a placeholder value/);
  });

  it('rejects a CHANGE_THIS placeholder file value in production', () => {
    const file = join(tmp, 'principal-key');
    writeFileSync(file, 'CHANGE_THIS_principal_signing_key');

    expect(() =>
      readSecret('PRINCIPAL_SIGNING_KEY', {
        NODE_ENV: 'production',
        PRINCIPAL_SIGNING_KEY_FILE: file,
      })
    ).toThrow(/PRINCIPAL_SIGNING_KEY is set to a placeholder value/);
  });

  it('matches the placeholder prefix case-insensitively', () => {
    expect(() =>
      readSecret('UPLOAD_SIGNING_SECRET', {
        NODE_ENV: 'production',
        UPLOAD_SIGNING_SECRET: 'change_this_upload_signing_secret',
      })
    ).toThrow(/UPLOAD_SIGNING_SECRET is set to a placeholder value/);
  });

  it('detects a placeholder even when padded with whitespace', () => {
    expect(() =>
      readSecret('UPLOAD_SIGNING_SECRET', {
        NODE_ENV: 'production',
        UPLOAD_SIGNING_SECRET: '  CHANGE_THIS_upload_signing_secret  ',
      })
    ).toThrow(/UPLOAD_SIGNING_SECRET is set to a placeholder value/);
  });

  it('allows a placeholder-looking value outside production (dev/test use throwaways)', () => {
    expect(
      readSecret('PRINCIPAL_SIGNING_KEY', {
        NODE_ENV: 'development',
        PRINCIPAL_SIGNING_KEY: 'CHANGE_THIS_principal_signing_key',
      })
    ).toBe('CHANGE_THIS_principal_signing_key');
  });

  it('accepts a real (non-placeholder) secret in production, even though it exceeds the byte floor a placeholder also clears', () => {
    const value = 'a-real-principal-signing-key-of-at-least-32-bytes';
    expect(
      readSecret('PRINCIPAL_SIGNING_KEY', { NODE_ENV: 'production', PRINCIPAL_SIGNING_KEY: value })
    ).toBe(value);
  });
});

describe('requireSecret', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'config-secrets-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns the value when NAME is set', () => {
    expect(requireSecret('JWT_SECRET', { JWT_SECRET: 'value' })).toBe('value');
  });

  it('returns the file contents when NAME_FILE is set', () => {
    const file = join(tmp, 'jwt');
    writeFileSync(file, 'file-value');

    expect(requireSecret('JWT_SECRET', { JWT_SECRET_FILE: file })).toBe('file-value');
  });

  it('trims surrounding whitespace from the resolved value', () => {
    expect(requireSecret('JWT_SECRET', { JWT_SECRET: '  value  ' })).toBe('value');
  });

  it('throws when the secret is missing — no description', () => {
    expect(() => requireSecret('JWT_SECRET', {})).toThrow(/JWT_SECRET is required/);
  });

  it('throws when the secret is missing — with description', () => {
    expect(() => requireSecret('JWT_SECRET', {}, 'access-token signing secret')).toThrow(
      'JWT_SECRET is required (access-token signing secret)'
    );
  });

  it('throws when the value is blank (whitespace only)', () => {
    expect(() => requireSecret('JWT_SECRET', { JWT_SECRET: '   ' })).toThrow(
      /JWT_SECRET is required/
    );
  });

  it('throws when a present value is shorter than minBytes', () => {
    expect(() =>
      requireSecret('JWT_SECRET', { JWT_SECRET: 'short' }, undefined, { minBytes: 32 })
    ).toThrow(/JWT_SECRET must be at least 32 bytes/);
  });

  it('accepts a value that meets minBytes', () => {
    const value = 'a-signing-secret-that-is-at-least-32-bytes';
    expect(requireSecret('JWT_SECRET', { JWT_SECRET: value }, undefined, { minBytes: 32 })).toBe(
      value
    );
  });

  it('throws when a present value does not match the supplied pattern', () => {
    expect(() =>
      requireSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: 'not-hex!' }, undefined, {
        pattern: /^[0-9a-f]{64}$/,
      })
    ).toThrow(/ENCRYPTION_KEY does not match the required format/);
  });

  it('accepts a value that matches the supplied pattern', () => {
    const value = 'a'.repeat(64);
    expect(
      requireSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: value }, undefined, {
        pattern: /^[0-9a-f]{64}$/,
      })
    ).toBe(value);
  });

  it('refuses to guess when both NAME and NAME_FILE are set (delegates to readSecret)', () => {
    const file = join(tmp, 'jwt');
    writeFileSync(file, 'file-value');

    expect(() =>
      requireSecret('JWT_SECRET', { JWT_SECRET: 'env-value', JWT_SECRET_FILE: file })
    ).toThrow(/JWT_SECRET and JWT_SECRET_FILE are both set/);
  });

  it('rejects a CHANGE_THIS placeholder value in production (ADS-1047)', () => {
    expect(() =>
      requireSecret('JWT_SECRET', { NODE_ENV: 'production', JWT_SECRET: 'CHANGE_THIS_jwt_secret' })
    ).toThrow(/JWT_SECRET is set to a placeholder value/);
  });

  it('matches the placeholder prefix case-insensitively', () => {
    expect(() =>
      requireSecret('JWT_SECRET', { NODE_ENV: 'production', JWT_SECRET: 'change_this_now' })
    ).toThrow(/JWT_SECRET is set to a placeholder value/);
  });

  it('allows a placeholder-looking value outside production (dev/test use throwaways)', () => {
    expect(
      requireSecret('JWT_SECRET', { NODE_ENV: 'development', JWT_SECRET: 'CHANGE_THIS_jwt_secret' })
    ).toBe('CHANGE_THIS_jwt_secret');
  });

  it('accepts a real (non-placeholder) secret in production', () => {
    const value = 'a-real-access-signing-secret-value-32b';
    expect(requireSecret('JWT_SECRET', { NODE_ENV: 'production', JWT_SECRET: value })).toBe(value);
  });

  it('trims NODE_ENV so whitespace cannot fail-open the production placeholder check', () => {
    expect(() =>
      requireSecret('JWT_SECRET', {
        NODE_ENV: ' production ',
        JWT_SECRET: 'CHANGE_THIS_jwt_secret',
      })
    ).toThrow(/JWT_SECRET is set to a placeholder value/);
  });
});

describe('requireHexSecret', () => {
  it('returns a 64-hex value unchanged', () => {
    const value = '0'.repeat(64);
    expect(requireHexSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: value })).toBe(value);
  });

  it('lower-cases an upper-case hex value before validating + returning', () => {
    const value = 'A'.repeat(64);
    expect(requireHexSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: value })).toBe('a'.repeat(64));
  });

  it('throws when the value is not hex', () => {
    expect(() => requireHexSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: 'zz' })).toThrow(
      /ENCRYPTION_KEY does not match the required format/
    );
  });

  it('throws when the hex length is wrong for the requested byte count', () => {
    // 32 hex chars = 16 bytes, but we ask for the default 32 bytes (64 hex).
    expect(() => requireHexSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: 'a'.repeat(32) })).toThrow(
      /ENCRYPTION_KEY does not match the required format/
    );
  });

  it('honours a custom byte length', () => {
    const value = 'a'.repeat(32);
    expect(requireHexSecret('ENCRYPTION_KEY', { ENCRYPTION_KEY: value }, { bytes: 16 })).toBe(
      value
    );
  });

  it('throws when the secret is missing', () => {
    expect(() => requireHexSecret('ENCRYPTION_KEY', {})).toThrow(/ENCRYPTION_KEY is required/);
  });
});

describe('requireDistinctSecrets', () => {
  it('does nothing outside production, even when two secrets are reused', () => {
    expect(() =>
      requireDistinctSecrets(
        { JWT_SECRET: 'same', JWT_REFRESH_SECRET: 'same' },
        { NODE_ENV: 'development' }
      )
    ).not.toThrow();
  });

  it('throws in production when two secrets share a value, naming the pair', () => {
    expect(() =>
      requireDistinctSecrets(
        { JWT_SECRET: 'same-value', JWT_REFRESH_SECRET: 'same-value' },
        { NODE_ENV: 'production' }
      )
    ).toThrow(/JWT_SECRET and JWT_REFRESH_SECRET must be distinct/);
  });

  it('passes in production when every secret is distinct', () => {
    expect(() =>
      requireDistinctSecrets(
        { JWT_SECRET: 'a', JWT_REFRESH_SECRET: 'b', ENCRYPTION_KEY: 'c' },
        { NODE_ENV: 'production' }
      )
    ).not.toThrow();
  });

  it('trims NODE_ENV so whitespace cannot fail-open the production distinct check', () => {
    expect(() =>
      requireDistinctSecrets(
        { JWT_SECRET: 'same', JWT_REFRESH_SECRET: 'same' },
        { NODE_ENV: 'production\n' }
      )
    ).toThrow(/JWT_SECRET and JWT_REFRESH_SECRET must be distinct/);
  });
});

describe('parsePort', () => {
  it('returns the fallback when raw is undefined', () => {
    expect(parsePort(undefined, 5002, 'AUTH_PORT')).toBe(5002);
  });

  it('returns the fallback when raw is blank / whitespace only', () => {
    expect(parsePort('   ', 5002, 'AUTH_PORT')).toBe(5002);
  });

  it('parses a valid port string', () => {
    expect(parsePort('8080', 5002, 'AUTH_PORT')).toBe(8080);
  });

  it('trims whitespace before parsing', () => {
    expect(parsePort('  8080  ', 5002, 'AUTH_PORT')).toBe(8080);
  });

  it('throws naming the variable when value is non-numeric', () => {
    expect(() => parsePort('five-thousand', 5002, 'AUTH_PORT')).toThrow(
      'AUTH_PORT must be a positive integer, got "five-thousand"'
    );
  });

  it('throws when value is zero', () => {
    expect(() => parsePort('0', 5002, 'AUTH_PORT')).toThrow(/AUTH_PORT must be a positive integer/);
  });

  it('throws when value is negative', () => {
    expect(() => parsePort('-1', 5002, 'AUTH_PORT')).toThrow(
      /AUTH_PORT must be a positive integer/
    );
  });
});

describe('loadBillingConfig', () => {
  const SECRET = 'whsec_test_0123456789abcdef';

  it('is off by default and asks for no secrets', () => {
    expect(loadBillingConfig({})).toEqual({ enabled: false, webhookSecret: undefined });
  });

  it('stays off for BILLING_ENABLED=false and ignores a webhook secret', () => {
    expect(loadBillingConfig({ BILLING_ENABLED: 'false', STRIPE_WEBHOOK_SECRET: SECRET })).toEqual({
      enabled: false,
      webhookSecret: undefined,
    });
  });

  it('turns on with BILLING_ENABLED=true and returns the webhook secret', () => {
    expect(loadBillingConfig({ BILLING_ENABLED: 'true', STRIPE_WEBHOOK_SECRET: SECRET })).toEqual({
      enabled: true,
      webhookSecret: SECRET,
    });
  });

  it('refuses to boot with billing on and no webhook secret', () => {
    expect(() => loadBillingConfig({ BILLING_ENABLED: 'true' })).toThrow(
      /STRIPE_WEBHOOK_SECRET is required/
    );
  });

  it('rejects a BILLING_ENABLED value that is not true or false', () => {
    expect(() => loadBillingConfig({ BILLING_ENABLED: 'yes' })).toThrow(
      /BILLING_ENABLED must be "true" or "false"/
    );
  });

  it.each(['sk_live_abc123', 'rk_live_abc123'])(
    'refuses a live key (%s) even with billing off',
    key => {
      expect(() => loadBillingConfig({ STRIPE_SECRET_KEY: key })).toThrow(/live key/);
    }
  );

  it('accepts a test key', () => {
    expect(() => loadBillingConfig({ STRIPE_SECRET_KEY: 'sk_test_abc123' })).not.toThrow();
  });

  it('never puts a key or secret in an error message', () => {
    expect(() => loadBillingConfig({ STRIPE_SECRET_KEY: 'sk_live_topsecretvalue' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('topsecretvalue') })
    );
  });
});
