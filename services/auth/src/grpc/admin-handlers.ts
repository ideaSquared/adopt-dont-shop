// gRPC handlers for the admin user-management surface:
// SearchUsers, AdminGetUser, AdminUpdateUser, DeactivateUser,
// ReactivateUser, GetUserStatistics.
//
// These mirror the monolith's /api/v1/users/* admin routes. Each gates
// on the matching admin.users.* permission via @adopt-dont-shop/authz.
// Reuses rowToProtoUser + UserRow + the enum maps from handlers.ts so
// the admin view returns the same User shape GetMe does.

import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

import { hasPermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction, type TransactionalScope } from '@adopt-dont-shop/events';
import {
  ADMIN_SECURITY_MANAGE,
  ADMIN_SECURITY_READ,
  ADMIN_USERS_BROADCAST,
  ADMIN_USERS_BULK_UPDATE,
  ADMIN_USERS_CREATE,
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  ADMIN_USERS_REACTIVATE,
  ADMIN_USERS_SEARCH,
  ADMIN_USERS_UPDATE,
  MODERATION_USERS_SANCTION,
} from '@adopt-dont-shop/lib.types';

import {
  AuthV1,
  type AdminCreateUserRequest,
  type AdminCreateUserResponse,
  type AdminGetUserRequest,
  type AdminGetUserResponse,
  type AdminLockAccountRequest,
  type AdminLockAccountResponse,
  type AdminResetPasswordRequest,
  type AdminResetPasswordResponse,
  type AdminUnlockAccountRequest,
  type AdminUnlockAccountResponse,
  type AdminUpdateUserRequest,
  type AdminUpdateUserResponse,
  type ApplyUserSanctionRequest,
  type ApplyUserSanctionResponse,
  type BulkUpdateUsersRequest,
  type BulkUpdateUsersResponse,
  type CreateIpRuleRequest,
  type CreateIpRuleResponse,
  type DeactivateUserRequest,
  type DeactivateUserResponse,
  type DeleteIpRuleRequest,
  type DeleteIpRuleResponse,
  type GetUserPermissionsRequest,
  type GetUserPermissionsResponse,
  type GetUserStatisticsRequest,
  type GetUserStatisticsResponse,
  type IpRule,
  type ListIpRulesRequest,
  type ListIpRulesResponse,
  type ReactivateUserRequest,
  type ReactivateUserResponse,
  type ListUserIdsByCohortRequest,
  type ListUserIdsByCohortResponse,
  type SearchUsersRequest,
  type SearchUsersResponse,
} from '@adopt-dont-shop/proto';

import { roleToDb, statusFromDb, statusToDb } from './enum-map.js';
import { deleteAllPasskeys } from './passkey-store.js';
import { CLEAR_PENDING_CHANGE } from './pending-email-change.js';
import { publishProfileChanged } from './profile-events.js';
import {
  HandlerError,
  loadPrincipal,
  rowToProtoUser,
  type HandlerDeps,
  type UserRow,
} from './handlers.js';

// Columns the admin view selects — same set rowToProtoUser reads.
const USER_SELECT = `
  user_id, email, password, first_name, last_name, email_verified,
  phone_verified, two_factor_enabled, status, user_type,
  profile_image_url, bio, timezone, language, country, city, county,
  last_login_at, locked_until, login_attempts, created_at, updated_at
`;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

// Whitelist sort columns — never interpolate caller input into SQL.
const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'created_at',
  created_at: 'created_at',
  lastLoginAt: 'last_login_at',
  last_login_at: 'last_login_at',
  email: 'email',
};

// --- SearchUsers -----------------------------------------------------

