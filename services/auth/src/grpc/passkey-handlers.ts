// Passkey (WebAuthn) handlers: register, sign in, list and remove.
//
// Each ceremony is two calls. Begin stores a random single-use challenge and
// returns the browser options; Finish takes the browser's signed answer, burns
// the challenge and verifies the signature (@simplewebauthn/server).
//
//   - Registration re-verifies the password (and TOTP) first, because a
//     passkey outlives the session: a stolen session must not mint one.
//   - Login asks for no email. Passkeys are discoverable, so the browser
//     offers the ones it holds and the credential id identifies the account.
//   - User verification (biometric / PIN) is required both times, so a passkey
//     is two factors in itself and login skips the TOTP step.

import { randomUUID } from 'node:crypto';

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type VerifiedAuthenticationResponse,
  type VerifiedRegistrationResponse,
} from '@simplewebauthn/server';
import { decodeClientDataJSON } from '@simplewebauthn/server/helpers';
import { z } from 'zod';

import type { Principal } from '@adopt-dont-shop/authz';
import { withTransaction, type TransactionalScope } from '@adopt-dont-shop/events';
import type {
  BeginPasskeyLoginRequest,
  BeginPasskeyLoginResponse,
  BeginPasskeyRegistrationRequest,
  BeginPasskeyRegistrationResponse,
  DeletePasskeyRequest,
  DeletePasskeyResponse,
  FinishPasskeyLoginRequest,
  FinishPasskeyLoginResponse,
  FinishPasskeyRegistrationRequest,
  FinishPasskeyRegistrationResponse,
  ListPasskeysRequest,
  ListPasskeysResponse,
  Passkey,
} from '@adopt-dont-shop/proto';

import type { WebAuthnConfig } from '../config.js';

import { createAuthMetrics } from './auth-metrics.js';
import {
  HandlerError,
  openSession,
  publishLoginActionTaken,
  type HandlerDeps,
  type UserRow,
} from './handlers.js';
import { consumeChallenge, saveChallenge, type PasskeyRow } from './passkey-store.js';
import { liftSuspensionIfExpired } from './suspension-expiry.js';
import { checkStepUpCredentials, type StepUpUserRow } from './verify-credentials.js';

const RP_NAME = "Adopt Don't Shop";
const DEFAULT_PASSKEY_NAME = 'Passkey';
const MAX_NAME_LENGTH = 64;

const base64Url = z.string().min(1);

// The parts of the browser's JSON that verification reads.
const RegistrationCredentialSchema = z.object({
  id: base64Url,
  rawId: base64Url,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: base64Url,
    attestationObject: base64Url,
    transports: z.array(z.string().max(32)).max(10).optional(),
  }),
  clientExtensionResults: z.object({}).default({}),
});

const LoginCredentialSchema = z.object({
  id: base64Url,
  rawId: base64Url,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: base64Url,
    authenticatorData: base64Url,
    signature: base64Url,
    userHandle: z.string().optional(),
  }),
  clientExtensionResults: z.object({}).default({}),
});

// The browser's JSON plus the challenge it says it signed, or null when it is
// not a well-formed credential.
function parseCredential<T extends { response: { clientDataJSON: string } }>(
  schema: z.ZodType<T>,
  json: string
): { credential: T; challenge: string } | null {
  try {
    const credential = schema.parse(JSON.parse(json));
    const { challenge } = decodeClientDataJSON(credential.response.clientDataJSON);
    return { credential, challenge: z.string().min(1).parse(challenge) };
  } catch {
    return null;
  }
}

const rowToPasskey = (
  row: Pick<PasskeyRow, 'passkey_id' | 'name' | 'backed_up' | 'created_at' | 'last_used_at'>
): Passkey => ({
  passkeyId: row.passkey_id,
  name: row.name,
  backedUp: row.backed_up,
  createdAt: row.created_at.toISOString(),
  lastUsedAt: row.last_used_at?.toISOString(),
});

function publishPasskeyActionTaken(
  publish: TransactionalScope['publish'],
  params: { userId: string; passkeyId: string; action: 'passkey.add' | 'passkey.remove' }
): void {
  publish({
    type: 'auth.actionTaken',
    id: `auth.actionTaken.${randomUUID()}`,
    payload: {
      eventId: randomUUID(),
      service: 'service.auth',
      subject: 'auth.actionTaken',
      aggregateType: 'user',
      aggregateId: params.userId,
      actorUserId: params.userId,
      action: params.action,
      outcome: 'success',
      occurredAt: new Date().toISOString(),
      payload: { passkeyId: params.passkeyId },
    },
  });
}

// --- List / remove ---------------------------------------------------

