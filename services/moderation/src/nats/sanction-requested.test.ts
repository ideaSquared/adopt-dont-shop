import type { NatsConnection } from 'nats';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { HandlerDeps } from '../grpc/adapter.js';
import type { AuthClient } from '../grpc/auth-client.js';

// An in-memory stand-in for the moderation schema: just the three things the
// subscriber touches. Keeps the tests on behaviour (what ends up applied,
// recorded and acknowledged), not on SQL text.
type ActionRow = {
  reason: string;
  is_active: boolean;
  internal_notes: string | null;
  enforcement_state: string;
  enforcement_refusal_reason: string | null;
};
const pendingAction = (overrides: Partial<ActionRow> = {}): ActionRow => ({
  reason: 'Repeated scams',
  is_active: true,
  internal_notes: null,
  enforcement_state: 'pending',
  enforcement_refusal_reason: null,
  ...overrides,
});
const state = {
  actions: new Map<string, ActionRow>(),
  processed: new Set<string>(),
  published: [] as Array<{ type: string; id: string; payload: Record<string, unknown> }>,
};

type Handler = (event: unknown) => Promise<void> | void;
const captured: Array<{ subject: string; durable: string; handler: Handler }> = [];

const query = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes('FROM processed_events')) {
    return { rows: state.processed.has(String(params[1])) ? [{ one: 1 }] : [] };
  }
  if (sql.includes('FROM moderator_actions')) {
    const row = state.actions.get(String(params[0]));
    return { rows: row ? [row] : [] };
  }
  if (sql.includes('UPDATE moderator_actions')) {
    const row = state.actions.get(String(params[0]));
    if (row === undefined) {
      return { rows: [] };
    }
    // Acceptance carries only the action id; a refusal also carries the
    // machine-readable reason and the note.
    if (params.length === 1) {
      row.enforcement_state = 'applied';
      return { rows: [] };
    }
    row.is_active = false;
    row.enforcement_state = 'refused';
    row.enforcement_refusal_reason = String(params[1]);
    row.internal_notes = String(params[2]);
    return { rows: [] };
  }
  throw new Error(`unexpected query: ${sql}`);
});

vi.mock('@adopt-dont-shop/events', () => ({
  subscribe: vi.fn(
    (_nats: unknown, opts: { subject: string; durable: string }, handler: Handler) => {
      captured.push({ subject: opts.subject, durable: opts.durable, handler });
      return { drain: vi.fn() };
    }
  ),
  claimEvent: vi.fn(async (_conn: unknown, _consumer: string, eventId: string) => {
    if (state.processed.has(eventId)) {
      return false;
    }
    state.processed.add(eventId);
    return true;
  }),
  withTransaction: async (
    _deps: unknown,
    fn: (scope: {
      client: { query: typeof query };
      publish: (e: { type: string; id: string; payload: Record<string, unknown> }) => void;
    }) => Promise<unknown>
  ) => fn({ client: { query }, publish: e => state.published.push(e) }),
}));

const { registerSanctionSubscriber, SANCTION_REQUESTED } = await import('./sanction-requested.js');

const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as Parameters<typeof registerSanctionSubscriber>[0]['logger'];

const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;

const makeAuth = (applyUserSanction = vi.fn().mockResolvedValue(undefined)) => ({
  applyUserSanction,
  close: vi.fn(),
});

const register = (auth: AuthClient): Handler => {
  registerSanctionSubscriber({ nats: {} as NatsConnection, deps, authClient: auth, logger });
  const entry = captured.find(c => c.subject === SANCTION_REQUESTED);
  if (!entry) {
    throw new Error('subscriber not registered');
  }
  return entry.handler;
};

const BAN_EVENT = {
  actionId: 'act-1',
  userId: 'usr-2',
  kind: 'ban',
  actorUserId: 'mod-1',
};

