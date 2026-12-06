import { describe, expect, it } from 'vitest';

import { signStripePayload, verifyStripeSignature } from './stripe-signature.js';

const SECRET = 'whsec_test_0123456789abcdef';
const BODY = '{"id":"evt_1"}';
const NOW = new Date('2026-07-01T10:00:00.000Z');
const T = Math.floor(NOW.getTime() / 1000);

describe('verifyStripeSignature', () => {
  it('accepts a payload signed with the secret', () => {
    const header = signStripePayload(BODY, SECRET, T);
    expect(verifyStripeSignature({ payload: BODY, header, secret: SECRET, now: NOW })).toBe(true);
  });

  it('rejects a payload that was changed after signing', () => {
    const header = signStripePayload(BODY, SECRET, T);
    expect(verifyStripeSignature({ payload: BODY + ' ', header, secret: SECRET, now: NOW })).toBe(
      false
    );
  });

  it('rejects a signature made with a different secret', () => {
    const header = signStripePayload(BODY, 'whsec_other_0123456789abcdef', T);
    expect(verifyStripeSignature({ payload: BODY, header, secret: SECRET, now: NOW })).toBe(false);
  });

  it('rejects a replay outside the five-minute tolerance, in either direction', () => {
    const old = signStripePayload(BODY, SECRET, T - 301);
    const future = signStripePayload(BODY, SECRET, T + 301);
    expect(verifyStripeSignature({ payload: BODY, header: old, secret: SECRET, now: NOW })).toBe(
      false
    );
    expect(verifyStripeSignature({ payload: BODY, header: future, secret: SECRET, now: NOW })).toBe(
      false
    );
  });

  it('accepts a timestamp just inside the tolerance', () => {
    const header = signStripePayload(BODY, SECRET, T - 299);
    expect(verifyStripeSignature({ payload: BODY, header, secret: SECRET, now: NOW })).toBe(true);
  });

  it('accepts when any one of several v1 signatures matches (secret rotation)', () => {
    const good = signStripePayload(BODY, SECRET, T);
    const stale = signStripePayload(BODY, 'whsec_old_0123456789abcdef', T);
    const header = `${stale},${good.split(',')[1]}`;
    expect(verifyStripeSignature({ payload: BODY, header, secret: SECRET, now: NOW })).toBe(true);
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
    ['no timestamp', 'v1=abc'],
    ['no signature', `t=${T}`],
    ['a non-numeric timestamp', 't=soon,v1=abc'],
    ['a signature of the wrong length', `t=${T},v1=abc`],
  ])('rejects %s', (_name, header) => {
    expect(verifyStripeSignature({ payload: BODY, header, secret: SECRET, now: NOW })).toBe(false);
  });

  it('rejects everything when no secret is configured', () => {
    const header = signStripePayload(BODY, SECRET, T);
    expect(verifyStripeSignature({ payload: BODY, header, secret: '', now: NOW })).toBe(false);
  });

  it('accepts a Buffer payload', () => {
    const header = signStripePayload(BODY, SECRET, T);
    expect(
      verifyStripeSignature({ payload: Buffer.from(BODY), header, secret: SECRET, now: NOW })
    ).toBe(true);
  });
});
