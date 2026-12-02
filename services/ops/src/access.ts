import { createPublicKey, verify, type KeyObject } from 'node:crypto';

import { z } from 'zod';

// Verifies the token Cloudflare Access signs for a signed-in user (the `Cf-Access-Jwt-Assertion` header). Staging
// only: the hosted simulator (apps/dev) sits behind Access, and nginx forwards that header to /ops/v1 as the bearer
// token, so the browser never holds a GitHub token. The Access application's policy is what limits it to the
// AdoptDontShop team; this checks that Access, for that application, issued the token. `fetch` is injected so tests
// never touch the network.

// Access rotates its signing keys every few weeks and publishes the old and new keys together for a while, so an
// unknown key id means a rotation. Refetch then, but at most this often, so junk key ids cannot hammer the endpoint.
const MIN_REFETCH_MS = 60_000;

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

const HeaderSchema = z.object({ alg: z.literal('RS256'), kid: z.string().min(1) });

const ClaimsSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  sub: z.string().min(1),
  exp: z.number(),
  nbf: z.number().optional(),
});

const CertsSchema = z.object({
  keys: z.array(z.object({ kid: z.string(), kty: z.literal('RSA'), n: z.string(), e: z.string() })),
});

export type AccessIdentity = { subject: string };

export type AccessVerifierOptions = {
  fetchFn: typeof fetch;
  // e.g. ideasquared.cloudflareaccess.com
  teamDomain: string;
  // The Application Audience (AUD) tag of the Access application in front of the simulator.
  audience: string;
  now: () => Date;
};

// A GitHub token never contains a dot; an Access token is a JWT.
export const looksLikeJwt = (token: string): boolean => JWT_SHAPE.test(token);

const decodeJson = (segment: string): unknown => {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

export const createAccessVerifier = ({
  fetchFn,
  teamDomain,
  audience,
  now,
}: AccessVerifierOptions) => {
  const issuer = `https://${teamDomain}`;
  const certsUrl = `${issuer}/cdn-cgi/access/certs`;
  let keys = new Map<string, KeyObject>();
  let fetchedAt: number | undefined;

  const refreshKeys = async (): Promise<void> => {
    fetchedAt = now().getTime();
    const response = await fetchFn(certsUrl, { headers: { accept: 'application/json' } });
    const parsed = CertsSchema.safeParse(await response.json().catch(() => null));
    if (!response.ok || !parsed.success) {
      throw new Error('Cloudflare Access returned no usable signing keys');
    }
    keys = new Map(
      parsed.data.keys.map(({ kid, kty, n, e }) => [
        kid,
        createPublicKey({ key: { kty, n, e }, format: 'jwk' }),
      ])
    );
  };

  const keyFor = async (kid: string): Promise<KeyObject | undefined> => {
    const due = fetchedAt === undefined || now().getTime() - fetchedAt >= MIN_REFETCH_MS;
    if (!keys.has(kid) && due) {
      await refreshKeys();
    }
    return keys.get(kid);
  };

  const verifyToken = async (token: string): Promise<AccessIdentity | null> => {
    if (!looksLikeJwt(token)) {
      return null;
    }
    const [head, body, signature] = token.split('.');
    const header = HeaderSchema.safeParse(decodeJson(head));
    const claims = ClaimsSchema.safeParse(decodeJson(body));
    if (!header.success || !claims.success) {
      return null;
    }
    const key = await keyFor(header.data.kid);
    const signed =
      key !== undefined &&
      verify(
        'RSA-SHA256',
        Buffer.from(`${head}.${body}`),
        key,
        Buffer.from(signature, 'base64url')
      );
    const { iss, aud, sub, exp, nbf } = claims.data;
    const nowS = now().getTime() / 1000;
    const audiences = typeof aud === 'string' ? [aud] : aud;
    const valid =
      signed &&
      iss === issuer &&
      audiences.includes(audience) &&
      exp > nowS &&
      (nbf === undefined || nbf <= nowS);
    return valid ? { subject: sub } : null;
  };

  return { verify: verifyToken };
};

export type AccessVerifier = ReturnType<typeof createAccessVerifier>;