describe('moderation.sanctionRequested subscriber', () => {
  beforeEach(() => {
    captured.length = 0;
    state.actions.clear();
    state.processed.clear();
    state.published.length = 0;
    query.mockClear();
    vi.mocked(logger.error).mockClear();
    state.actions.set('act-1', pendingAction());
  });

  it('binds a durable named for the service and subject', () => {
    register(makeAuth());
    expect(captured[0]?.durable).toBe('moderation-workers-moderation-sanctionRequested');
  });

  it('applies a ban through auth as the human moderator, with the reason from the action row', async () => {
    const auth = makeAuth();
    await register(auth)(BAN_EVENT);
    expect(auth.applyUserSanction).toHaveBeenCalledWith({
      userId: 'usr-2',
      kind: 'ban',
      reason: 'Repeated scams',
      actorUserId: 'mod-1',
      expiresAt: undefined,
    });
  });

  it('applies a suspension with its expiry', async () => {
    const auth = makeAuth();
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    await register(auth)({ ...BAN_EVENT, kind: 'suspend', expiresAt });
    expect(auth.applyUserSanction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'suspend', expiresAt })
    );
  });

  it('marks the action applied once auth has accepted the sanction', async () => {
    await register(makeAuth())(BAN_EVENT);
    expect(state.actions.get('act-1')).toMatchObject({
      enforcement_state: 'applied',
      enforcement_refusal_reason: null,
      is_active: true,
    });
  });

  it('does not apply the sanction a second time when the event is redelivered', async () => {
    const auth = makeAuth();
    const handler = register(auth);
    await handler(BAN_EVENT);
    await handler(BAN_EVENT);
    expect(auth.applyUserSanction).toHaveBeenCalledTimes(1);
  });

  it('retries after a transient auth failure and applies exactly once overall', async () => {
    const applyUserSanction = vi
      .fn()
      .mockRejectedValueOnce({ code: 14, message: 'unavailable' })
      .mockResolvedValue(undefined);
    const handler = register(makeAuth(applyUserSanction));
    // The first attempt throws so the consumer naks it for redelivery.
    await expect(handler(BAN_EVENT)).rejects.toMatchObject({ code: 14 });
    await handler(BAN_EVENT);
    await handler(BAN_EVENT);
    expect(applyUserSanction).toHaveBeenCalledTimes(2);
    expect(state.actions.get('act-1')?.is_active).toBe(true);
    expect(state.actions.get('act-1')?.enforcement_state).toBe('applied');
  });

  it.each([
    ['UNAVAILABLE', 14],
    ['DEADLINE_EXCEEDED', 4],
    ['UNAUTHENTICATED', 16],
    ['INTERNAL', 13],
  ])('lets %s propagate so the consumer retries and dead-letters it', async (_name, code) => {
    const auth = makeAuth(vi.fn().mockRejectedValue({ code, message: 'boom' }));
    await expect(register(auth)(BAN_EVENT)).rejects.toMatchObject({ code });
    expect(state.actions.get('act-1')?.is_active).toBe(true);
    // Still unanswered, so still pending: never reported as applied or refused.
    expect(state.actions.get('act-1')?.enforcement_state).toBe('pending');
    expect(state.processed.size).toBe(0);
  });

  it.each([
    ['PERMISSION_DENIED', 7, 'not_permitted'],
    ['NOT_FOUND', 5, 'target_not_found'],
    ['INVALID_ARGUMENT', 3, 'invalid_request'],
    ['FAILED_PRECONDITION', 9, 'target_state_conflict'],
  ])(
    'marks a permanent %s rejection as refused with a stable reason code',
    async (_name, code, reason) => {
      const auth = makeAuth(vi.fn().mockRejectedValue({ code, message: 'free text that varies' }));
      await register(auth)(BAN_EVENT);
      expect(state.actions.get('act-1')).toMatchObject({
        enforcement_state: 'refused',
        enforcement_refusal_reason: reason,
        is_active: false,
      });
    }
  );

  it.each([
    ['PERMISSION_DENIED', 7],
    ['NOT_FOUND', 5],
    ['INVALID_ARGUMENT', 3],
    ['FAILED_PRECONDITION', 9],
  ])(
    'records a permanent %s rejection on the action, audits it and stops retrying',
    async (_name, code) => {
      const auth = makeAuth(vi.fn().mockRejectedValue({ code, message: 'refused' }));
      const handler = register(auth);
      await expect(handler(BAN_EVENT)).resolves.toBeUndefined();

      const row = state.actions.get('act-1');
      expect(row?.is_active).toBe(false);
      expect(row?.internal_notes).toContain('not applied');

      const audit = state.published.find(e => e.type === 'moderation.actionTaken');
      expect(audit?.payload).toMatchObject({
        aggregateId: 'act-1',
        action: 'sanction_rejected',
        outcome: 'failure',
        actorUserId: 'mod-1',
      });
      expect(logger.error).toHaveBeenCalled();

      // A redelivery of the same event is a no-op: no second auth call.
      await handler(BAN_EVENT);
      expect(auth.applyUserSanction).toHaveBeenCalledTimes(1);
    }
  );

  it('does not log the free-text reason or the auth error message', async () => {
    const auth = makeAuth(vi.fn().mockRejectedValue({ code: 7, message: 'secret detail' }));
    await register(auth)(BAN_EVENT);
    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
    expect(logged).not.toContain('Repeated scams');
    expect(logged).not.toContain('secret detail');
  });

  it('skips a sanction whose action has since been deactivated', async () => {
    state.actions.set('act-1', pendingAction({ reason: 'x', is_active: false }));
    const auth = makeAuth();
    await register(auth)(BAN_EVENT);
    expect(auth.applyUserSanction).not.toHaveBeenCalled();
  });

  it('ignores an event whose action row does not exist, without calling auth', async () => {
    state.actions.clear();
    const auth = makeAuth();
    await expect(register(auth)(BAN_EVENT)).resolves.toBeUndefined();
    expect(auth.applyUserSanction).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });

  it.each([
    ['not an object', 'nope'],
    ['missing actionId', { ...BAN_EVENT, actionId: undefined }],
    ['missing userId', { ...BAN_EVENT, userId: undefined }],
    ['unknown kind', { ...BAN_EVENT, kind: 'warn' }],
    ['missing actor', { ...BAN_EVENT, actorUserId: undefined }],
  ])('ignores a malformed event (%s) rather than retrying it forever', async (_label, event) => {
    const auth = makeAuth();
    await expect(register(auth)(event)).resolves.toBeUndefined();
    expect(auth.applyUserSanction).not.toHaveBeenCalled();
  });
});
