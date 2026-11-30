import { describe, expect, it } from 'vitest';

import { CreateModeratorActionRequestSchema, ModeratorActionSchema } from './schemas';

const BASE = {
  targetEntityType: 'user' as const,
  targetEntityId: 'usr-1',
  actionType: 'user_suspended' as const,
  severity: 'high' as const,
  reason: 'repeated spam',
};

describe('CreateModeratorActionRequestSchema duration', () => {
  it('reads duration as a number of days: 30 is accepted', () => {
    expect(CreateModeratorActionRequestSchema.safeParse({ ...BASE, duration: 30 }).success).toBe(
      true
    );
  });

  it('accepts no duration (permanent)', () => {
    expect(CreateModeratorActionRequestSchema.safeParse(BASE).success).toBe(true);
  });

  it('rejects a duration longer than ten years of days (not a leftover hours cap)', () => {
    expect(CreateModeratorActionRequestSchema.safeParse({ ...BASE, duration: 3651 }).success).toBe(
      false
    );
  });
});

describe('ModeratorActionSchema enforcement state', () => {
  // What the gateway really sends (moderatorActionToView): nulls for unset
  // optionals and no updatedAt.
  const FROM_GATEWAY = {
    actionId: 'act-1',
    moderatorId: 'mod-1',
    actionType: 'user_banned',
    severity: 'high',
    reason: 'repeated spam',
    description: null,
    targetEntityType: 'user',
    targetEntityId: 'usr-2',
    targetUserId: 'usr-2',
    reportId: null,
    duration: null,
    metadata: {},
    isActive: true,
    enforcementState: 'pending',
    refusalReason: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    expiresAt: null,
  };

  it('reads a pending ban as pending and in force', () => {
    const action = ModeratorActionSchema.parse(FROM_GATEWAY);
    expect(action).toMatchObject({ enforcementState: 'pending', isActive: true });
    expect(action.refusalReason).toBeUndefined();
  });

  it('reads a refused ban as refused, not in force, with its reason code', () => {
    const action = ModeratorActionSchema.parse({
      ...FROM_GATEWAY,
      isActive: false,
      enforcementState: 'refused',
      refusalReason: 'not_permitted',
    });
    expect(action).toMatchObject({
      enforcementState: 'refused',
      refusalReason: 'not_permitted',
      isActive: false,
    });
  });

  it('treats a response without the field (an older gateway) as not_applicable', () => {
    const { enforcementState: _omitted, ...older } = FROM_GATEWAY;
    expect(ModeratorActionSchema.parse(older).enforcementState).toBe('not_applicable');
  });

  it('rejects an unknown enforcement state rather than guessing', () => {
    expect(
      ModeratorActionSchema.safeParse({ ...FROM_GATEWAY, enforcementState: 'banished' }).success
    ).toBe(false);
  });
});