export async function searchUsers(
  deps: HandlerDeps,
  principal: Principal,
  req: SearchUsersRequest
): Promise<SearchUsersResponse> {
  if (!hasPermission(principal, ADMIN_USERS_SEARCH)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_SEARCH}' required`);
  }

  const limit = clampLimit(req.limit);
  const page = Math.max(req.page || 1, 1);
  const offset = (page - 1) * limit;

  const where: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];

  if (
    req.statusFilter !== undefined &&
    req.statusFilter !== AuthV1.UserStatus.USER_STATUS_UNSPECIFIED
  ) {
    where.push(`status = $${params.length + 1}`);
    params.push(statusToDb(req.statusFilter));
  }
  if (
    req.userTypeFilter !== undefined &&
    req.userTypeFilter !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED
  ) {
    where.push(`user_type = $${params.length + 1}`);
    params.push(roleToDb(req.userTypeFilter));
  }
  if (req.emailVerified !== undefined) {
    where.push(`email_verified = $${params.length + 1}`);
    params.push(req.emailVerified);
  }
  if (req.createdFrom) {
    where.push(`created_at >= $${params.length + 1}`);
    params.push(req.createdFrom);
  }
  if (req.createdTo) {
    where.push(`created_at <= $${params.length + 1}`);
    params.push(req.createdTo);
  }
  if (req.search) {
    // ILIKE across name + email; escape LIKE wildcards so the search
    // box can't be used for enumeration via % / _.
    const escaped = req.search.replace(/[\\%_]/g, c => `\\${c}`);
    const term = `%${escaped}%`;
    const n = params.length + 1;
    where.push(`(first_name ILIKE $${n} OR last_name ILIKE $${n} OR email ILIKE $${n})`);
    params.push(term);
  }

  const whereClause = where.join(' AND ');

  const countRes = await deps.pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM auth.users WHERE ${whereClause}`,
    params
  );
  const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

  const sortColumn = SORT_COLUMNS[req.sortBy ?? 'createdAt'] ?? 'created_at';
  const sortDir = (req.sortOrder ?? 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  const rowsRes = await deps.pool.query<UserRow>(
    `
    SELECT ${USER_SELECT}
    FROM auth.users
    WHERE ${whereClause}
    ORDER BY ${sortColumn} ${sortDir}, user_id ${sortDir}
    LIMIT $${params.length + 1}
    OFFSET $${params.length + 2}
    `,
    [...params, limit, offset]
  );

  return {
    users: rowsRes.rows.map(rowToProtoUser),
    total,
    page,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}

function clampLimit(requested: number): number {
  if (!requested) {
    return DEFAULT_LIMIT;
  }
  return Math.min(requested, MAX_LIMIT);
}

// --- AdminGetUser ----------------------------------------------------

export async function adminGetUser(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminGetUserRequest
): Promise<AdminGetUserResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_READ}' required`);
  }

  const res = await deps.pool.query<UserRow>(
    `SELECT ${USER_SELECT} FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
    [req.userId]
  );
  if (res.rows.length === 0) {
    throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
  }
  return { user: rowToProtoUser(res.rows[0]) };
}

// --- AdminCreateUser -------------------------------------------------

// user_type values an ordinary admin may NOT mint — only a super_admin
// can create another elevated account (privilege-escalation guard).
export const ELEVATED_ROLES: ReadonlySet<string> = new Set(['admin', 'moderator', 'super_admin']);

// Invitation tokens are short-lived; the invitee must redeem within a week.
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Shared by every handler that acts on another user's account: a
// non-super-admin admin holds the underlying admin.* permission for each of
// these actions, but must never be able to use it against an
// admin/moderator/super_admin account — reset its password, edit, lock,
// unlock, (de)activate, bulk-update, revoke sessions, or schedule deletion.
// Only a super_admin may act on an elevated target (ADS-1291, ADS-1293,
// ENG-1498).
// Locks the target auth.users row until the transaction ends. FOR NO KEY
// UPDATE serialises writers against each other (and against the guard) but,
// unlike FOR UPDATE, does not conflict with the KEY SHARE lock a
// refresh-token insert takes through its user_id foreign key, so a login or
// refresh never deadlocks against an admin action. Returns whether the row
// exists.
export async function lockUserRow(
  client: Pick<PoolClient, 'query'>,
  userId: string
): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT user_id FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`,
    [userId]
  );
  return rows.length > 0;
}

export async function assertMayActOnTarget(
  deps: Pick<HandlerDeps, 'pool'>,
  principal: Principal,
  targetUserId: string,
  // Inside a transaction, pass its client: the target row is then locked
  // until commit so the checked role cannot change underneath.
  client?: Pick<PoolClient, 'query'>
): Promise<void> {
  // Lock in a statement of its own. Under READ COMMITTED a statement that
  // waits on a row lock re-checks only that row, so the user_roles snapshot
  // of a combined lock-and-read statement could predate a concurrent grant.
  // The read below is a fresh statement and sees everything committed
  // before the lock was granted.
  if (client && !(await lockUserRow(client, targetUserId))) {
    throw new HandlerError('NOT_FOUND', `user ${targetUserId} not found`);
  }
  // An adopter assigned admin/moderator through auth.user_roles is just as
  // elevated as one whose primary user_type is, so check both sources.
  const { rows } = await (client ?? deps.pool).query<{
    user_type: string;
    extra_roles: string[] | null;
  }>(
    `SELECT user_type,
            COALESCE(
              (SELECT array_agg(r.role_name)
                 FROM auth.user_roles ur
                 INNER JOIN auth.roles r ON r.role_id = ur.role_id
                WHERE ur.user_id = auth.users.user_id),
              '{}'
            ) AS extra_roles
       FROM auth.users
      WHERE user_id = $1 AND deleted_at IS NULL`,
    [targetUserId]
  );
  if (!rows[0]) {
    throw new HandlerError('NOT_FOUND', `user ${targetUserId} not found`);
  }
  const heldRoles = [rows[0].user_type, ...(rows[0].extra_roles ?? [])];
  if (
    heldRoles.some(role => ELEVATED_ROLES.has(role)) &&
    !principal.roles.includes('super_admin')
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'only a super_admin may act on an admin, moderator, or super_admin account'
    );
  }
}

