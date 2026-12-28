// Account-lifecycle handlers — Register / VerifyEmail / ResendVerification /
// ForgotPassword / ResetPassword / ChangePassword / UpdateAccount.
//
// Same shape as the existing handlers.ts: pure async functions returning
// proto response objects; the adapter wraps them into grpc-js. Errors
// surface as HandlerError; the adapter maps to grpc status codes.
//
// All passwords are bcrypt-hashed via deps.passwordHasher. Verification
// + reset tokens are 32-byte URL-safe random strings; only their SHA-256
// hash is persisted (see ADS-883 — matching the invitation-token pattern).
//
// Side-effects emitted via withTransaction so they fire after commit:
//   - auth.userRegistered  → notifications service sends the verification email
//   - auth.passwordResetRequested → sends the reset email
//   - auth.emailVerified
//   - auth.passwordChanged

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { withTransaction } from '@adopt-dont-shop/events';
import { NewPasswordSchema } from '@adopt-dont-shop/lib.validation';

import type { Principal } from '@adopt-dont-shop/authz';
import {
  AuthV1,
  type ChangePasswordRequest,
  type ChangePasswordResponse,
  type DeleteUnverifiedRescueOwnerRequest,
  type DeleteUnverifiedRescueOwnerResponse,
  type ForgotPasswordRequest,
  type ForgotPasswordResponse,
  type ProvisionInvitedUserRequest,
  type ProvisionInvitedUserResponse,
  type RedeemInvitationRequest,
  type RedeemInvitationResponse,
  type RegisterRequest,
  type RegisterResponse,
  type RegisterRescueOwnerRequest,
  type RegisterRescueOwnerResponse,
  type ResendVerificationRequest,
  type ResendVerificationResponse,
  type ResetPasswordRequest,
  type ResetPasswordResponse,
  type UpdateAccountRequest,
  type UpdateAccountResponse,
  type VerifyEmailRequest,
  type VerifyEmailResponse,
} from '@adopt-dont-shop/proto';

import { roleToDb } from './enum-map.js';
import { createAuthMetrics } from './auth-metrics.js';
import { HandlerError, rowToProtoUser, type HandlerDeps, type UserRow } from './handlers.js';
import { deleteAllPasskeys } from './passkey-store.js';
import { CLEAR_PENDING_CHANGE } from './pending-email-change.js';
import { publishProfileChanged } from './profile-events.js';

const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h

// Random URL-safe bearer token. The raw value is sent to the user (email);
// only its SHA-256 hash is stored — see hashToken().
export function mintToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Rule for SETTING a new password (register, reset, change, invitation, bootstrap).
// Never call this on a password that is only being checked (login, 2FA, email
// change, currentPassword): existing accounts may predate the rule.
export const PASSWORD_RULE_MESSAGE =
  'password must be 8-128 characters with an uppercase letter, a lowercase letter, a digit and a special character';

export function assertPassword(pw: string): void {
  if (!NewPasswordSchema.safeParse(pw).success) {
    throw new HandlerError('INVALID_ARGUMENT', PASSWORD_RULE_MESSAGE);
  }
}

export function assertEmail(email: string): void {
  if (!email || !email.includes('@') || email.length > 255) {
    throw new HandlerError('INVALID_ARGUMENT', 'email is invalid');
  }
}

// --- Register --------------------------------------------------------

