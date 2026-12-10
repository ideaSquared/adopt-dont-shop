import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  generateReferenceToken,
  hashReferenceToken,
  issueReferenceRequest,
  REFERENCE_REQUEST_TTL_DAYS,
  REFERENCE_TOKEN_PATTERN,
} from './reference-request-tokens.js';

describe('reference request tokens', () => {
  it('generates distinct url-safe tokens of a fixed shape', () => {
    const tokens = new Set(Array.from({ length: 50 }, generateReferenceToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(REFERENCE_TOKEN_PATTERN);
    }
  });

  it('hashes to a stable SHA-256 hex that does not contain the token', () => {
    const token = generateReferenceToken();
    const hash = hashReferenceToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashReferenceToken(token)).toBe(hash);
    expect(hash).not.toContain(token);
    expect(hashReferenceToken(generateReferenceToken())).not.toBe(hash);
  });

  it('issues a request that stores only the hash and expires after the TTL', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const now = new Date('2026-07-01T10:00:00.000Z');

    const issued = await issueReferenceRequest({ query } as unknown as PoolClient, {
      applicationId: 'app-1',
      referenceId: 'ref-0',
      now,
    });

    expect(issued.expiresAt.getTime() - now.getTime()).toBe(
      REFERENCE_REQUEST_TTL_DAYS * 24 * 60 * 60 * 1000
    );
    const params = query.mock.calls[0][1] as unknown[];
    expect(params).toContain(hashReferenceToken(issued.token));
    expect(params).not.toContain(issued.token);
  });
});