async function listPasskeys(
  deps: HandlerDeps,
  principal: Principal,
  _req: ListPasskeysRequest
): Promise<ListPasskeysResponse> {
  const res = await deps.pool.query<PasskeyRow>(
    `SELECT passkey_id, name, backed_up, created_at, last_used_at
       FROM auth.passkeys WHERE user_id = $1 ORDER BY created_at, passkey_id`,
    [principal.userId]
  );
  return { passkeys: res.rows.map(rowToPasskey) };
}

async function deletePasskey(
  deps: HandlerDeps,
  principal: Principal,
  req: DeletePasskeyRequest
): Promise<DeletePasskeyResponse> {
  await withTransaction(deps, async ({ client, publish }) => {
    // Compared as text so a malformed id is simply not found.
    const res = await client.query(
      `DELETE FROM auth.passkeys WHERE passkey_id::text = $1 AND user_id = $2`,
      [req.passkeyId, principal.userId]
    );
    if (res.rowCount === 0) {
      throw new HandlerError('NOT_FOUND', 'passkey not found');
    }
    publishPasskeyActionTaken(publish, {
      userId: principal.userId,
      passkeyId: req.passkeyId,
      action: 'passkey.remove',
    });
  });
  return { deleted: true };
}

// --- Ceremonies ------------------------------------------------------

