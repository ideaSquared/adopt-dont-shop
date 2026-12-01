import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';

import { getEmbedSettings, updateEmbedSettings } from './embed-settings-handlers.js';
import type { HandlerDeps } from './handlers.js';

const RESCUE_ID = 'rsc-1';

const THEME = { primary: '#1A2B3C', background: '#ffffff', text: '#000000' };

const STAFF: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: ['rescues.read' as Permission, 'rescues.update' as Permission],
  rescueId: RESCUE_ID as RescueId,
};

const READ_ONLY_STAFF: Principal = {
  userId: 'usr-ro' as UserId,
  roles: ['rescue_staff'],
  permissions: ['rescues.read' as Permission],
  rescueId: RESCUE_ID as RescueId,
};

const OTHER_RESCUE_STAFF: Principal = {
  userId: 'usr-other' as UserId,
  roles: ['rescue_staff'],
  permissions: ['rescues.read' as Permission, 'rescues.update' as Permission],
  rescueId: 'rsc-2' as RescueId,
};

const ADOPTER: Principal = {
  userId: 'usr-adopter' as UserId,
  roles: ['adopter'],
  permissions: [],
};

type Row = Record<string, unknown>;

// Scripts the transaction's business queries by SQL shape. The outbox
// plumbing withTransaction runs on the same client is answered separately.
function makeMocks(opts: { rescueStatus?: string | null; settings?: Row | null }) {
  const { rescueStatus = 'verified', settings = null } = opts;
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (/event_outbox/i.test(sql) || /^(BEGIN|COMMIT|ROLLBACK)/.test(sql.trim())) {
        return { rows: [], rowCount: 0 };
      }
      if (/FROM rescue\.rescues/.test(sql)) {
        return { rows: rescueStatus === null ? [] : [{ status: rescueStatus }] };
      }
      if (/FROM rescue\.rescue_settings/.test(sql)) {
        return { rows: settings ? [settings] : [] };
      }
      if (/INSERT INTO rescue\.rescue_settings/.test(sql)) {
        writes.push({ sql, params });
        const [, enabled, theme] = params;
        return {
          rows: [
            {
              embed_enabled: enabled ?? settings?.embed_enabled ?? false,
              embed_theme: theme ? JSON.parse(theme as string) : (settings?.embed_theme ?? null),
              version: settings ? Number(settings.version) + 1 : 0,
            },
          ],
        };
      }
      return { rows: [] };
    }),
  };
  const poolQuery = vi.fn(async (sql: string) => {
    if (/event_outbox/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM rescue\.rescues/.test(sql)) {
      return { rows: rescueStatus === null ? [] : [{ rescue_id: RESCUE_ID }] };
    }
    if (/FROM rescue\.rescue_settings/.test(sql)) {
      return { rows: settings ? [settings] : [] };
    }
    return { rows: [] };
  });
  const pool = { query: poolQuery, connect: vi.fn().mockResolvedValue(client) };
  const published = vi.fn();
  const nats = { publish: published, jetstream: () => ({ publish: published }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
  };
  return { deps, client, pool, writes, published };
}