export async function register(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: RegisterRequest
): Promise<RegisterResponse> {
  const { registrationCounter } = createAuthMetrics();

  try {
    assertEmail(req.email);
    assertPassword(req.password);
  } catch (err) {
    registrationCounter.inc({ outcome: 'invalid_input' });
    throw err;
  }
  if (!req.firstName || !req.lastName) {
    registrationCounter.inc({ outcome: 'invalid_input' });
    throw new HandlerError('INVALID_ARGUMENT', 'first_name and last_name are required');
  }
  if (!req.termsAccepted || !req.privacyPolicyAccepted) {
    registrationCounter.inc({ outcome: 'invalid_input' });
    throw new HandlerError('INVALID_ARGUMENT', 'terms and privacy policy must be accepted');
  }

  // Hash up front so the response takes the same time whether or not the email
  // is already taken — no fast path that would leak account existence via
  // response timing.
  const password = await deps.passwordHasher.hash(req.password);

  // Enumeration-safe: never reveal whether the email is already registered.
  // An existing email returns the SAME uniform response as a fresh signup —
  // no error, no tokens. (A duplicate INSERT racing this check is caught
  // below and handled identically.)
  const existing = await deps.pool.query(
    `SELECT 1 FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.email]
  );
  if (existing.rows.length > 0) {
    registrationCounter.inc({ outcome: 'duplicate_email' });
    return REGISTERED_RESPONSE;
  }

  const verificationToken = mintToken();
  const verificationExpires = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);
  // Adopters self-register; everything else is invitation-based.
  const userType = 'adopter' as const;
  void roleToDb; // satisfy import — the proto user_type is ignored on Register

  try {
    await withTransaction(deps, async ({ client, publish }) => {
      const insertRes = await client.query<UserRow>(
        `
        INSERT INTO auth.users (
          user_id, email, password, first_name, last_name, phone_number,
          verification_token_hash, verification_token_expires_at,
          status, user_type, email_verified, phone_verified,
          two_factor_enabled, terms_accepted_at, privacy_policy_accepted_at,
          login_attempts, created_at, updated_at
        )
        VALUES (
          gen_random_uuid(), $1, $2, $3, $4, $5,
          $6, $7,
          'pending_verification', $8, false, false,
          false, now(), now(),
          0, now(), now()
        )
        RETURNING *
        `,
        [
          req.email,
          password,
          req.firstName,
          req.lastName,
          req.phoneNumber ?? null,
          hashToken(verificationToken),
          verificationExpires,
          userType,
        ]
      );
      const user = insertRes.rows[0];

      publish({
        type: 'auth.userRegistered',
        id: `auth.userRegistered.${user.user_id}`,
        payload: {
          userId: user.user_id,
          email: user.email,
          firstName: user.first_name,
          verificationToken,
          verificationExpiresAt: verificationExpires.toISOString(),
        },
      });
    });
  } catch (err) {
    // Unique-violation race: a concurrent register created the row between
    // the pre-check and the INSERT. Treat it exactly like the existing-email
    // case — same uniform response, no leak.
    if ((err as { code?: string }).code === '23505') {
      registrationCounter.inc({ outcome: 'duplicate_email' });
      return REGISTERED_RESPONSE;
    }
    throw err;
  }

  // Verification-first: NO tokens are issued here. The user verifies their
  // email (which flips status → active), then signs in via Login.
  registrationCounter.inc({ outcome: 'success' });
  return REGISTERED_RESPONSE;
}

// Uniform Register response — identical for a fresh signup and an
// already-registered email, so the response can't probe account existence.
// `permissions` is the only required proto field; user/tokens are omitted.
const REGISTERED_RESPONSE: RegisterResponse = { permissions: [] };

// --- ProvisionInvitedUser -------------------------------------------

// An invitation can only make someone a rescue member: full staff (the
// default, so an invitation that names no role keeps its old meaning) or a
// read-only volunteer. Anything else would let an invitation mint an admin.
const INVITED_USER_TYPES: Partial<Record<AuthV1.UserRole, 'rescue_staff' | 'rescue_volunteer'>> = {
  [AuthV1.UserRole.USER_ROLE_UNSPECIFIED]: 'rescue_staff',
  [AuthV1.UserRole.USER_ROLE_RESCUE_STAFF]: 'rescue_staff',
  [AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER]: 'rescue_volunteer',
};

function invitedUserType(role: AuthV1.UserRole | undefined): 'rescue_staff' | 'rescue_volunteer' {
  const userType = INVITED_USER_TYPES[role ?? AuthV1.UserRole.USER_ROLE_UNSPECIFIED];
  if (!userType) {
    throw new HandlerError('INVALID_ARGUMENT', 'an invitation can only grant a rescue role');
  }
  return userType;
}
//
// Create-or-find for the invite-acceptance orchestration. The gateway
// has already validated the invitation token (so the email is trusted);
// this resolves it to an auth user the caller can attach as rescue
// staff. NOT enumeration-safe by design — it returns the user_id.

export async function provisionInvitedUser(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: ProvisionInvitedUserRequest
): Promise<ProvisionInvitedUserResponse> {
  void _principal;
  assertEmail(req.email);
  assertPassword(req.password);
  if (!req.firstName || !req.lastName) {
    throw new HandlerError('INVALID_ARGUMENT', 'first_name and last_name are required');
  }
  const userType = invitedUserType(req.role);

  // Attach an existing account as-is — never error on a known email.
  const existing = await deps.pool.query<UserRow>(
    `SELECT * FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.email]
  );
  if (existing.rows.length > 0) {
    return { user: rowToProtoUser(existing.rows[0]), created: false };
  }

  const password = await deps.passwordHasher.hash(req.password);

  // New invited staff: created already verified + active (the invite
  // link came from a trusted email) so they can log in immediately.
  try {
    const created = await withTransaction(deps, async ({ client, publish }) => {
      const insertRes = await client.query<UserRow>(
        `
        INSERT INTO auth.users (
          user_id, email, password, first_name, last_name,
          status, user_type, email_verified, phone_verified,
          two_factor_enabled, terms_accepted_at, privacy_policy_accepted_at,
          login_attempts, created_at, updated_at
        )
        VALUES (
          gen_random_uuid(), $1, $2, $3, $4,
          'active', $5, true, false,
          false, now(), now(),
          0, now(), now()
        )
        RETURNING *
        `,
        [req.email, password, req.firstName, req.lastName, userType]
      );
      const user = insertRes.rows[0];
      publish({
        type: 'auth.userRegistered',
        id: `auth.userRegistered.${user.user_id}`,
        payload: {
          userId: user.user_id,
          email: user.email,
          firstName: user.first_name,
          invited: true,
        },
      });
      return user;
    });
    return { user: rowToProtoUser(created), created: true };
  } catch (err) {
    // Unique-violation race: a concurrent provision/register created the
    // row between the pre-check and the INSERT. Attach the now-existing
    // row instead of failing.
    if ((err as { code?: string }).code === '23505') {
      const raced = await deps.pool.query<UserRow>(
        `SELECT * FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
        [req.email]
      );
      if (raced.rows.length > 0) {
        return { user: rowToProtoUser(raced.rows[0]), created: false };
      }
    }
    throw err;
  }
}

// --- RegisterRescueOwner ---------------------------------------------
//
// Public rescue sign-up. Creates the owner account of a rescue that is
// registering: pending_verification + a mailed verification token (same as
// Register), but user_type rescue_staff and the user_id is returned so the
// gateway can attach the user to the pending rescue. For an email that is
// already registered the response carries no user (and nothing is created):
// the gateway then answers exactly as for a new sign-up — unless the
// existing account is itself an incomplete rescue sign-up, see below.

// A still-unverified rescue_staff account is exactly the shape a rescue-
// creation failure orphans (ADS-1474): RegisterRescue never ran, or ran and
// failed, and the compensating rollback either hasn't applied yet or didn't
// cover it (an account from before that rollback shipped). Returning it lets
// the gateway retry attaching a rescue instead of answering a dead-end
// neutral success. Nothing on the row is touched — the caller's submitted
// password/name are never applied to an existing account — so this can't be
// used to take one over; a caller that already finished onboarding (any
// other status/user_type, or a verified account) still gets the enumeration-
// safe notify-and-say-nothing response.
async function resumeExistingRescueOwner(
  deps: HandlerDeps,
  row: UserRow
): Promise<RegisterRescueOwnerResponse> {
  if (
    row.status === 'pending_verification' &&
    row.user_type === 'rescue_staff' &&
    !row.email_verified
  ) {
    return { user: rowToProtoUser(row) };
  }
  await notifyRescueRegistrationAttempt(deps, row.user_id);
  return {};
}

export async function registerRescueOwner(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: RegisterRescueOwnerRequest
): Promise<RegisterRescueOwnerResponse> {
  void _principal;
  assertEmail(req.email);
  assertPassword(req.password);
  if (!req.firstName || !req.lastName) {
    throw new HandlerError('INVALID_ARGUMENT', 'first_name and last_name are required');
  }

  // Hash up front (same as Register) so response time does not reveal whether
  // the email is taken.
  const password = await deps.passwordHasher.hash(req.password);

  // Enumeration-safe, like Register, with one deliberate exception (ADS-1474):
  // an existing email normally gets the SAME neutral response as a fresh
  // sign-up (no user in it, no error), and the existing holder is told by
  // notification instead. But a still-unverified rescue_staff account is the
  // exact shape a failed registration orphans — resumeExistingRescueOwner
  // returns it instead, so the gateway can retry attaching a rescue rather
  // than leaving the caller permanently stuck.
  const existing = await deps.pool.query<UserRow>(
    `SELECT * FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.email]
  );
  if (existing.rows.length > 0) {
    return resumeExistingRescueOwner(deps, existing.rows[0]);
  }

  const verificationToken = mintToken();
  const verificationExpires = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

  try {
    const created = await withTransaction(deps, async ({ client, publish }) => {
      const insertRes = await client.query<UserRow>(
        `
        INSERT INTO auth.users (
          user_id, email, password, first_name, last_name,
          verification_token_hash, verification_token_expires_at,
          status, user_type, email_verified, phone_verified,
          two_factor_enabled, terms_accepted_at, privacy_policy_accepted_at,
          login_attempts, created_at, updated_at
        )
        VALUES (
          gen_random_uuid(), $1, $2, $3, $4,
          $5, $6,
          'pending_verification', 'rescue_staff', false, false,
          false, NULL, NULL,
          0, now(), now()
        )
        RETURNING *
        `,
        [
          req.email,
          password,
          req.firstName,
          req.lastName,
          hashToken(verificationToken),
          verificationExpires,
        ]
      );
      const user = insertRes.rows[0];
      publish({
        type: 'auth.userRegistered',
        id: `auth.userRegistered.${user.user_id}`,
        payload: {
          userId: user.user_id,
          email: user.email,
          firstName: user.first_name,
          verificationToken,
          verificationExpiresAt: verificationExpires.toISOString(),
        },
      });
      return user;
    });
    return { user: rowToProtoUser(created) };
  } catch (err) {
    // Unique-violation race: same handling as a pre-existing email above —
    // the account that won the race is the existing holder.
    if ((err as { code?: string }).code === '23505') {
      const winner = await deps.pool.query<UserRow>(
        `SELECT * FROM auth.users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
        [req.email]
      );
      if (winner.rows.length > 0) {
        return resumeExistingRescueOwner(deps, winner.rows[0]);
      }
      return {};
    }
    throw err;
  }
}

// --- DeleteUnverifiedRescueOwner --------------------------------------

// Compensates RegisterRescueOwner when the gateway's follow-up
// rescue.RegisterRescue call fails, so a failed public sign-up never leaves
// an orphan account the user can't retry with (ADS-1474). Hard-deletes —
// nothing meaningful was ever created on an unverified row — but only when
// it still matches exactly what RegisterRescueOwner just produced, so a row
// that got verified in the meantime is left alone. It cannot see whether a
// rescue is attached (that lives in the rescue schema), so the gateway only
// calls it when the rescue service definitely created nothing.
export async function deleteUnverifiedRescueOwner(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: DeleteUnverifiedRescueOwnerRequest
): Promise<DeleteUnverifiedRescueOwnerResponse> {
  void _principal;
  if (!req.userId || !req.email) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id and email are required');
  }

  const deleted = await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<{ user_id: string }>(
      `
      DELETE FROM auth.users
      WHERE user_id = $1
        AND email = $2
        AND status = 'pending_verification'
        AND user_type = 'rescue_staff'
        AND email_verified = false
      RETURNING user_id
      `,
      [req.userId, req.email]
    );
    if (res.rows.length === 0) {
      return false;
    }
    publish({
      type: 'auth.actionTaken',
      id: `auth.actionTaken.${randomUUID()}`,
      payload: {
        eventId: randomUUID(),
        service: 'service.auth',
        subject: 'auth.actionTaken',
        aggregateType: 'user',
        aggregateId: req.userId,
        actorUserId: req.userId,
        action: 'delete',
        outcome: 'success',
        occurredAt: new Date().toISOString(),
        payload: { reason: 'rescue_registration_rollback' },
      },
    });
    return true;
  });

  return { deleted };
}

// Tells the holder of an already-registered email that someone tried to use it
// for a rescue sign-up (picked up by service.notifications).
async function notifyRescueRegistrationAttempt(deps: HandlerDeps, userId: string): Promise<void> {
  await withTransaction(deps, async ({ publish }) => {
    publish({
      type: 'auth.rescueRegistrationAttempted',
      id: `auth.rescueRegistrationAttempted.${randomUUID()}`,
      payload: { userId },
    });
  });
}

// --- VerifyEmail -----------------------------------------------------

export async function verifyEmail(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: VerifyEmailRequest
): Promise<VerifyEmailResponse> {
  if (!req.verificationToken) {
    throw new HandlerError('INVALID_ARGUMENT', 'verification_token is required');
  }
  const updated = await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET email_verified = true,
          status = 'active',
          verification_token_hash = NULL,
          verification_token_expires_at = NULL,
          updated_at = now()
      WHERE verification_token_hash = $1
        AND (verification_token_expires_at IS NULL OR verification_token_expires_at > now())
        AND email_verified = false
        AND status IN ('pending_verification', 'active')
        AND deleted_at IS NULL
      RETURNING *
      `,
      [hashToken(req.verificationToken)]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid or expired verification token');
    }
    const user = res.rows[0];
    publish({
      type: 'auth.emailVerified',
      id: `auth.emailVerified.${user.user_id}`,
      payload: { userId: user.user_id, email: user.email },
    });
    return user;
  });
  return { user: rowToProtoUser(updated) };
}