export function createPasskeyHandlers(webauthn: WebAuthnConfig) {
  async function beginPasskeyRegistration(
    deps: HandlerDeps,
    principal: Principal,
    req: BeginPasskeyRegistrationRequest
  ): Promise<BeginPasskeyRegistrationResponse> {
    if (!req.password) {
      throw new HandlerError('INVALID_ARGUMENT', 'password is required');
    }
    const userId = principal.userId;
    const userRes = await deps.pool.query<StepUpUserRow>(
      `SELECT email, password, two_factor_enabled, two_factor_secret, two_factor_last_step
         FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new HandlerError('NOT_FOUND', 'user not found');
    }
    const stepUp = await checkStepUpCredentials(deps, userId, user, req);
    if (!stepUp.verified) {
      return { ...stepUp, optionsJson: '' };
    }

    // Lets the browser refuse a device that already holds a passkey here.
    const existing = await deps.pool.query<Pick<PasskeyRow, 'credential_id' | 'transports'>>(
      `SELECT credential_id, transports FROM auth.passkeys WHERE user_id = $1`,
      [userId]
    );
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: webauthn.rpId,
      userID: new TextEncoder().encode(userId),
      userName: user.email,
      excludeCredentials: existing.rows.map(row => ({
        id: row.credential_id,
        transports: row.transports,
      })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await saveChallenge(deps.pool, options.challenge, userId);
    return { verified: true, twoFactorRequired: false, optionsJson: JSON.stringify(options) };
  }

  async function finishPasskeyRegistration(
    deps: HandlerDeps,
    principal: Principal,
    req: FinishPasskeyRegistrationRequest
  ): Promise<FinishPasskeyRegistrationResponse> {
    const userId = principal.userId;
    const name = req.name.trim() || DEFAULT_PASSKEY_NAME;
    if (name.length > MAX_NAME_LENGTH) {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `name must be at most ${MAX_NAME_LENGTH} characters`
      );
    }
    const parsed = parseCredential(RegistrationCredentialSchema, req.credentialJson);
    if (!parsed || !(await consumeChallenge(deps.pool, parsed.challenge, userId))) {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid or expired passkey registration');
    }
    // The library throws on any mismatch (origin, domain, missing user
    // verification, bad attestation).
    const verification = await verifyRegistrationResponse({
      response: parsed.credential,
      expectedChallenge: parsed.challenge,
      expectedOrigin: webauthn.origins,
      expectedRPID: webauthn.rpId,
      requireUserVerification: true,
    }).catch((): VerifiedRegistrationResponse => ({ verified: false }));
    if (!verification.verified) {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid or expired passkey registration');
    }

    const { credential, credentialBackedUp } = verification.registrationInfo;
    const row = await withTransaction(deps, async ({ client, publish }) => {
      const res = await client.query<PasskeyRow>(
        `INSERT INTO auth.passkeys
           (user_id, credential_id, public_key, counter, transports, backed_up, name)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (credential_id) DO NOTHING
         RETURNING passkey_id, name, backed_up, created_at, last_used_at`,
        [
          userId,
          credential.id,
          Buffer.from(credential.publicKey),
          credential.counter,
          parsed.credential.response.transports ?? [],
          credentialBackedUp,
          name,
        ]
      );
      const inserted = res.rows[0];
      if (!inserted) {
        throw new HandlerError('ALREADY_EXISTS', 'passkey is already registered');
      }
      publishPasskeyActionTaken(publish, {
        userId,
        passkeyId: inserted.passkey_id,
        action: 'passkey.add',
      });
      return inserted;
    });
    return { passkey: rowToPasskey(row) };
  }

  async function beginPasskeyLogin(
    deps: HandlerDeps,
    _principal: Principal | null,
    _req: BeginPasskeyLoginRequest
  ): Promise<BeginPasskeyLoginResponse> {
    const options = await generateAuthenticationOptions({
      rpID: webauthn.rpId,
      userVerification: 'required',
    });
    await saveChallenge(deps.pool, options.challenge, null);
    return { optionsJson: JSON.stringify(options) };
  }

  async function finishPasskeyLogin(
    deps: HandlerDeps,
    _principal: Principal | null,
    req: FinishPasskeyLoginRequest
  ): Promise<FinishPasskeyLoginResponse> {
    const { loginCounter } = createAuthMetrics();
    // Every failure up to a verified signature is this one answer, so it says
    // nothing about which passkeys or accounts exist.
    const invalidPasskey = (): HandlerError => {
      loginCounter.inc({ outcome: 'invalid_credentials' });
      return new HandlerError('UNAUTHENTICATED', 'invalid passkey');
    };

    const parsed = parseCredential(LoginCredentialSchema, req.credentialJson);
    if (!parsed || !(await consumeChallenge(deps.pool, parsed.challenge, null))) {
      throw invalidPasskey();
    }
    const passkeyRes = await deps.pool.query<PasskeyRow>(
      `SELECT * FROM auth.passkeys WHERE credential_id = $1`,
      [parsed.credential.id]
    );
    const passkey = passkeyRes.rows[0];
    if (!passkey) {
      throw invalidPasskey();
    }
    const userRes = await deps.pool.query<UserRow>(
      `SELECT * FROM auth.users WHERE user_id = $1 AND deleted_at IS NULL`,
      [passkey.user_id]
    );
    const user = userRes.rows[0];
    if (!user) {
      throw invalidPasskey();
    }
    const publishDenied = (): Promise<void> =>
      publishLoginActionTaken(deps, {
        outcome: 'denied',
        aggregateId: user.user_id,
        actorUserId: user.user_id,
        actorEmailSnapshot: user.email,
        ipAddress: req.ipAddress,
        userAgent: req.userAgent,
      });

    const verification = await verifyAuthenticationResponse({
      response: parsed.credential,
      expectedChallenge: parsed.challenge,
      expectedOrigin: webauthn.origins,
      expectedRPID: webauthn.rpId,
      credential: {
        id: passkey.credential_id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: Number(passkey.counter),
      },
      requireUserVerification: true,
    }).catch((): Pick<VerifiedAuthenticationResponse, 'verified'> => ({ verified: false }));
    if (!verification.verified || !('authenticationInfo' in verification)) {
      await publishDenied();
      throw invalidPasskey();
    }

    // Same account gates as password login. The signature proved who is
    // asking, so the reason can be told.
    if (user.locked_until && user.locked_until > new Date()) {
      loginCounter.inc({ outcome: 'account_locked' });
      await publishDenied();
      throw new HandlerError('PERMISSION_DENIED', 'account is locked');
    }
    const current =
      user.status === 'suspended' ? ((await liftSuspensionIfExpired(deps, user)) ?? user) : user;
    if (current.status === 'suspended' || current.status === 'deactivated') {
      loginCounter.inc({ outcome: 'account_suspended' });
      await publishDenied();
      throw new HandlerError('PERMISSION_DENIED', `account is ${current.status}`);
    }
    if (!current.email_verified) {
      loginCounter.inc({ outcome: 'email_unverified' });
      await publishDenied();
      throw new HandlerError('PERMISSION_DENIED', 'email is not verified');
    }

    // No row means the passkey was removed while this login was in flight.
    const { newCounter, credentialBackedUp } = verification.authenticationInfo;
    const used = await deps.pool.query(
      `UPDATE auth.passkeys SET counter = $2, backed_up = $3, last_used_at = now()
        WHERE passkey_id = $1`,
      [passkey.passkey_id, newCounter, credentialBackedUp]
    );
    if (used.rowCount === 0) {
      await publishDenied();
      throw invalidPasskey();
    }
    return openSession(deps, current, 'passkey', req);
  }

  return {
    beginPasskeyRegistration,
    finishPasskeyRegistration,
    beginPasskeyLogin,
    finishPasskeyLogin,
    listPasskeys,
    deletePasskey,
  };
}
