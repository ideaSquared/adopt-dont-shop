import { describe, expect, it, vi } from 'vitest';

import {
  ModerationV1,
  type AddEvidenceRequest,
  type ListModeratorActionsRequest,
  type LogModeratorActionRequest,
} from '@adopt-dont-shop/proto';

import { addEvidence, listModeratorActions, logModeratorAction } from './action-handlers.js';
import { HandlerError, type HandlerDeps } from './adapter.js';
import { encodeCursor } from './cursor.js';

function makePrincipal(
  overrides: Partial<{ userId: string; permissions: string[]; roles: string[] }> = {}
) {
  return {
    userId: overrides.userId ?? 'mod-1',
    roles: overrides.roles ?? ['moderator'],
    permissions: overrides.permissions ?? ['moderation.actions.manage'],
    rescueId: undefined,
  } as unknown as Parameters<typeof addEvidence>[1];
}

function makeDeps(steps: Array<unknown>): {
  deps: HandlerDeps;
  query: ReturnType<typeof vi.fn>;
} {
  const queryMock = vi.fn();
  for (const step of steps) {
    queryMock.mockResolvedValueOnce(step);
  }
  const pool = { query: queryMock } as unknown as HandlerDeps['pool'];
  const deps: HandlerDeps = { pool, nats: {} } as unknown as HandlerDeps;
  return { deps, query: queryMock };
}

vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: ReturnType<typeof vi.fn> } },
      fn: (scope: {
        client: { query: ReturnType<typeof vi.fn> };
        publish: ReturnType<typeof vi.fn>;
      }) => Promise<unknown>
    ) => {
      const publish = vi.fn();
      const client = { query: deps.pool.query };
      const result = await fn({ client, publish });
      (deps as { _publish?: ReturnType<typeof vi.fn> })._publish = publish;
      return result;
    },
  };
});

function actionRow(overrides: Record<string, unknown> = {}) {
  return {
    action_id: 'act-1',
    moderator_id: 'mod-1',
    report_id: 'rpt-1',
    target_entity_type: 'user',
    target_entity_id: 'usr-2',
    target_user_id: 'usr-2',
    action_type: 'warning_issued',
    severity: 'medium',
    reason: 'First infraction',
    description: null,
    metadata: {},
    duration: null,
    expires_at: null,
    is_active: true,
    acknowledged_at: null,
    enforcement_state: 'not_applicable',
    enforcement_refusal_reason: null,
    created_at: new Date('2026-06-01T12:00:00.000Z'),
    updated_at: new Date('2026-06-01T12:00:00.000Z'),
    ...overrides,
  };
}

function evidenceRow(overrides: Record<string, unknown> = {}) {
  return {
    evidence_id: 'ev-1',
    parent_type: 'report',
    parent_id: 'rpt-1',
    type: 'screenshot',
    content: 's3://x/abc.png',
    description: null,
    uploaded_at: new Date('2026-06-01T12:30:00.000Z'),
    ...overrides,
  };
}

const VALID_LOG_REQ: LogModeratorActionRequest = {
  targetEntityType: ModerationV1.ReportEntityType.REPORT_ENTITY_TYPE_USER,
  targetEntityId: 'usr-2',
  actionType: ModerationV1.ModeratorActionType.MODERATOR_ACTION_TYPE_WARNING_ISSUED,
  severity: ModerationV1.Severity.SEVERITY_MEDIUM,
  reason: 'First infraction',
};

