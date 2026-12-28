// SET fragment for auth.users that drops a requested email change, so its link stops working.
// Used once the change is settled, and whenever the password is set: a change asked for under
// the old password does not carry over to the new one.
export const CLEAR_PENDING_CHANGE = `pending_email = NULL,
              email_change_token_hash = NULL,
              email_change_expires_at = NULL,
              updated_at = now()`;
