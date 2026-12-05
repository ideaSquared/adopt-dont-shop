// gRPC handlers for the admin Privacy Tools surface (GDPR Art. 20 / 17):
// ExportUserData + RequestAccountDeletion.
//
// Auth-scoped: these only touch auth-owned data (the user profile + the
// privacy-preferences row). Cross-service aggregation (pets / applications
// / chats) is deliberately out of scope. The deletion path schedules + locks
// the account and stops at a published event — the hard-anonymisation job is
// downstream (no consumer yet).

import { randomUUID } from 'node:crypto';

import { hasPermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { ADMIN_DATA_EXPORT, USERS_DELETE } from '@adopt-dont-shop/lib.types';

import {
  type ExportUserDataRequest,
  type ExportUserDataResponse,
  type RequestAccountDeletionRequest,
  type RequestAccountDeletionResponse,
} from '@adopt-dont-shop/proto';

import { assertMayActOnTarget } from './admin-handlers.js';
import { HandlerError, rowToProtoUser, type HandlerDeps, type UserRow } from './handlers.js';
import { privacyPrefsRowToProto, type PrivacyPrefsRow } from './privacy-prefs-handlers.js';

// Grace window before a scheduled account is hard-anonymised (GDPR Art. 17).
const DELETION_GRACE_DAYS = 30;

// Same column set rowToProtoUser reads (mirrors admin-handlers' USER_SELECT).
const USER_SELECT = `
  user_id, email, password, first_name, last_name, email_verified,
  phone_verified, two_factor_enabled, status, user_type,
  profile_image_url, bio, timezone, language, country, city, county,
  last_login_at, locked_until, login_attempts, created_at, updated_at
`;

// --- ExportUserData --------------------------------------------------
//
// Self-service (GDPR Art. 15/20): a caller exporting their own userId is
// always allowed, regardless of permissions — this is the same RPC the
// admin Privacy Tools page uses (services/gateway/src/routes/privacy.ts),
// reused by the self-service GET /api/v1/users/me/export route
// (services/gateway/src/routes/users-export.ts) for the signed-in user.
// Exporting someone else's data still requires admin.data.export.

export async function exportUserData(
  deps: HandlerDeps,
  principal: Principal,
  req: ExportUserDataRequest
): Promise<ExportUserDataResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  const isSelf = req.userId === principal.userId;
  if (!isSelf && !hasPermission(principal, ADMIN_DATA_EXPORT)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_DATA_EXPORT}' required`);
  }

  let userRow: UserRow | undefined;
  let prefsRow: PrivacyPrefsRow | undefined;

  await withTransaction(deps, async ({ client, publish }) => {
    const userRes = await client.query<UserRow>(
      `SELECT ${USER_SELECT} FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [req.userId]
    );
    userRow = userRes.rows[0];
    if (!userRow) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }

    // Read-only — unlike GetPrivacyPreferences this never auto-creates a row;
    // a user who never touched their preferences simply has none to export.
    const prefsRes = await client.query<PrivacyPrefsRow>(
      `SELECT * FROM user_privacy_prefs WHERE user_id = $1`,
      [req.userId]
    );
    prefsRow = prefsRes.rows[0];

    // Legally load-bearing sensitive-read trail (GDPR Art. 15/20 access).
    publish({
      type: 'auth.actionTaken',
      id: `auth.actionTaken.export.${req.userId}.${Date.now()}`,
      payload: {
        eventId: randomUUID(),
        service: 'service.auth',
        subject: 'auth.actionTaken',
        aggregateType: 'user',
        aggregateId: req.userId,
        actorUserId: principal.userId,
        action: 'export',
        outcome: 'success',
        occurredAt: new Date().toISOString(),
        payload: { self: isSelf },
      },
    });
  });

  if (!userRow) {
    // Unreachable in practice: withTransaction only resolves once its
    // callback completes without throwing, and the callback throws
    // NOT_FOUND (propagated above) before returning when the select was
    // empty. The check narrows the type without an `as` assertion.
    throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
  }

  return {
    user: rowToProtoUser(userRow),
    privacyPreferences: prefsRow ? privacyPrefsRowToProto(prefsRow) : undefined,
    exportedAt: new Date().toISOString(),
  };
}

// --- RequestAccountDeletion ------------------------------------------

export async function requestAccountDeletion(
  deps: HandlerDeps,
  principal: Principal,
  req: RequestAccountDeletionRequest
): Promise<RequestAccountDeletionResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, USERS_DELETE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${USERS_DELETE}' required`);
  }
  if (req.userId === principal.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'cannot schedule deletion of your own account');
  }

  const scheduledFor = new Date(Date.now() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);

  let alreadyScheduledAt: Date | null = null;
  await withTransaction(deps, async ({ client, publish }) => {
    // Guard first, on the transaction client: it locks the target row until
    // commit.
    await assertMayActOnTarget(deps, principal, req.userId, client);

    const current = await client.query<{ deletion_scheduled_at: Date | null }>(
      `SELECT deletion_scheduled_at FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [req.userId]
    );
    if (current.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    // Idempotent — already scheduled. Return the existing date without
    // re-deactivating or re-publishing.
    alreadyScheduledAt = current.rows[0].deletion_scheduled_at;
    if (alreadyScheduledAt) {
      return;
    }

    // Deactivate (gates future logins via ValidateToken's status check) +
    // stamp the grace deadline + invalidate outstanding access tokens.
    await client.query(
      `
      UPDATE auth.users
      SET status = 'deactivated', deletion_scheduled_at = $2,
          tokens_valid_from = now(), updated_at = now(), version = version + 1
      WHERE user_id = $1 AND deleted_at IS NULL
      `,
      [req.userId, scheduledFor]
    );

    publish({
      type: 'auth.accountDeletionRequested',
      id: `auth.accountDeletionRequested.${req.userId}.${Date.now()}`,
      payload: {
        userId: req.userId,
        requestedBy: principal.userId,
        reason: req.reason ?? null,
        scheduledFor: scheduledFor.toISOString(),
      },
    });
  });

  return { deletionScheduledFor: (alreadyScheduledAt ?? scheduledFor).toISOString() };
}