// --- ResendVerification ---------------------------------------------

export async function resendVerification(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: ResendVerificationRequest
): Promise<ResendVerificationResponse> {
  assertEmail(req.email);
  await withTransaction(deps, async ({ client, publish }) => {
    const verificationToken = mintToken();
    const expires = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);
    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET verification_token_hash = $1,
          verification_token_expires_at = $2,
          updated_at = now()
      WHERE email = $3 AND email_verified = false
        AND status IN ('pending_verification', 'active')
        AND deleted_at IS NULL
      RETURNING *
      `,
      [hashToken(verificationToken), expires, req.email]
    );
    // Only emit when we actually updated a row — but the RESPONSE is the
    // same either way (don't leak account existence).
    if (res.rows.length === 1) {
      const user = res.rows[0];
      publish({
        type: 'auth.userRegistered',
        id: `auth.userRegistered.resend.${user.user_id}.${verificationToken.slice(0, 8)}`,
        payload: {
          userId: user.user_id,
          email: user.email,
          firstName: user.first_name,
          verificationToken,
          verificationExpiresAt: expires.toISOString(),
        },
      });
    }
  });
  return { ok: true };
}

// --- ForgotPassword --------------------------------------------------

export async function forgotPassword(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: ForgotPasswordRequest
): Promise<ForgotPasswordResponse> {
  assertEmail(req.email);
  await withTransaction(deps, async ({ client, publish }) => {
    const token = mintToken();
    const expires = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET reset_token_hash = $1,
          reset_token_expiration = $2,
          updated_at = now()
      WHERE email = $3 AND deleted_at IS NULL
      RETURNING *
      `,
      [hashToken(token), expires, req.email]
    );
    if (res.rows.length === 1) {
      const user = res.rows[0];
      publish({
        type: 'auth.passwordResetRequested',
        id: `auth.passwordResetRequested.${user.user_id}.${token.slice(0, 8)}`,
        payload: {
          userId: user.user_id,
          email: user.email,
          firstName: user.first_name,
          // Lets service.notifications point the link at the app this user
          // signs in to (client, rescue or admin).
          userType: user.user_type,
          resetToken: token,
          resetExpiresAt: expires.toISOString(),
        },
      });
    }
  });
  return { ok: true };
}

