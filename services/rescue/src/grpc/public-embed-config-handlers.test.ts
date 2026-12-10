import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { getPublicEmbedConfig } from './embed-settings-handlers.js';
import type { HandlerDeps } from './handlers.js';

const RESCUE_ID = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11';
const THEME = { primary: '#1A2B3C', background: '#ffffff', text: '#000000' };

// The handler answers from one query that only yields a row for a live,
// verified, embed-enabled rescue; the mock plays the database's side of that.
// Only `pool.query` is used by the handler, so the Pool and NatsConnection stand-ins are asserted
// to their full types rather than implemented.
const makeDeps = (rows: Array<Record<string, unknown>>) => {
  const query = vi.fn().mockResolvedValue({ rows });
  const deps = { pool: { query } as unknown as Pool, nats: {} as NatsConnection } as HandlerDeps;
  return { deps, query };
};

describe('getPublicEmbedConfig', () => {
  it('returns the theme of a verified rescue that has embedding on, with no sign-in', async () => {
    const { deps } = makeDeps([{ embed_theme: THEME }]);

    const res = await getPublicEmbedConfig(deps, null, { rescueId: RESCUE_ID });

    expect(res.embedTheme).toEqual(THEME);
  });

  it('returns no theme when the rescue never chose colours', async () => {
    const { deps } = makeDeps([{ embed_theme: null }]);

    const res = await getPublicEmbedConfig(deps, null, { rescueId: RESCUE_ID });

    expect(res.embedTheme).toBeUndefined();
  });

  it('answers NOT_FOUND when the rescue is unknown, unverified, deleted or has embedding off', async () => {
    const { deps } = makeDeps([]);

    await expect(getPublicEmbedConfig(deps, null, { rescueId: RESCUE_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('answers the same NOT_FOUND for an id that is not a UUID, without querying', async () => {
    const { deps, query } = makeDeps([{ embed_theme: THEME }]);

    await expect(getPublicEmbedConfig(deps, null, { rescueId: 'nope' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('gives the unknown and the not-enabled cases an identical error', async () => {
    const unknown = getPublicEmbedConfig(makeDeps([]).deps, null, { rescueId: 'nope' });
    const disabled = getPublicEmbedConfig(makeDeps([]).deps, null, { rescueId: RESCUE_ID });

    const [a, b] = await Promise.all([unknown.catch(e => e), disabled.catch(e => e)]);
    expect({ code: a.code, message: a.message }).toEqual({ code: b.code, message: b.message });
  });

  it('only ever selects verified, live, embed-enabled rescues', async () => {
    const { deps, query } = makeDeps([{ embed_theme: THEME }]);

    await getPublicEmbedConfig(deps, null, { rescueId: RESCUE_ID });

    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain("r.status = 'verified'");
    expect(sql).toContain('r.deleted_at IS NULL');
    expect(sql).toContain('s.embed_enabled');
  });
});