describe('logModeratorAction', () => {
  it('throws PERMISSION_DENIED without moderation.actions.manage', async () => {
    const { deps } = makeDeps([]);
    await expect(
      logModeratorAction(deps, makePrincipal({ permissions: [] }), VALID_LOG_REQ)
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it.each([
    ['targetEntityId', { ...VALID_LOG_REQ, targetEntityId: '' }],
    ['reason', { ...VALID_LOG_REQ, reason: '' }],
    [
      'actionType',
      {
        ...VALID_LOG_REQ,
        actionType: ModerationV1.ModeratorActionType.MODERATOR_ACTION_TYPE_UNSPECIFIED,
      },
    ],
    ['severity', { ...VALID_LOG_REQ, severity: ModerationV1.Severity.SEVERITY_UNSPECIFIED }],
  ])('throws INVALID_ARGUMENT on missing %s', async (_field, req) => {
    const { deps } = makeDeps([]);
    await expect(
      logModeratorAction(deps, makePrincipal(), req as LogModeratorActionRequest)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('inserts an action with NULL expires_at when no duration (permanent)', async () => {
    const { deps, query } = makeDeps([{ rows: [actionRow()] }]);
    await logModeratorAction(deps, makePrincipal(), VALID_LOG_REQ);
    // expires_at param is index 12 (0-based) in the INSERT.
    expect(query.mock.calls[0][1][12]).toBeNull();
  });

  it('derives expires_at from a duration in days', async () => {
    const { deps, query } = makeDeps([{ rows: [actionRow({ duration: 7 })] }]);
    await logModeratorAction(deps, makePrincipal(), { ...VALID_LOG_REQ, duration: 7 });
    expect(query.mock.calls[0][1][12]).not.toBeNull();
  });

  it('stores an absolute expires_at the given number of days from now', async () => {
    const { deps, query } = makeDeps([{ rows: [actionRow({ duration: 30 })] }]);
    const before = Date.now();
    await logModeratorAction(deps, makePrincipal(), { ...VALID_LOG_REQ, duration: 30 });
    const stored = new Date(query.mock.calls[0][1][12] as string).getTime();
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    expect(stored).toBeGreaterThanOrEqual(before + thirtyDays);
    expect(stored).toBeLessThanOrEqual(Date.now() + thirtyDays);
  });

  it('also queues moderation.actionTaken for the audit log, with actor, target, action and duration', async () => {
    const { deps } = makeDeps([{ rows: [actionRow({ duration: 7 })] }]);
    await logModeratorAction(deps, makePrincipal(), { ...VALID_LOG_REQ, duration: 7 });
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    const types = publish.mock.calls.map(c => c[0].type);
    expect(types).toContain('moderation.actionTaken');
    const audit = publish.mock.calls.map(c => c[0]).find(e => e.type === 'moderation.actionTaken');
    expect(audit.payload).toMatchObject({
      service: 'service.moderation',
      subject: 'moderation.actionTaken',
      aggregateType: 'moderator_action',
      actorUserId: expect.any(String),
      outcome: 'success',
      payload: { duration: 7 },
    });
  });

  it('publishes moderation.actionLogged', async () => {
    const { deps } = makeDeps([{ rows: [actionRow()] }]);
    await logModeratorAction(deps, makePrincipal(), VALID_LOG_REQ);
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    expect(publish.mock.calls[0][0]).toMatchObject({ type: 'moderation.actionLogged' });
  });
});

describe('logModeratorAction - user sanctions are requested through the outbox', () => {
  const SUSPEND_REQ: LogModeratorActionRequest = {
    ...VALID_LOG_REQ,
    actionType: ModerationV1.ModeratorActionType.MODERATOR_ACTION_TYPE_USER_SUSPENDED,
    targetUserId: 'usr-2',
  };
  const BAN_REQ: LogModeratorActionRequest = {
    ...VALID_LOG_REQ,
    actionType: ModerationV1.ModeratorActionType.MODERATOR_ACTION_TYPE_USER_BANNED,
    targetUserId: 'usr-2',
  };
  // Action management alone is not enough to suspend or ban: the human also
  // needs moderation.users.sanction.
  const SANCTIONER = makePrincipal({
    permissions: ['moderation.actions.manage', 'moderation.users.sanction'],
  });
  const publishedOf = (deps: HandlerDeps) =>
    (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!.mock.calls.map(
      c => c[0] as { type: string; id: string; payload: Record<string, unknown> }
    );

  it('stages a sanctionRequested event for a ban, in the same transaction as the action row', async () => {
    const { deps } = makeDeps([
      { rows: [actionRow({ action_id: 'act-9', action_type: 'user_banned' })] },
    ]);
    await logModeratorAction(deps, SANCTIONER, BAN_REQ);
    const requested = publishedOf(deps).find(e => e.type === 'moderation.sanctionRequested');
    expect(requested).toBeDefined();
    expect(requested?.payload).toMatchObject({
      userId: 'usr-2',
      kind: 'ban',
      actorUserId: SANCTIONER.userId,
    });
    expect(requested?.payload.expiresAt).toBeUndefined();
    // The id is derived from the action so a retried publish is deduplicated.
    expect(requested?.id).toBe(`moderation.sanctionRequested.${requested?.payload.actionId}`);
  });

  it('carries the suspension expiry as an ISO timestamp', async () => {
    const { deps } = makeDeps([
      { rows: [actionRow({ action_type: 'user_suspended', duration: 7 })] },
    ]);
    const before = Date.now();
    await logModeratorAction(deps, SANCTIONER, { ...SUSPEND_REQ, duration: 7 });
    const requested = publishedOf(deps).find(e => e.type === 'moderation.sanctionRequested');
    expect(requested?.payload.kind).toBe('suspend');
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const expiresAt = new Date(String(requested?.payload.expiresAt)).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + sevenDays);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + sevenDays);
  });

  it('does not put the free-text reason in the event; the subscriber reads it from the action row', async () => {
    const { deps } = makeDeps([{ rows: [actionRow({ action_type: 'user_banned' })] }]);
    await logModeratorAction(deps, SANCTIONER, BAN_REQ);
    const requested = publishedOf(deps).find(e => e.type === 'moderation.sanctionRequested');
    expect(requested?.payload).not.toHaveProperty('reason');
  });

  it('still records the action and its audit event alongside the request', async () => {
    const { deps } = makeDeps([{ rows: [actionRow({ action_type: 'user_banned' })] }]);
    await logModeratorAction(deps, SANCTIONER, BAN_REQ);
    expect(publishedOf(deps).map(e => e.type)).toEqual(
      expect.arrayContaining([
        'moderation.actionLogged',
        'moderation.actionTaken',
        'moderation.sanctionRequested',
      ])
    );
  });

  it.each([
    ['suspension', SUSPEND_REQ],
    ['ban', BAN_REQ],
  ])(
    'refuses a %s from someone who can manage actions but not sanction users',
    async (_label, req) => {
      const { deps, query } = makeDeps([]);
      await expect(logModeratorAction(deps, makePrincipal(), req)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(query).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['ban', BAN_REQ, 'user_banned'],
    ['suspension', SUSPEND_REQ, 'user_suspended'],
  ])('records a %s as pending until auth has applied it', async (_label, req, actionType) => {
    const { deps, query } = makeDeps([
      { rows: [actionRow({ action_type: actionType, enforcement_state: 'pending' })] },
    ]);
    const res = await logModeratorAction(deps, SANCTIONER, req);
    expect(query.mock.calls[0][1]).toContain('pending');
    expect(res.action?.enforcementState).toBe(
      ModerationV1.EnforcementState.ENFORCEMENT_STATE_PENDING
    );
  });

  it('records other action types as not applicable (they are not enforced asynchronously)', async () => {
    const { deps, query } = makeDeps([{ rows: [actionRow()] }]);
    const res = await logModeratorAction(deps, makePrincipal(), VALID_LOG_REQ);
    expect(query.mock.calls[0][1]).toContain('not_applicable');
    expect(res.action?.enforcementState).toBe(
      ModerationV1.EnforcementState.ENFORCEMENT_STATE_UNSPECIFIED
    );
  });

  it('stages no sanction request for other action types', async () => {
    const { deps } = makeDeps([{ rows: [actionRow()] }]);
    await logModeratorAction(deps, SANCTIONER, VALID_LOG_REQ);
    expect(publishedOf(deps).map(e => e.type)).not.toContain('moderation.sanctionRequested');
  });

  it.each([
    ['suspension', SUSPEND_REQ],
    ['ban', BAN_REQ],
  ])('rejects a %s with no target user before touching the database', async (_label, req) => {
    const { deps, query } = makeDeps([]);
    await expect(
      logModeratorAction(deps, SANCTIONER, { ...req, targetUserId: undefined })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('listModeratorActions', () => {
  it('throws PERMISSION_DENIED without moderation.actions.manage', async () => {
    const { deps } = makeDeps([]);
    await expect(
      listModeratorActions(
        deps,
        makePrincipal({ permissions: [] }),
        {} as ListModeratorActionsRequest
      )
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('filters by target_user / report / action_type', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    await listModeratorActions(deps, makePrincipal(), {
      targetUserId: 'usr-2',
      reportId: 'rpt-1',
      actionType: ModerationV1.ModeratorActionType.MODERATOR_ACTION_TYPE_USER_BANNED,
    } as ListModeratorActionsRequest);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('target_user_id = $1');
    expect(sql).toContain('report_id = $2');
    expect(sql).toContain('action_type = $3');
  });

  it('emits nextCursor when more rows than limit', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) =>
      actionRow({ action_id: `a-${i}`, created_at: new Date(2026, 5, 1, 12, 0, 0, i) })
    );
    const { deps } = makeDeps([{ rows: eleven }]);
    const res = await listModeratorActions(deps, makePrincipal(), {
      limit: 10,
    } as ListModeratorActionsRequest);
    expect(res.actions).toHaveLength(10);
    expect(res.nextCursor).toBeDefined();
  });

  it('decodes a cursor into the WHERE clause', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    const cursor = encodeCursor({ createdAt: '2026-06-01T12:00:00.000Z', id: 'a-x' });
    await listModeratorActions(deps, makePrincipal(), { cursor } as ListModeratorActionsRequest);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('created_at <');
    expect(sql).toContain('action_id <');
  });

  it('active_only narrows to in-force actions (is_active + unexpired)', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    await listModeratorActions(deps, makePrincipal(), {
      activeOnly: true,
    } as ListModeratorActionsRequest);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('is_active = true');
    expect(sql).toContain('expires_at IS NULL OR expires_at > now()');
  });

  it('filters by enforcement state, so refused sanctions can be listed', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    await listModeratorActions(deps, makePrincipal(), {
      targetUserId: 'usr-2',
      enforcementState: ModerationV1.EnforcementState.ENFORCEMENT_STATE_REFUSED,
    } as ListModeratorActionsRequest);
    const sql = query.mock.calls[0][0] as string;
    const params = query.mock.calls[0][1] as unknown[];
    expect(sql).toContain('enforcement_state = $2');
    expect(params[1]).toBe('refused');
  });

  it('does not filter on enforcement state when it is unspecified', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    await listModeratorActions(deps, makePrincipal(), {
      enforcementState: ModerationV1.EnforcementState.ENFORCEMENT_STATE_UNSPECIFIED,
    } as ListModeratorActionsRequest);
    expect(query.mock.calls[0][0] as string).not.toContain('enforcement_state =');
  });

  it('omits the active filter when active_only is not set', async () => {
    const { deps, query } = makeDeps([{ rows: [] }]);
    await listModeratorActions(deps, makePrincipal(), {} as ListModeratorActionsRequest);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).not.toContain('is_active = true');
  });

  it('offset mode (page set) returns an OFFSET page + real total via COUNT(*)', async () => {
    const { deps, query } = makeDeps([
      { rows: [actionRow()] }, // page query
      { rows: [{ total: '7' }] }, // count query
    ]);
    const res = await listModeratorActions(deps, makePrincipal(), {
      page: 2,
      limit: 10,
    } as ListModeratorActionsRequest);
    const pageSql = query.mock.calls[0][0] as string;
    expect(pageSql).toContain('LIMIT $1 OFFSET $2');
    expect(query.mock.calls[0][1]).toEqual([10, 10]);
    expect(query.mock.calls[1][0] as string).toContain('COUNT(*)');
    expect((res as { total?: number }).total).toBe(7);
    expect(res.nextCursor).toBeUndefined();
    expect(res.actions).toHaveLength(1);
  });

  it('offset mode applies filters to BOTH the page and count queries', async () => {
    const { deps, query } = makeDeps([
      { rows: [] }, // page query
      { rows: [{ total: '0' }] }, // count query
    ]);
    await listModeratorActions(deps, makePrincipal(), {
      targetUserId: 'usr-2',
      page: 1,
      limit: 10,
    } as ListModeratorActionsRequest);
    expect(query.mock.calls[0][0] as string).toContain('target_user_id = $1');
    expect(query.mock.calls[1][0] as string).toContain('target_user_id = $1');
    expect((query.mock.calls[1][1] as unknown[])[0]).toBe('usr-2');
  });
});

describe('addEvidence', () => {
  it('throws PERMISSION_DENIED without moderation.actions.manage', async () => {
    const { deps } = makeDeps([]);
    await expect(
      addEvidence(deps, makePrincipal({ permissions: [] }), {
        parentType: ModerationV1.EvidenceParentType.EVIDENCE_PARENT_TYPE_REPORT,
        parentId: 'rpt-1',
        type: ModerationV1.EvidenceType.EVIDENCE_TYPE_SCREENSHOT,
        content: 's3://x',
      } as AddEvidenceRequest)
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it.each([
    [
      'parentId',
      {
        parentType: ModerationV1.EvidenceParentType.EVIDENCE_PARENT_TYPE_REPORT,
        parentId: '',
        type: ModerationV1.EvidenceType.EVIDENCE_TYPE_SCREENSHOT,
        content: 's3://x',
      },
    ],
    [
      'content',
      {
        parentType: ModerationV1.EvidenceParentType.EVIDENCE_PARENT_TYPE_REPORT,
        parentId: 'rpt-1',
        type: ModerationV1.EvidenceType.EVIDENCE_TYPE_SCREENSHOT,
        content: '',
      },
    ],
    [
      'parentType',
      {
        parentType: ModerationV1.EvidenceParentType.EVIDENCE_PARENT_TYPE_UNSPECIFIED,
        parentId: 'rpt-1',
        type: ModerationV1.EvidenceType.EVIDENCE_TYPE_SCREENSHOT,
        content: 's3://x',
      },
    ],
  ])('throws INVALID_ARGUMENT on missing %s', async (_field, req) => {
    const { deps } = makeDeps([]);
    await expect(
      addEvidence(deps, makePrincipal(), req as AddEvidenceRequest)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('inserts evidence + publishes moderation.evidenceAdded', async () => {
    const { deps } = makeDeps([{ rows: [evidenceRow()] }]);
    const res = await addEvidence(deps, makePrincipal(), {
      parentType: ModerationV1.EvidenceParentType.EVIDENCE_PARENT_TYPE_REPORT,
      parentId: 'rpt-1',
      type: ModerationV1.EvidenceType.EVIDENCE_TYPE_SCREENSHOT,
      content: 's3://x/abc.png',
    });
    expect(res.evidence?.evidenceId).toBe('ev-1');
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    expect(publish.mock.calls[0][0]).toMatchObject({ type: 'moderation.evidenceAdded' });
  });
});