// --- ResetPassword ---------------------------------------------------

export async function resetPassword(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: ResetPasswordRequest
): Promise<ResetPasswordResponse> {
  if (!req.resetToken) {
    throw new HandlerError('INVALID_ARGUMENT', 'reset_token is required');
  }
  assertPassword(req.newPassword);
  const password = await deps.passwordHasher.hash(req.newPassword);

  await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET password = $1,
          reset_token_hash = NULL,
          reset_token_expiration = NULL,
          locked_until = NULL,
          login_attempts = 0,
          tokens_valid_from = now(),
          ${CLEAR_PENDING_CHANGE}
      WHERE reset_token_hash = $2
        AND (reset_token_expiration IS NULL OR reset_token_expiration > now())
        AND deleted_at IS NULL
      RETURNING *
      `,
      [password, hashToken(req.resetToken)]
    );
    if (res.rows.length === 0) {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid or expired reset token');
    }
    const user = res.rows[0];
    // Revoke every existing session: a password reset is a security event
    // (often a compromised-account recovery), so all refresh tokens must
    // stop working. Sets both revocation columns so refresh AND ListSessions
    // agree. Already-issued access tokens are invalidated immediately by the
    // tokens_valid_from watermark stamped above (ValidateToken rejects any
    // access token issued before it).
    await client.query(
      `UPDATE auth.refresh_tokens
          SET revoked_at = now(), is_revoked = true, updated_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL AND is_revoked = false`,
      [user.user_id]
    );
    // Whoever forced this recovery may have added a passkey with the old
    // password, and it would outlive the reset.
    await deleteAllPasskeys(client, user.user_id);
    publish({
      type: 'auth.passwordChanged',
      id: `auth.passwordChanged.${user.user_id}.reset.${Date.now()}`,
      payload: { userId: user.user_id, via: 'reset' },
    });
  });
  return { ok: true };
}

// --- RedeemInvitation --------------------------------------------------
// Consumes the invitation_token minted by adminCreateUser. Invitation
// tokens are never persisted raw — only their SHA-256 hash lives in
// auth.user_invitations — so the incoming token is hashed before lookup.
// Reset and verification tokens follow the same hash-before-persist pattern
// (ADS-883).

export async function redeemInvitation(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: RedeemInvitationRequest
): Promise<RedeemInvitationResponse> {
  if (!req.invitationToken) {
    throw new HandlerError('INVALID_ARGUMENT', 'invitation_token is required');
  }
  assertPassword(req.newPassword);
  const tokenHash = createHash('sha256').update(req.invitationToken).digest('hex');
  const password = await deps.passwordHasher.hash(req.newPassword);

  const updated = await withTransaction(deps, async ({ client, publish }) => {
    const invitationRes = await client.query<{ user_id: string }>(
      `
      UPDATE auth.user_invitations
      SET status = 'accepted', accepted_at = now(), updated_at = now()
      WHERE token_hash = $1 AND status = 'pending' AND expires_at > now()
      RETURNING user_id
      `,
      [tokenHash]
    );
    if (invitationRes.rows.length === 0) {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid or expired invitation token');
    }
    const { user_id: userId } = invitationRes.rows[0];

    const userRes = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET password = $1,
          status = 'active',
          email_verified = true,
          tokens_valid_from = now(),
          updated_at = now()
      WHERE user_id = $2 AND deleted_at IS NULL
      RETURNING *
      `,
      [password, userId]
    );
    if (userRes.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', 'invited user not found');
    }
    const user = userRes.rows[0];
    publish({
      type: 'auth.invitationRedeemed',
      id: `auth.invitationRedeemed.${user.user_id}`,
      payload: { userId: user.user_id, email: user.email },
    });
    return user;
  });

  return { user: rowToProtoUser(updated) };
}