export async function adminCreateUser(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminCreateUserRequest
): Promise<AdminCreateUserResponse> {
  if (!req.email || !req.email.includes('@') || req.email.length > 255) {
    throw new HandlerError('INVALID_ARGUMENT', 'email is invalid');
  }
  if (!req.firstName || !req.lastName) {
    throw new HandlerError('INVALID_ARGUMENT', 'first_name and last_name are required');
  }
  if (req.userType === AuthV1.UserRole.USER_ROLE_UNSPECIFIED) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_type is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_CREATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_CREATE}' required`);
  }

  const userType = roleToDb(req.userType);
  // hasPermission already short-circuits true for super_admin, so this
  // guard only ever bites a lower-privileged admin trying to mint an
  // elevated account.
  if (ELEVATED_ROLES.has(userType) && !principal.roles.includes('super_admin')) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'only a super_admin may create admin, moderator, or super_admin accounts'
    );
  }

  // Reject a duplicate up front for a clean error; the unique constraint on
  // email is still the source of truth against a race.
  const existing = await deps.pool.query(
    `SELECT 1 FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.email]
  );
  if (existing.rows.length > 0) {
    // ADS-885: never echo the requested email back in the error — it turns
    // this precheck into a user-existence oracle for anyone with
    // admin/rescue-admin access.
    throw new HandlerError('ALREADY_EXISTS', 'a user with that email already exists');
  }

  // Pending users carry no usable credential until they redeem the invite;
  // seed the NOT NULL password column with a random, unguessable hash.
  const placeholderPassword = await deps.passwordHasher.hash(randomBytes(32).toString('base64url'));
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

  let createdUser: UserRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const userRes = await client.query<UserRow>(
      `
      INSERT INTO auth.users (
        user_id, email, password, first_name, last_name,
        status, user_type, email_verified, phone_verified,
        two_factor_enabled, login_attempts, created_at, updated_at
      )
      VALUES (
        gen_random_uuid(), $1, $2, $3, $4,
        'pending_verification', $5, false, false,
        false, 0, now(), now()
      )
      RETURNING ${USER_SELECT}
      `,
      [req.email, placeholderPassword, req.firstName, req.lastName, userType]
    );
    createdUser = userRes.rows[0];

    await client.query(
      `
      INSERT INTO auth.user_invitations (
        invitation_id, user_id, token_hash, status, invited_by,
        expires_at, created_at, updated_at
      )
      VALUES (gen_random_uuid(), $1, $2, 'pending', $3, $4, now(), now())
      `,
      [createdUser.user_id, tokenHash, principal.userId, expiresAt]
    );

    publish({
      type: 'auth.userInvited',
      id: `auth.userInvited.${createdUser.user_id}`,
      payload: {
        userId: createdUser.user_id,
        email: createdUser.email,
        firstName: createdUser.first_name,
        role: userType,
        invitedBy: principal.userId,
        // The raw token travels ONLY on this internal event so the
        // notifications service can build the set-password link. Omitted
        // when the admin opted out of the invitation email.
        token: req.sendInvitation ? token : undefined,
        sendInvitation: req.sendInvitation,
      },
    });
  });

  if (!createdUser) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { user: rowToProtoUser(createdUser) };
}

// --- Audit trail -----------------------------------------------------
// Forensic record of an admin user action, published as `auth.actionTaken`
// so service.audit's wildcard `*.actionTaken` subscriber persists it (the
// legacy auth.user* events below have no audit subscriber). Called from
// inside withTransaction, so it only fires on commit.

type UserActionAudit = {
  actorUserId: string;
  userId: string;
  action: string;
  details: Record<string, unknown>;
};

function publishUserActionTaken(publish: TransactionalScope['publish'], audit: UserActionAudit) {
  publish({
    type: 'auth.actionTaken',
    id: `auth.actionTaken.${randomUUID()}`,
    payload: {
      eventId: randomUUID(),
      service: 'service.auth',
      subject: 'auth.actionTaken',
      aggregateType: 'user',
      aggregateId: audit.userId,
      actorUserId: audit.actorUserId,
      action: audit.action,
      outcome: 'success',
      occurredAt: new Date().toISOString(),
      payload: audit.details,
    },
  });
}

// A status transition's audit verb: suspend / reactivate / deactivate.
function statusAction(status: string): string {
  if (status === 'active') {
    return 'reactivate';
  }
  if (status === 'suspended') {
    return 'suspend';
  }
  return status === 'deactivated' ? 'deactivate' : 'update';
}

// --- AdminUpdateUser -------------------------------------------------

export async function adminUpdateUser(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminUpdateUserRequest
): Promise<AdminUpdateUserResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_UPDATE}' required`);
  }

  const sets: string[] = [];
  const params: unknown[] = [];

  let statusChange: { newStatus: string } | undefined;
  if (req.status !== undefined && req.status !== AuthV1.UserStatus.USER_STATUS_UNSPECIFIED) {
    statusChange = { newStatus: statusToDb(req.status) };
    sets.push(`status = $${params.length + 1}`);
    params.push(statusChange.newStatus);
    // An admin status change replaces any timed suspension.
    sets.push('suspended_until = NULL');
  }
  let roleChange: { newRole: string } | undefined;
  if (req.userType !== undefined && req.userType !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED) {
    if (req.userId === principal.userId) {
      throw new HandlerError('INVALID_ARGUMENT', 'cannot change your own user_type');
    }
    const targetRole = roleToDb(req.userType);
    if (ELEVATED_ROLES.has(targetRole) && !principal.roles.includes('super_admin')) {
      throw new HandlerError(
        'PERMISSION_DENIED',
        'only a super_admin may assign admin, moderator, or super_admin roles'
      );
    }
    roleChange = { newRole: targetRole };
    sets.push(`user_type = $${params.length + 1}`);
    params.push(targetRole);
  }
  if (req.emailVerified !== undefined) {
    sets.push(`email_verified = $${params.length + 1}`);
    params.push(req.emailVerified);
  }
  if (req.firstName !== undefined) {
    sets.push(`first_name = $${params.length + 1}`);
    params.push(req.firstName);
  }
  if (req.lastName !== undefined) {
    sets.push(`last_name = $${params.length + 1}`);
    params.push(req.lastName);
  }

  if (sets.length === 0) {
    // No-op — return the current row.
    return adminGetUser(deps, principal, { userId: req.userId });
  }

  // Any state-changing update to an elevated target — not just assigning
  // one of its roles — is a non-super-admin's business (ADS-1293); the guard
  // runs inside the transaction below.
  sets.push('updated_at = now()');
  sets.push('version = version + 1');

  let updated: UserRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // The guard runs on the transaction client, so it locks the target row
    // until commit: the checked role cannot change underneath, and the
    // before-state read below is what this write replaces.
    await assertMayActOnTarget(deps, principal, req.userId, client);
    const prevRes = await client.query<{
      status: string;
      user_type: string;
      email_verified: boolean;
      first_name: string;
      last_name: string;
    }>(
      `SELECT status, user_type, email_verified, first_name, last_name
       FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [req.userId]
    );
    if (prevRes.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    const previous = prevRes.rows[0];
    const previousRole = previous.user_type;
    const previousStatus = previous.status;

    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET ${sets.join(', ')}
      WHERE user_id = $${params.length + 1} AND deleted_at IS NULL
      RETURNING ${USER_SELECT}
      `,
      [...params, req.userId]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    updated = res.rows[0];
    if (req.firstName !== undefined || req.lastName !== undefined) {
      publishProfileChanged(publish, res.rows[0]);
    }

    publish({
      type: 'auth.userUpdatedByAdmin',
      id: `auth.userUpdatedByAdmin.${req.userId}.${Date.now()}`,
      payload: {
        userId: req.userId,
        updatedBy: principal.userId,
        ...(roleChange && { roleChange: { before: previousRole, after: roleChange.newRole } }),
      },
    });

    const action = statusChange
      ? statusAction(statusChange.newStatus)
      : roleChange
        ? 'assign_role'
        : 'update';
    publishUserActionTaken(publish, {
      actorUserId: principal.userId,
      userId: req.userId,
      action,
      details: {
        before: {
          ...(statusChange && { status: previousStatus }),
          ...(roleChange && { userType: previousRole }),
          ...(req.emailVerified !== undefined && { emailVerified: previous.email_verified }),
        },
        after: {
          ...(statusChange && { status: statusChange.newStatus }),
          ...(roleChange && { userType: roleChange.newRole }),
          ...(req.emailVerified !== undefined && { emailVerified: req.emailVerified }),
        },
        // Names are PII: record only that they changed, never the values.
        changedFields: [
          ...(statusChange ? ['status'] : []),
          ...(roleChange ? ['userType'] : []),
          ...(req.emailVerified !== undefined ? ['emailVerified'] : []),
          ...(req.firstName !== undefined ? ['firstName'] : []),
          ...(req.lastName !== undefined ? ['lastName'] : []),
        ],
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'update returned no rows');
  }
  return { user: rowToProtoUser(updated) };
}

// --- DeactivateUser --------------------------------------------------

export async function deactivateUser(
  deps: HandlerDeps,
  principal: Principal,
  req: DeactivateUserRequest
): Promise<DeactivateUserResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_DEACTIVATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_DEACTIVATE}' required`);
  }
  if (req.userId === principal.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'cannot deactivate your own account');
  }

  return setStatus(deps, principal, req.userId, 'deactivated', req.reason ?? null);
}

