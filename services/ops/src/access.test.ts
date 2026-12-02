import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createAccessVerifier, looksLikeJwt } from './access.js';
import { jsonResponse, makeFakeFetch } from './test-support.js';

const TEAM = 'acme.cloudflareaccess.com';
const AUD = 'aud-tag-1';
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const NOW = new Date('2026-01-01T12:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const SUBJECT = '33333333-3333-4333-8333-333333333333';

const newKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwk = (publicKey: KeyObject, kid: string) => ({
  ...publicKey.export({ format: 'jwk' }),
  kid,
  alg: 'RS256',
  use: 'sig',
});

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

const token = (
  privateKey: KeyObject,
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {}
): string => {
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...header });
  const body = b64({
    iss: `https://${TEAM}`,
    aud: [AUD],
    sub: SUBJECT,
    iat: NOW_S - 60,
    exp: NOW_S + 3600,
    ...claims,
  });
  const signature = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey);
  return `${head}.${body}.${signature.toString('base64url')}`;
};

const setup = (keys: ReturnType<typeof jwk>[]) => {
  const published = { keys };
  const fake = makeFakeFetch({ [CERTS]: () => jsonResponse(published) });
  const clock = { now: NOW };
  const verifier = createAccessVerifier({
    fetchFn: fake.fetchFn,
    teamDomain: TEAM,
    audience: AUD,
    now: () => clock.now,
  });
  return { verifier, fake, published, clock };
};

describe('Cloudflare Access token verification', () => {
  const { privateKey, publicKey } = newKey();

  it('accepts a token Access signed for this application and returns its subject', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey))).toEqual({ subject: SUBJECT });
  });

  it('accepts a single-string audience', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey, { aud: AUD }))).toEqual({ subject: SUBJECT });
  });

  it('refuses a token for another Access application', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey, { aud: ['other-app'] }))).toBeNull();
  });

  it('refuses a token from another Access team', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(
      await verifier.verify(token(privateKey, { iss: 'https://evil.cloudflareaccess.com' }))
    ).toBeNull();
  });

  it('refuses an expired token', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey, { exp: NOW_S - 1 }))).toBeNull();
  });

  it('refuses a token that is not valid yet', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey, { nbf: NOW_S + 600 }))).toBeNull();
  });

  it('refuses a token signed by a key Access did not publish', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(newKey().privateKey))).toBeNull();
  });

  it('refuses an unsigned token', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    const [head, body] = token(privateKey, {}, { alg: 'none' }).split('.');
    expect(await verifier.verify(`${head}.${body}.`)).toBeNull();
  });

  it('refuses a token with no subject', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify(token(privateKey, { sub: '' }))).toBeNull();
  });

  it('refuses garbage', async () => {
    const { verifier } = setup([jwk(publicKey, 'k1')]);
    expect(await verifier.verify('a.b.c')).toBeNull();
  });

  it('caches the published keys', async () => {
    const { verifier, fake } = setup([jwk(publicKey, 'k1')]);
    await verifier.verify(token(privateKey));
    await verifier.verify(token(privateKey));
    expect(fake.calls).toHaveLength(1);
  });

  it('fetches the keys again when Access rotates to a new one', async () => {
    const { verifier, published, clock } = setup([jwk(publicKey, 'k1')]);
    await verifier.verify(token(privateKey));
    const rotated = newKey();
    published.keys = [jwk(rotated.publicKey, 'k2')];
    clock.now = new Date(NOW.getTime() + 120_000);
    const fresh = token(rotated.privateKey, { iat: NOW_S + 60, exp: NOW_S + 3600 }, { kid: 'k2' });
    expect(await verifier.verify(fresh)).toEqual({ subject: SUBJECT });
  });

  it('fails loudly, rather than letting anyone in, when Access publishes no usable keys', async () => {
    const fake = makeFakeFetch({ [CERTS]: () => jsonResponse({ error: 'down' }, 503) });
    const verifier = createAccessVerifier({
      fetchFn: fake.fetchFn,
      teamDomain: TEAM,
      audience: AUD,
      now: () => NOW,
    });
    await expect(verifier.verify(token(privateKey))).rejects.toThrow(/signing keys/);
  });

  it('does not refetch the keys on every unknown key id', async () => {
    const { verifier, fake } = setup([jwk(publicKey, 'k1')]);
    await verifier.verify(token(privateKey));
    await verifier.verify(token(privateKey, {}, { kid: 'nope-1' }));
    await verifier.verify(token(privateKey, {}, { kid: 'nope-2' }));
    expect(fake.calls).toHaveLength(1);
  });
});

describe('looksLikeJwt', () => {
  it('tells an Access token from a GitHub token', () => {
    expect(looksLikeJwt('eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl')).toBe(true);
    expect(looksLikeJwt('gho_abcdefABCDEF0123456789')).toBe(false);
    expect(looksLikeJwt('local-dev')).toBe(false);
  });
});