// --- ChangePassword --------------------------------------------------

export async function changePassword(
  deps: HandlerDeps,
  principal: Principal | null,
  req: ChangePasswordRequest
): Promise<ChangePasswordResponse> {
  if (!principal) {
    throw new HandlerError('UNAUTHENTICATED', 'authentication required');
  }
  if (!req.currentPassword) {
    throw new HandlerError('INVALID_ARGUMENT', 'current_password is required');
  }
  assertPassword(req.newPassword);

  const userRes = await deps.pool.query<{ password: string }>(
    `SELECT password FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
    [principal.userId]
  );
  if (userRes.rows.length === 0) {
    throw new HandlerError('NOT_FOUND', 'user not found');
  }
  const ok = await deps.passwordHasher.compare(req.currentPassword, userRes.rows[0].password);
  if (!ok) {
    throw new HandlerError('PERMISSION_DENIED', 'current password is incorrect');
  }
  const newHash = await deps.passwordHasher.hash(req.newPassword);

  await withTransaction(deps, async ({ client, publish }) => {
    await client.query(
      `UPDATE auth.users
          SET password = $1, tokens_valid_from = now(), ${CLEAR_PENDING_CHANGE}
        WHERE user_id = $2`,
      [newHash, principal.userId]
    );
    // Changing the password ends all other sessions: revoke every refresh
    // token for the user (both columns, so refresh + ListSessions agree).
    await client.query(
      `UPDATE auth.refresh_tokens
          SET revoked_at = now(), is_revoked = true, updated_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL AND is_revoked = false`,
      [principal.userId]
    );
    publish({
      type: 'auth.passwordChanged',
      id: `auth.passwordChanged.${principal.userId}.change.${Date.now()}`,
      payload: { userId: principal.userId, via: 'change' },
    });
  });
  return { ok: true };
}

// --- UpdateAccount ---------------------------------------------------

export async function updateAccount(
  deps: HandlerDeps,
  principal: Principal | null,
  req: UpdateAccountRequest
): Promise<UpdateAccountResponse> {
  if (!principal) {
    throw new HandlerError('UNAUTHENTICATED', 'authentication required');
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  let n = 1;
  const setField = (col: string, value: string | undefined): void => {
    if (value === undefined) {
      return;
    }
    sets.push(`${col} = $${n++}`);
    params.push(value);
  };
  setField('first_name', req.firstName);
  setField('last_name', req.lastName);
  setField('phone_number', req.phoneNumber);
  setField('bio', req.bio);
  setField('timezone', req.timezone);
  setField('language', req.language);
  setField('country', req.country);
  setField('city', req.city);
  setField('county', req.county);
  setField('address_line_1', req.addressLine1);
  setField('address_line_2', req.addressLine2);
  setField('postal_code', req.postalCode);

  if (sets.length === 0) {
    // Nothing to update — return the current row.
    const cur = await deps.pool.query<UserRow>(
      `SELECT * FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [principal.userId]
    );
    if (cur.rows.length === 0) {
      throw new HandlerError('NOT_FOUND', 'user not found');
    }
    return { user: rowToProtoUser(cur.rows[0]) };
  }

  sets.push('updated_at = now()');
  params.push(principal.userId);
  const nameChanged = req.firstName !== undefined || req.lastName !== undefined;
  const updated = await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<UserRow>(
      `
      UPDATE auth.users
      SET ${sets.join(', ')}
      WHERE user_id = $${n} AND deleted_at IS NULL
      RETURNING *
      `,
      params
    );
    const row = res.rows[0];
    if (row === undefined) {
      throw new HandlerError('NOT_FOUND', 'user not found');
    }
    if (nameChanged) {
      publishProfileChanged(publish, row);
    }
    return row;
  });
  return { user: rowToProtoUser(updated) };
}