// --- ReactivateUser --------------------------------------------------

export async function reactivateUser(
  deps: HandlerDeps,
  principal: Principal,
  req: ReactivateUserRequest
): Promise<ReactivateUserResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_REACTIVATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_REACTIVATE}' required`);
  }
  return setStatus(deps, principal, req.userId, 'active', null);
}

async function setStatus(
  deps: HandlerDeps,
  principal: Principal,
  userId: string,
  status: 'active' | 'deactivated',
  reason: string | null
): Promise<{ user: ReturnType<typeof rowToProtoUser> }> {
  let updated: UserRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // Guard first, on the transaction client: it locks the target row, so the
    // checked role cannot change before this write commits.
    await assertMayActOnTarget(deps, principal, userId, client);
    // Read the current row (locked by the guard above), so the idempotency
    // check and the audited before-state cannot go stale.
    const current = await client.query<UserRow>(
      `SELECT ${USER_SELECT} FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    if (current.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${userId} not found`);
    }
    // Idempotent: already in the target state.
    if (current.rows[0].status === status) {
      updated = current.rows[0];
      return;
    }

    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET status = $1, suspended_until = NULL, updated_at = now(), version = version + 1
      WHERE user_id = $2 AND deleted_at IS NULL
      RETURNING ${USER_SELECT}
      `,
      [status, userId]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${userId} not found`);
    }
    updated = res.rows[0];

    publish({
      type: status === 'deactivated' ? 'auth.userDeactivated' : 'auth.userReactivated',
      id: `auth.user${status === 'deactivated' ? 'Deactivated' : 'Reactivated'}.${userId}.${Date.now()}`,
      payload: { userId, actedBy: principal.userId, reason },
    });

    publishUserActionTaken(publish, {
      actorUserId: principal.userId,
      userId,
      action: statusAction(status),
      details: {
        before: { status: current.rows[0].status },
        after: { status },
        reason,
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'status update returned no rows');
  }
  return { user: rowToProtoUser(updated) };
}

// --- ApplyUserSanction -----------------------------------------------
//
// The one auth entry point for service.moderation's suspend and ban. It is
// guarded ONLY by moderation.users.sanction (held by moderation's service
// principal, and by the moderator/admin/super_admin roles), so moderators do
// not need the broad admin.users.* / admin.security.manage permissions. The
// human moderator arrives as actor_user_id and is the audit actor.
//
// Everything happens in one transaction: the row is locked, the status
// changes (a ban also revokes every session, like AdminRevokeAllUserSessions),
// and exactly one auth.actionTaken is staged. Elevated-role targets are
// refused here: the service principal's own roles say nothing about the human
// actor, so those accounts stay with the admin tools and their super_admin
// checks.

// service.moderation's service principal (see its auth client) is the only
// caller allowed to name a different human as the audit actor.
const MODERATION_SERVICE_PRINCIPAL_ID = 'svc-moderation';

// RFC 3339 with an explicit timezone: `new Date` alone also accepts date-only
// and offsetless strings, which are read in the server's local timezone.
const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// A new suspension never shortens one that is already in force: the later end
// wins, and an indefinite suspension (no end) outlasts any timed one. A leftover
// end time on an account that is no longer suspended is ignored.
function effectiveSuspensionEnd(
  currentStatus: string,
  currentEnd: Date | null,
  requestedEnd: Date | undefined
): Date | null {
  if (currentStatus !== 'suspended') {
    return requestedEnd ?? null;
  }
  if (!currentEnd || !requestedEnd) {
    return null;
  }
  return currentEnd.getTime() > requestedEnd.getTime() ? currentEnd : requestedEnd;
}

