// Applies a moderator's suspend/ban to the account after the moderation
// transaction has committed.
//
// logModeratorAction writes the moderator_actions row and stages
// `moderation.sanctionRequested` in the transactional outbox in ONE local
// transaction. This subscriber consumes the event and calls auth's
// ApplyUserSanction, so no cross-service write ever happens while a moderation
// transaction holds a connection, and a committed action can never be left
// unenforced: the outbox relay and JetStream redeliver until auth accepts or
// rejects it for good.
//
// Not an audit event: the forensic record of the moderator's decision is
// `moderation.actionTaken`, and auth records its own `auth.actionTaken` when
// the sanction lands. This is a command-style event for one consumer.
//
// Delivery is at least once, so the effect is made safe to repeat:
//   - the event id is derived from the action id, and a `processed_events`
//     row is written once auth has accepted (or permanently refused) it, so a
//     redelivery after that point is skipped;
//   - a crash between auth accepting and the claim being written repeats the
//     call, which is harmless: a ban is idempotent, and a suspension keeps the
//     later of the current and requested end (auth never shortens one);
//   - an action that was deactivated in the meantime is not applied.
//
// Failures:
//   - transient (UNAVAILABLE, DEADLINE_EXCEEDED, UNAUTHENTICATED, INTERNAL, ...):
//     rethrown, so `subscribe` naks with backoff and, after MAX_DELIVER
//     attempts, parks the message in the dead-letter stream.
//   - permanent (INVALID_ARGUMENT, PERMISSION_DENIED, NOT_FOUND,
//     FAILED_PRECONDITION: e.g. the target is an admin, was deleted, or is
//     already banned): retrying cannot help, so the action is marked inactive
//     with a note, a failed `moderation.actionTaken` is audited, an error is
//     logged by id, and the event is acknowledged.

import { randomUUID } from 'node:crypto';

import { status } from '@grpc/grpc-js';
import type { NatsConnection } from 'nats';

import { claimEvent, subscribe, withTransaction } from '@adopt-dont-shop/events';
import type { BaseLogger } from '@adopt-dont-shop/observability';

import type { HandlerDeps } from '../grpc/adapter.js';
import type { AuthClient } from '../grpc/auth-client.js';

import type { SanctionRequestedEvent } from './event-types.js';

export const SANCTION_REQUESTED = 'moderation.sanctionRequested';

const CONSUMER = 'moderation-workers-moderation-sanctionRequested';

// Auth refused the request for a reason a retry cannot change.
const PERMANENT_CODES: ReadonlySet<number> = new Set([
  status.INVALID_ARGUMENT,
  status.PERMISSION_DENIED,
  status.NOT_FOUND,
  status.FAILED_PRECONDITION,
]);

export type RegisterSanctionSubscriberOptions = {
  nats: NatsConnection;
  deps: HandlerDeps;
  authClient: AuthClient;
  logger: BaseLogger;
};

type ActionRow = { reason: string; is_active: boolean };

// Type predicate, not an assertion: it narrows only after the runtime check.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

// moderation has no zod dependency and sibling subscribers parse by hand, so
// this follows the same defensive field checks (see the event-driven skill).
const parseEvent = (payload: unknown): SanctionRequestedEvent | null => {
  if (!isRecord(payload)) {
    return null;
  }
  const { actionId, userId, kind, actorUserId, expiresAt } = payload;
  if (
    typeof actionId !== 'string' ||
    typeof userId !== 'string' ||
    typeof actorUserId !== 'string' ||
    (kind !== 'ban' && kind !== 'suspend')
  ) {
    return null;
  }
  return {
    actionId,
    userId,
    kind,
    actorUserId,
    ...(typeof expiresAt === 'string' ? { expiresAt } : {}),
  };
};

const grpcCode = (err: unknown): number | undefined =>
  isRecord(err) && typeof err.code === 'number' ? err.code : undefined;

