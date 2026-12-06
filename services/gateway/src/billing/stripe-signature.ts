// Stripe-compatible webhook signatures, without the Stripe SDK (#2354).
//
// The header is `t=<unix seconds>,v1=<hex hmac>[,v1=<hex hmac>...]`, and the
// signature is HMAC-SHA256 of `<t>.<raw body>` keyed with the webhook secret.
// Using Stripe's own scheme means the same endpoint verifies real Stripe events
// once an account exists, and the dev route's fake events are signed the same way.
//
// A timestamp more than five minutes from now, either way, is rejected so a
// captured request cannot be replayed later. Several v1 values are allowed
// (Stripe sends two while a secret is being rotated); any one matching is enough.

import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SECONDS = 300;
const SIGNATURE_HEX_LENGTH = 64;

const computeSignature = (payload: string | Buffer, secret: string, timestamp: number): string =>
  createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest('hex');

export const signStripePayload = (
  payload: string | Buffer,
  secret: string,
  timestamp: number
): string => `t=${timestamp},v1=${computeSignature(payload, secret, timestamp)}`;

const parseHeader = (header: string): { timestamp: number; signatures: string[] } | undefined => {
  const parts = header.split(',').map(part => part.trim().split('='));
  const timestampRaw = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts
    .filter(([key, value]) => key === 'v1' && value !== undefined)
    .map(([, value]) => value as string);
  const timestamp = Number(timestampRaw);
  if (!timestampRaw || !Number.isInteger(timestamp) || signatures.length === 0) {
    return undefined;
  }
  return { timestamp, signatures };
};

export const verifyStripeSignature = (opts: {
  payload: string | Buffer;
  header: string | undefined;
  secret: string;
  now: Date;
}): boolean => {
  const { payload, header, secret, now } = opts;
  if (!header || !secret) {
    return false;
  }
  const parsed = parseHeader(header);
  if (!parsed) {
    return false;
  }
  if (Math.abs(Math.floor(now.getTime() / 1000) - parsed.timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const expected = Buffer.from(computeSignature(payload, secret, parsed.timestamp), 'hex');
  return parsed.signatures.some(candidate => {
    if (candidate.length !== SIGNATURE_HEX_LENGTH) {
      return false;
    }
    const given = Buffer.from(candidate, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
};