export async function applyUserSanction(
  deps: HandlerDeps,
  principal: Principal,
  req: ApplyUserSanctionRequest
): Promise<ApplyUserSanctionResponse> {
  if (!hasPermission(principal, MODERATION_USERS_SANCTION)) {
    throw new HandlerError('PERMISSION_DENIED', `'${MODERATION_USERS_SANCTION}' required`);
  }
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!req.actorUserId) {
    throw new HandlerError('INVALID_ARGUMENT', 'actor_user_id is required');
  }
  if (!req.reason) {
    throw new HandlerError('INVALID_ARGUMENT', 'reason is required');
  }
  // actor_user_id is request data, not the authenticated identity: a human
  // caller may only attribute the sanction to themselves.
  if (
    principal.userId !== MODERATION_SERVICE_PRINCIPAL_ID &&
    req.actorUserId !== principal.userId
  ) {
    throw new HandlerError('PERMISSION_DENIED', 'actor_user_id must be the calling user');
  }
  if (req.actorUserId === req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'cannot sanction your own account');
  }
  const isBan = req.kind === AuthV1.UserSanctionKind.USER_SANCTION_KIND_BAN;
  if (!isBan && req.kind !== AuthV1.UserSanctionKind.USER_SANCTION_KIND_SUSPEND) {
    throw new HandlerError('INVALID_ARGUMENT', 'kind must be SUSPEND or BAN');
  }
  let expiresAt: Date | undefined;
  if (req.expiresAt !== undefined) {
    if (isBan) {
      throw new HandlerError('INVALID_ARGUMENT', 'a ban is permanent: expires_at is not allowed');
    }
    expiresAt = RFC_3339.test(req.expiresAt) ? new Date(req.expiresAt) : undefined;
    if (!expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new HandlerError('INVALID_ARGUMENT', 'expires_at must be a future RFC 3339 time');
    }
  }
  const newStatus = isBan ? 'deactivated' : 'suspended';

  let updated: UserRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // Locked read that also returns any additional roles (auth.user_roles):
    // an adopter who was assigned admin or moderator is just as elevated as
    // one whose primary role is.
    const current = await client.query<
      UserRow & { extra_roles: string[] | null; suspended_until: Date | null }
    >(
      `SELECT ${USER_SELECT}, suspended_until,
              COALESCE(
                (SELECT array_agg(r.role_name)
                   FROM auth.user_roles ur
                   INNER JOIN auth.roles r ON r.role_id = ur.role_id
                  WHERE ur.user_id = auth.users.user_id),
                '{}'
              ) AS extra_roles
         FROM auth.users
        WHERE user_id = $1 AND deleted_at IS NULL
          FOR UPDATE`,
      [req.userId]
    );
    if (current.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    // A suspension must never reactivate a banned or deactivated account (the
    // expiry would later make it active): only admin.users.reactivate does that.
    if (!isBan && current.rows[0].status === 'deactivated') {
      throw new HandlerError(
        'FAILED_PRECONDITION',
        'user is deactivated; a suspension cannot be applied'
      );
    }
    const heldRoles = [current.rows[0].user_type, ...(current.rows[0].extra_roles ?? [])];
    if (heldRoles.some(role => ELEVATED_ROLES.has(role))) {
      throw new HandlerError(
        'PERMISSION_DENIED',
        'admin, moderator and super_admin accounts cannot be sanctioned through moderation'
      );
    }

    const suspendedUntil = isBan
      ? null
      : effectiveSuspensionEnd(current.rows[0].status, current.rows[0].suspended_until, expiresAt);

    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET status = $1,
          ${isBan ? 'suspended_until = NULL, tokens_valid_from = now(),' : 'suspended_until = $3,'}
          updated_at = now(),
          version = version + 1
      WHERE user_id = $2 AND deleted_at IS NULL
      RETURNING ${USER_SELECT}
      `,
      isBan ? [newStatus, req.userId] : [newStatus, req.userId, suspendedUntil]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    updated = res.rows[0];

    if (isBan) {
      await client.query(
        `UPDATE auth.refresh_tokens
         SET is_revoked = true, revoked_at = now(), updated_at = now()
         WHERE user_id = $1 AND is_revoked = false`,
        [req.userId]
      );
    }

    publishUserActionTaken(publish, {
      actorUserId: req.actorUserId,
      userId: req.userId,
      action: isBan ? 'ban' : 'suspend',
      details: {
        before: { status: current.rows[0].status },
        after: { status: newStatus },
        reason: req.reason,
        expiresAt: suspendedUntil ? suspendedUntil.toISOString() : null,
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'sanction returned no rows');
  }
  return { userId: updated.user_id, status: statusFromDb(updated.status) };
}

// --- AdminResetPassword ----------------------------------------------

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SPECIAL = '!@#$%^&*-_=+?';
const TEMP_PASSWORD_BODY_LENGTH = 20;

const pickFrom = (alphabet: string): string => alphabet[randomInt(alphabet.length)] ?? '';

// A one-time password that always satisfies the strong-password rule
// (NewPasswordSchema): one character from each required class plus 20 random
// ones (~115 bits). Communicated out-of-band and changed by the user on next
// sign-in. Ambiguous characters (0/O, 1/l/I) are left out for readability.
function generateTemporaryPassword(): string {
  const all = UPPER + LOWER + DIGITS + SPECIAL;
  const body = Array.from({ length: TEMP_PASSWORD_BODY_LENGTH }, () => pickFrom(all));
  return [pickFrom(UPPER), pickFrom(LOWER), pickFrom(DIGITS), pickFrom(SPECIAL), ...body].join('');
}

export async function adminResetPassword(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminResetPasswordRequest
): Promise<AdminResetPasswordResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_USERS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_UPDATE}' required`);
  }
  if (req.userId === principal.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'cannot reset your own password via the admin path');
  }

  const temporaryPassword = generateTemporaryPassword();

  await withTransaction(deps, async ({ client, publish }) => {
    // Guard first, on the transaction client: it locks the target row until
    // commit. A refused caller never reaches the hasher.
    await assertMayActOnTarget(deps, principal, req.userId, client);

    const passwordHash = await deps.passwordHasher.hash(temporaryPassword);
    const res = await client.query<{ user_id: string }>(
      `
      UPDATE auth.users
      SET password = $1, login_attempts = 0, locked_until = NULL,
          tokens_valid_from = clock_timestamp(), ${CLEAR_PENDING_CHANGE}, version = version + 1
      WHERE user_id = $2 AND deleted_at IS NULL
      RETURNING user_id
      `,
      [passwordHash, req.userId]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }

    // Revoke active refresh tokens so existing sessions can't continue
    // under the old credentials.
    await client.query(
      `
      UPDATE auth.refresh_tokens
      SET revoked_at = now(), is_revoked = true, updated_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL
      `,
      [req.userId]
    );

    // Nor through a passkey added with the old password.
    await deleteAllPasskeys(client, req.userId);

    publish({
      type: 'auth.passwordResetByAdmin',
      id: `auth.passwordResetByAdmin.${req.userId}.${Date.now()}`,
      payload: { userId: req.userId, resetBy: principal.userId },
    });
  });

  return { temporaryPassword };
}