export const applySanctionRequest = async (
  deps: HandlerDeps,
  authClient: AuthClient,
  logger: BaseLogger,
  payload: unknown
): Promise<void> => {
  const event = parseEvent(payload);
  if (event === null) {
    // A producer that predates a field, or a corrupt message: it can never
    // succeed, so drop it loudly instead of retrying it into the dead-letter queue.
    logger.error('sanction request ignored: malformed payload', { subject: SANCTION_REQUESTED });
    return;
  }
  const eventId = `${SANCTION_REQUESTED}.${event.actionId}`;

  const done = await deps.pool.query(
    'SELECT 1 FROM processed_events WHERE consumer = $1 AND event_id = $2',
    [CONSUMER, eventId]
  );
  if (done.rows.length > 0) {
    return;
  }

  const found = await deps.pool.query<ActionRow>(
    'SELECT reason, is_active FROM moderator_actions WHERE action_id = $1',
    [event.actionId]
  );
  const action = found.rows[0];
  if (action === undefined) {
    // The event commits in the same transaction as the row, so this should
    // be impossible; retrying would not conjure the row.
    logger.error('sanction request ignored: action not found', { actionId: event.actionId });
    return;
  }
  if (!action.is_active) {
    logger.info('sanction request skipped: action no longer active', {
      actionId: event.actionId,
    });
    await claimEvent(deps.pool, CONSUMER, eventId);
    return;
  }

  try {
    await authClient.applyUserSanction({
      userId: event.userId,
      kind: event.kind,
      reason: action.reason,
      actorUserId: event.actorUserId,
      expiresAt: event.expiresAt,
    });
  } catch (err) {
    const code = grpcCode(err);
    if (code === undefined || !PERMANENT_CODES.has(code)) {
      // Transient: let subscribe() nak with backoff, then dead-letter.
      throw err;
    }
    await recordRejection(deps, logger, event, eventId, code);
    return;
  }

  await claimEvent(deps.pool, CONSUMER, eventId);
  logger.info('sanction applied', { actionId: event.actionId, userId: event.userId });
};

// The sanction will never be applied: say so on the action row (inactive, with
// a note), in the audit trail, and in the logs, in one transaction with the
// claim that stops redelivery.
async function recordRejection(
  deps: HandlerDeps,
  logger: BaseLogger,
  event: SanctionRequestedEvent,
  eventId: string,
  code: number
): Promise<void> {
  await withTransaction(deps, async ({ client, publish }) => {
    await client.query(
      `UPDATE moderator_actions
          SET is_active = false, internal_notes = $2, updated_at = now()
        WHERE action_id = $1`,
      [event.actionId, `User ${event.kind} not applied: auth rejected it (gRPC status ${code}).`]
    );
    publish({
      type: 'moderation.actionTaken',
      id: `moderation.actionTaken.${event.actionId}.sanctionRejected`,
      payload: {
        eventId: randomUUID(),
        service: 'service.moderation',
        subject: 'moderation.actionTaken',
        aggregateType: 'moderator_action',
        aggregateId: event.actionId,
        actorUserId: event.actorUserId,
        action: 'sanction_rejected',
        outcome: 'failure',
        occurredAt: new Date().toISOString(),
        payload: { targetUserId: event.userId, kind: event.kind, authStatus: code },
      },
    });
    await claimEvent(client, CONSUMER, eventId);
  });
  logger.error('sanction rejected by auth; action deactivated', {
    actionId: event.actionId,
    userId: event.userId,
    errorCode: code,
  });
}

export const registerSanctionSubscriber = (opts: RegisterSanctionSubscriberOptions) => {
  const { nats, deps, authClient, logger } = opts;
  return subscribe<unknown>(
    nats,
    {
      subject: SANCTION_REQUESTED,
      durable: CONSUMER,
      onError: (err, ctx) => {
        logger.error('sanction request failed; will retry', { subject: ctx.subject }, err);
      },
    },
    payload => applySanctionRequest(deps, authClient, logger, payload)
  );
};
