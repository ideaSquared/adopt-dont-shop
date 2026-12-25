// SQL for auth.passkeys and auth.webauthn_challenges.

import type { Pool } from 'pg';

type Db = Pick<Pool, 'query'>;

const CHALLENGE_TTL_MINUTES = 5;

export type PasskeyRow = {
  passkey_id: string;
  user_id: string;
  credential_id: string;
  public_key: Buffer;
  // bigint, which pg returns as a string.
  counter: string;
  transports: string[];
  backed_up: boolean;
  name: string;
  created_at: Date;
  last_used_at: Date | null;
};

// `userId` is null for a login challenge. Abandoned ceremonies leave their row
// behind, so each new one clears out what has expired.
export async function saveChallenge(
  db: Db,
  challenge: string,
  userId: string | null
): Promise<void> {
  await db.query(`DELETE FROM auth.webauthn_challenges WHERE expires_at <= now()`);
  await db.query(
    `INSERT INTO auth.webauthn_challenges (challenge, user_id, expires_at)
     VALUES ($1, $2, now() + $3::interval)`,
    [challenge, userId, `${CHALLENGE_TTL_MINUTES} minutes`]
  );
}

// Deleting the row is what makes a challenge single-use: of two concurrent
// replays only one gets it back. The user must match, so a login challenge
// cannot finish a registration, nor one user's challenge another's.
export async function consumeChallenge(
  db: Db,
  challenge: string,
  userId: string | null
): Promise<boolean> {
  const res = await db.query(
    `DELETE FROM auth.webauthn_challenges
      WHERE challenge = $1 AND user_id IS NOT DISTINCT FROM $2::uuid AND expires_at > now()`,
    [challenge, userId]
  );
  return res.rowCount === 1;
}

// Drops every passkey and any registration in progress. For account recovery
// and erasure: whoever registered them must not be able to sign in again.
export async function deleteAllPasskeys(db: Db, userId: string): Promise<number> {
  await db.query(`DELETE FROM auth.webauthn_challenges WHERE user_id = $1`, [userId]);
  const res = await db.query(`DELETE FROM auth.passkeys WHERE user_id = $1`, [userId]);
  return res.rowCount ?? 0;
}