// --- AdminLockAccount / AdminUnlockAccount ----------------------------
// Manual lockout control for the Security Center. Reuses the same
// locked_until column the login soft-lock backoff writes — a far-future
// timestamp blocks Login regardless of password correctness (see
// handlers.ts login()), and clearing it (+ resetting login_attempts)
// undoes either a manual or soft-lock.

const FORCE_LOCK_DURATION = '100 years';

export async function adminLockAccount(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminLockAccountRequest
): Promise<AdminLockAccountResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }
  if (req.userId === principal.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'cannot lock your own account');
  }

  let updated: UserRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // Guard first, on the transaction client: it locks the target row until
    // commit.
    await assertMayActOnTarget(deps, principal, req.userId, client);

    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET locked_until = now() + interval '${FORCE_LOCK_DURATION}', updated_at = now()
      WHERE user_id = $1 AND deleted_at IS NULL
      RETURNING ${USER_SELECT}
      `,
      [req.userId]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    updated = res.rows[0];

    publish({
      type: 'auth.accountLockedByAdmin',
      id: `auth.accountLockedByAdmin.${req.userId}.${Date.now()}`,
      payload: { userId: req.userId, lockedBy: principal.userId, reason: req.reason ?? null },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'lock update returned no rows');
  }
  return { user: rowToProtoUser(updated) };
}

export async function adminUnlockAccount(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminUnlockAccountRequest
): Promise<AdminUnlockAccountResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  if (!hasPermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  let wasLocked = false;
  await withTransaction(deps, async ({ client, publish }) => {
    // Guard first, on the transaction client: it locks the target row until
    // commit.
    await assertMayActOnTarget(deps, principal, req.userId, client);

    const current = await client.query<{ locked_until: Date | null }>(
      `SELECT locked_until FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [req.userId]
    );
    if (current.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', `user ${req.userId} not found`);
    }
    wasLocked = Boolean(current.rows[0].locked_until && current.rows[0].locked_until > new Date());
    if (!wasLocked) {
      return;
    }

    await client.query(
      `UPDATE auth.users
       SET locked_until = NULL, login_attempts = 0, updated_at = now()
       WHERE user_id = $1`,
      [req.userId]
    );

    publish({
      type: 'auth.accountUnlockedByAdmin',
      id: `auth.accountUnlockedByAdmin.${req.userId}.${Date.now()}`,
      payload: { userId: req.userId, unlockedBy: principal.userId },
    });
  });

  return { wasLocked };
}

// --- IP allow/block rules ---------------------------------------------
// Admin CRUD over auth.ip_rules. Evaluation (the gateway actually
// enforcing these against the connecting IP) is not wired yet — this is
// storage + the Security Center's management surface only.