describe('getEmbedSettings', () => {
  it('reads as disabled with no theme when the rescue has no settings row', async () => {
    const m = makeMocks({ settings: null });
    const res = await getEmbedSettings(m.deps, STAFF, { rescueId: RESCUE_ID });
    expect(res.settings).toEqual({ embedEnabled: false, embedTheme: undefined });
  });

  it('returns the stored enabled flag and theme', async () => {
    const m = makeMocks({
      settings: { embed_enabled: true, embed_theme: THEME, version: 2 },
    });
    const res = await getEmbedSettings(m.deps, STAFF, { rescueId: RESCUE_ID });
    expect(res.settings).toEqual({ embedEnabled: true, embedTheme: THEME });
  });

  it('PERMISSION_DENIED for staff of another rescue', async () => {
    const m = makeMocks({});
    await expect(
      getEmbedSettings(m.deps, OTHER_RESCUE_STAFF, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('PERMISSION_DENIED for a user without rescues.read', async () => {
    const m = makeMocks({});
    await expect(getEmbedSettings(m.deps, ADOPTER, { rescueId: RESCUE_ID })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('NOT_FOUND when the rescue does not exist', async () => {
    const m = makeMocks({ rescueStatus: null });
    await expect(getEmbedSettings(m.deps, STAFF, { rescueId: RESCUE_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('INVALID_ARGUMENT without a rescue id', async () => {
    const m = makeMocks({});
    await expect(getEmbedSettings(m.deps, STAFF, { rescueId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });
});

describe('updateEmbedSettings', () => {
  let m: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    m = makeMocks({ rescueStatus: 'verified' });
  });

  it('enables embedding for a verified rescue and stores the theme', async () => {
    const res = await updateEmbedSettings(m.deps, STAFF, {
      rescueId: RESCUE_ID,
      embedEnabled: true,
      embedTheme: THEME,
    });
    expect(res.settings).toEqual({ embedEnabled: true, embedTheme: THEME });
    expect(m.writes).toHaveLength(1);
    expect(m.writes[0].params).toEqual([RESCUE_ID, true, JSON.stringify(THEME), 'usr-staff']);
  });

  it('FAILED_PRECONDITION when enabling for a rescue that is not verified', async () => {
    for (const status of ['pending', 'suspended', 'inactive', 'rejected']) {
      const unverified = makeMocks({ rescueStatus: status });
      await expect(
        updateEmbedSettings(unverified.deps, STAFF, { rescueId: RESCUE_ID, embedEnabled: true })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(unverified.writes).toHaveLength(0);
      expect(unverified.published).not.toHaveBeenCalled();
    }
  });

  it('still lets an unverified rescue switch embedding off and set colours', async () => {
    const unverified = makeMocks({ rescueStatus: 'suspended' });
    const res = await updateEmbedSettings(unverified.deps, STAFF, {
      rescueId: RESCUE_ID,
      embedEnabled: false,
      embedTheme: THEME,
    });
    expect(res.settings).toEqual({ embedEnabled: false, embedTheme: THEME });
  });

  it('only changes the fields supplied', async () => {
    const existing = makeMocks({
      settings: { embed_enabled: true, embed_theme: THEME, version: 3 },
    });
    const res = await updateEmbedSettings(existing.deps, STAFF, {
      rescueId: RESCUE_ID,
      embedEnabled: false,
    });
    expect(res.settings).toEqual({ embedEnabled: false, embedTheme: THEME });
    expect(existing.writes[0].params[2]).toBeNull();
  });

  it.each([
    ['named colour', 'red'],
    ['3-digit hex', '#fff'],
    ['8-digit hex', '#11223344'],
    ['missing hash', '112233'],
    ['non-hex digits', '#12345G'],
    ['trailing newline', '#112233\n'],
    ['css function', 'rgb(0,0,0)'],
    ['css injection', '#112233;}body{display:none'],
    ['empty', ''],
  ])('INVALID_ARGUMENT for a %s colour, without touching the database', async (_label, bad) => {
    for (const key of ['primary', 'background', 'text'] as const) {
      const fresh = makeMocks({ rescueStatus: 'verified' });
      await expect(
        updateEmbedSettings(fresh.deps, STAFF, {
          rescueId: RESCUE_ID,
          embedTheme: { ...THEME, [key]: bad },
        })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(fresh.pool.connect).not.toHaveBeenCalled();
      expect(fresh.writes).toHaveLength(0);
    }
  });

  it('INVALID_ARGUMENT when neither field is supplied', async () => {
    await expect(updateEmbedSettings(m.deps, STAFF, { rescueId: RESCUE_ID })).rejects.toMatchObject(
      { code: 'INVALID_ARGUMENT' }
    );
  });

  it('INVALID_ARGUMENT without a rescue id', async () => {
    await expect(
      updateEmbedSettings(m.deps, STAFF, { rescueId: '', embedEnabled: false })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('PERMISSION_DENIED for staff who can only read settings', async () => {
    await expect(
      updateEmbedSettings(m.deps, READ_ONLY_STAFF, { rescueId: RESCUE_ID, embedEnabled: true })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(m.writes).toHaveLength(0);
  });

  it('PERMISSION_DENIED for staff of a different rescue', async () => {
    await expect(
      updateEmbedSettings(m.deps, OTHER_RESCUE_STAFF, {
        rescueId: RESCUE_ID,
        embedEnabled: true,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(m.writes).toHaveLength(0);
  });

  it('PERMISSION_DENIED for an adopter, before validating the body', async () => {
    await expect(
      updateEmbedSettings(m.deps, ADOPTER, {
        rescueId: RESCUE_ID,
        embedTheme: { ...THEME, primary: 'red' },
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('NOT_FOUND when the rescue does not exist', async () => {
    const missing = makeMocks({ rescueStatus: null });
    await expect(
      updateEmbedSettings(missing.deps, STAFF, { rescueId: RESCUE_ID, embedEnabled: false })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(missing.writes).toHaveLength(0);
  });

  it('publishes a rescue.actionTaken audit event with before and after, on commit', async () => {
    const existing = makeMocks({
      settings: { embed_enabled: false, embed_theme: null, version: 0 },
    });
    await updateEmbedSettings(existing.deps, STAFF, {
      rescueId: RESCUE_ID,
      embedEnabled: true,
      embedTheme: THEME,
    });

    expect(existing.published).toHaveBeenCalledTimes(1);
    const [subject, data] = existing.published.mock.calls[0] as [string, Uint8Array];
    expect(subject).toBe('rescue.actionTaken');
    const envelope = JSON.parse(new TextDecoder().decode(data)) as {
      payload?: Record<string, unknown>;
    } & Record<string, unknown>;
    const audit = (envelope.payload ?? envelope) as Record<string, unknown>;
    expect(audit).toMatchObject({
      service: 'service.rescue',
      aggregateType: 'rescue',
      aggregateId: RESCUE_ID,
      actorUserId: 'usr-staff',
      action: 'update',
      outcome: 'success',
      payload: {
        setting: 'embed',
        before: { embedEnabled: false },
        after: { embedEnabled: true, embedTheme: THEME },
      },
    });
  });

  it('publishes nothing when the write is refused', async () => {
    const unverified = makeMocks({ rescueStatus: 'pending' });
    await expect(
      updateEmbedSettings(unverified.deps, STAFF, { rescueId: RESCUE_ID, embedEnabled: true })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(unverified.published).not.toHaveBeenCalled();
  });
});