type IpRuleRow = {
  ip_rule_id: string;
  type: 'allow' | 'block';
  cidr: string;
  label: string | null;
  is_active: boolean;
  expires_at: Date | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

function ipRuleTypeToDb(type: AuthV1.IpRuleType): 'allow' | 'block' {
  if (type === AuthV1.IpRuleType.IP_RULE_TYPE_ALLOW) {
    return 'allow';
  }
  if (type === AuthV1.IpRuleType.IP_RULE_TYPE_BLOCK) {
    return 'block';
  }
  throw new HandlerError('INVALID_ARGUMENT', 'type is required');
}

function ipRuleTypeFromDb(type: 'allow' | 'block'): AuthV1.IpRuleType {
  return type === 'allow'
    ? AuthV1.IpRuleType.IP_RULE_TYPE_ALLOW
    : AuthV1.IpRuleType.IP_RULE_TYPE_BLOCK;
}

function rowToProtoIpRule(row: IpRuleRow): IpRule {
  return {
    ipRuleId: row.ip_rule_id,
    type: ipRuleTypeFromDb(row.type),
    cidr: row.cidr,
    label: row.label ?? undefined,
    isActive: row.is_active,
    expiresAt: row.expires_at?.toISOString(),
    createdBy: row.created_by ?? undefined,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// Loose IPv4/IPv6 CIDR shape check — just enough to reject obvious
// garbage before it lands in the table; not a full RFC validator.
const CIDR_PATTERN = /^([0-9a-fA-F:.]+)\/(\d{1,3})$/;

// ADS-1323: ListIpRulesRequest has no pagination fields, so this is a
// hard cap rather than a page size.
const LIST_IP_RULES_LIMIT = 500;

export async function listIpRules(
  deps: HandlerDeps,
  principal: Principal,
  _req: ListIpRulesRequest
): Promise<ListIpRulesResponse> {
  if (!hasPermission(principal, ADMIN_SECURITY_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_READ}' required`);
  }

  const res = await deps.pool.query<IpRuleRow>(
    `SELECT * FROM auth.ip_rules ORDER BY created_at DESC LIMIT ${LIST_IP_RULES_LIMIT}`
  );
  return { rules: res.rows.map(rowToProtoIpRule) };
}

export async function createIpRule(
  deps: HandlerDeps,
  principal: Principal,
  req: CreateIpRuleRequest
): Promise<CreateIpRuleResponse> {
  if (!hasPermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }
  if (!req.cidr || !CIDR_PATTERN.test(req.cidr)) {
    throw new HandlerError('INVALID_ARGUMENT', 'cidr must be a valid CIDR block');
  }
  const type = ipRuleTypeToDb(req.type);

  let created: IpRuleRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<IpRuleRow>(
      `
      INSERT INTO auth.ip_rules (type, cidr, label, expires_at, created_by, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, now(), now())
      RETURNING *
      `,
      [type, req.cidr, req.label ?? null, req.expiresAt ?? null, principal.userId]
    );
    created = res.rows[0];

    publish({
      type: 'auth.ipRuleCreated',
      id: `auth.ipRuleCreated.${created.ip_rule_id}`,
      payload: { ipRuleId: created.ip_rule_id, type, cidr: req.cidr, createdBy: principal.userId },
    });
  });

  if (!created) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { rule: rowToProtoIpRule(created) };
}

export async function deleteIpRule(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteIpRuleRequest
): Promise<DeleteIpRuleResponse> {
  if (!req.ipRuleId) {
    throw new HandlerError('INVALID_ARGUMENT', 'ip_rule_id is required');
  }
  if (!hasPermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query(`DELETE FROM auth.ip_rules WHERE ip_rule_id = $1`, [
      req.ipRuleId,
    ]);
    if (res.rowCount === 0) {
      throw new HandlerError('NOT_FOUND', `ip rule ${req.ipRuleId} not found`);
    }

    publish({
      type: 'auth.ipRuleDeleted',
      id: `auth.ipRuleDeleted.${req.ipRuleId}.${randomUUID()}`,
      payload: { ipRuleId: req.ipRuleId, deletedBy: principal.userId },
    });
  });

  return {};
}

// --- GetUserStatistics -----------------------------------------------

export async function getUserStatistics(
  deps: HandlerDeps,
  principal: Principal,
  _req: GetUserStatisticsRequest
): Promise<GetUserStatisticsResponse> {
  if (!hasPermission(principal, ADMIN_USERS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_READ}' required`);
  }

  const [totals, byStatus, byType] = await Promise.all([
    deps.pool.query<{ total: string; verified: string; new_this_month: string }>(
      `
      SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE email_verified)::text AS verified,
        COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days')::text AS new_this_month
      FROM auth.users
      WHERE deleted_at IS NULL
      `
    ),
    deps.pool.query<{ status: string; count: string }>(
      `SELECT status, COUNT(*)::text AS count FROM auth.users
       WHERE deleted_at IS NULL GROUP BY status`
    ),
    deps.pool.query<{ user_type: string; count: string }>(
      `SELECT user_type, COUNT(*)::text AS count FROM auth.users
       WHERE deleted_at IS NULL GROUP BY user_type`
    ),
  ]);

  const t = totals.rows[0];
  return {
    total: Number.parseInt(t?.total ?? '0', 10),
    verified: Number.parseInt(t?.verified ?? '0', 10),
    newThisMonth: Number.parseInt(t?.new_this_month ?? '0', 10),
    byStatus: byStatus.rows.map(r => ({
      status: statusFromDb(r.status),
      count: Number.parseInt(r.count, 10),
    })),
    byType: byType.rows.map(r => ({
      userType: AuthV1.userRoleFromJSON(`USER_ROLE_${r.user_type.toUpperCase()}`),
      count: Number.parseInt(r.count, 10),
    })),
  };
}

// --- GetUserPermissions ----------------------------------------------

export async function getUserPermissions(
  deps: HandlerDeps,
  principal: Principal,
  req: GetUserPermissionsRequest
): Promise<GetUserPermissionsResponse> {
  if (!req.userId) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id is required');
  }
  // Users may read their own permissions — the SPAs' permission gates load
  // them for the signed-in user. Anyone else's need admin.users.read.
  const isSelf = req.userId === principal.userId;
  if (!isSelf && !hasPermission(principal, ADMIN_USERS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_READ}' required`);
  }
  // loadPrincipal throws NOT_FOUND for a missing user; reuse its
  // role + permission aggregation so this RPC stays consistent with
  // what ValidateToken / GetMe surface.
  const { permissions } = await loadPrincipal(deps, req.userId);
  return { permissions: permissions as string[] };
}

// --- BulkUpdateUsers -------------------------------------------------

export async function bulkUpdateUsers(
  deps: HandlerDeps,
  principal: Principal,
  req: BulkUpdateUsersRequest
): Promise<BulkUpdateUsersResponse> {
  if (!hasPermission(principal, ADMIN_USERS_BULK_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_BULK_UPDATE}' required`);
  }
  if (!req.userIds || req.userIds.length === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_ids must be non-empty');
  }

  const setStatus =
    req.status !== undefined && req.status !== AuthV1.UserStatus.USER_STATUS_UNSPECIFIED;
  const setType =
    req.userType !== undefined && req.userType !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED;
  if (!setStatus && !setType) {
    throw new HandlerError('INVALID_ARGUMENT', 'status or user_type is required');
  }

  // Belt-and-braces protections mirroring the monolith bulkUpdateUsers:
  //  - cannot target your own account via the bulk path
  //  - only super_admin can grant super_admin
  // The self-target guard applies to ANY bulk change — status OR role.
  // Nesting it inside `if (setType)` let a status-only update (e.g.
  // deactivated/suspended) that included the caller's own id lock them out
  // (ADS-1171); it now mirrors the single-user deactivateUser guard.
  if (req.userIds.includes(principal.userId as string)) {
    throw new HandlerError('PERMISSION_DENIED', 'cannot include your own account in a bulk update');
  }
  const targetRole = setType ? roleToDb(req.userType) : undefined;
  if (
    targetRole !== undefined &&
    ELEVATED_ROLES.has(targetRole) &&
    !principal.roles.includes('super_admin')
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'only a super_admin may assign admin, moderator, or super_admin roles'
    );
  }

  const sets: string[] = [];
  const baseParams: unknown[] = [];
  if (setStatus) {
    sets.push(`status = $${baseParams.length + 1}`);
    baseParams.push(statusToDb(req.status));
    sets.push('suspended_until = NULL');
  }
  if (targetRole !== undefined) {
    sets.push(`user_type = $${baseParams.length + 1}`);
    baseParams.push(targetRole);
  }
  sets.push('updated_at = now()');
  sets.push('version = version + 1');

  // Per-id so one failure (missing row) doesn't abort the batch — the
  // admin UI gets per-id results to retry. Each runs in its own
  // transaction with the publish riding along after commit.
  const results: BulkUpdateUsersResponse['results'] = [];
  for (const userId of req.userIds) {
    try {
      await withTransaction(deps, async ({ client, publish }) => {
        await assertMayActOnTarget(deps, principal, userId, client);
        // Lock the row and return its previous status/role for the audit
        // before-state.
        const res = await client.query<{
          user_id: string;
          prev_status?: string;
          prev_user_type?: string;
        }>(
          `
          WITH prev AS (
            SELECT user_id, status, user_type FROM auth.users
            WHERE user_id = $${baseParams.length + 1} AND deleted_at IS NULL
            FOR NO KEY UPDATE
          )
          UPDATE auth.users u
          SET ${sets.join(', ')}
          FROM prev
          WHERE u.user_id = prev.user_id
          RETURNING u.user_id, prev.status AS prev_status, prev.user_type AS prev_user_type
          `,
          [...baseParams, userId]
        );
        if (res.rows.length === 0) {
          throw new HandlerError('NOT_FOUND', 'user not found');
        }
        publish({
          type: 'auth.userUpdatedByAdmin',
          id: `auth.userUpdatedByAdmin.${userId}.${Date.now()}`,
          payload: { userId, updatedBy: principal.userId, bulk: true, reason: req.reason ?? null },
        });
        publishUserActionTaken(publish, {
          actorUserId: principal.userId,
          userId,
          action: setStatus ? statusAction(statusToDb(req.status)) : 'assign_role',
          details: {
            bulk: true,
            reason: req.reason ?? null,
            before: {
              ...(setStatus && { status: res.rows[0].prev_status }),
              ...(targetRole !== undefined && { userType: res.rows[0].prev_user_type }),
            },
            after: {
              ...(setStatus && { status: statusToDb(req.status) }),
              ...(targetRole !== undefined && { userType: targetRole }),
            },
          },
        });
      });
      results.push({ userId, success: true });
    } catch (err) {
      results.push({
        userId,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const failedCount = results.filter(r => !r.success).length;
  return {
    successCount: results.length - failedCount,
    failedCount,
    results,
  };
}

// --- ListUserIdsByCohort ---------------------------------------------

export async function listUserIdsByCohort(
  deps: HandlerDeps,
  principal: Principal,
  req: ListUserIdsByCohortRequest
): Promise<ListUserIdsByCohortResponse> {
  if (!hasPermission(principal, ADMIN_USERS_BROADCAST)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_USERS_BROADCAST}' required`);
  }

  const limit = clampLimit(req.limit);
  const page = Math.max(req.page || 1, 1);
  const offset = (page - 1) * limit;

  const where: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];

  // user_types filter — empty list means any.
  const types = (req.userTypes ?? []).filter(t => t !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED);
  if (types.length > 0) {
    const placeholders = types.map((_, i) => `$${params.length + 1 + i}`).join(', ');
    where.push(`user_type IN (${placeholders})`);
    for (const t of types) {
      params.push(roleToDb(t));
    }
  }

  // statuses filter — empty list means active-only (safe default).
  const statuses = (req.statuses ?? []).filter(
    s => s !== AuthV1.UserStatus.USER_STATUS_UNSPECIFIED
  );
  if (statuses.length > 0) {
    const placeholders = statuses.map((_, i) => `$${params.length + 1 + i}`).join(', ');
    where.push(`status IN (${placeholders})`);
    for (const s of statuses) {
      params.push(statusToDb(s));
    }
  } else {
    where.push(`status = 'active'`);
  }

  if (req.emailVerified !== undefined) {
    where.push(`email_verified = $${params.length + 1}`);
    params.push(req.emailVerified);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const countRes = await deps.pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM auth.users ${whereSql}`,
    params
  );
  const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

  const result = await deps.pool.query<{ user_id: string }>(
    `SELECT user_id FROM auth.users ${whereSql}
       ORDER BY created_at ASC
       LIMIT $${params.length + 1}
       OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  return {
    userIds: result.rows.map(r => r.user_id),
    total,
    page,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}
