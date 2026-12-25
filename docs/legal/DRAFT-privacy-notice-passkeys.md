# DRAFT: privacy notice change for passkeys

**Status: draft for the owner to approve. Not published and not served by the gateway.**
Do not merge this text into `docs/legal/privacy.md` until the owner (and the DPO) approve it.

## Suggested changes

**Section 2 (What we collect), "Account security".** Replace the bullet with:

> - **Account security:** sign-in history, failed sign-in attempts, and — if you turn them on —
>   two-factor authentication data and passkeys. For each passkey we store a public key, the name
>   you give it, basic technical details (such as whether it is synced between your devices), and
>   when it was added and last used. Your fingerprint, face or PIN is checked by your own device and
>   is never sent to us.

**Section 4 (Your rights), "Request a copy of your data".** Change "It does not yet include
applications, messages, or swipe history" to:

> It does not yet include applications, messages, swipe history, or passkey details

**Section 5 (Retention).** Add a row to the table:

> | Passkeys | Until you remove them, reset your password, or your account is erased |

## Notes for the approver

- Lawful basis: contract (Art. 6(1)(b)), the same as the rest of the account data. No biometric
  data is processed by us, so Article 9 should not apply. Please confirm.
- Publishing means bumping the version in `docs/legal/privacy.md` and `PRIVACY_VERSION` in
  `services/gateway/src/routes/legal.ts`. Every existing user is then asked to accept the policy
  again at their next sign-in.
- The adoption agreements draft (`DRAFT-privacy-notice-agreements.md`) is also waiting. Publishing
  both together asks people once instead of twice.
- The terms and the cookies policy need no change: passkeys add no cookies, and the terms already
  cover "your credentials".
- The data export leaves passkeys out today. If it gains them, drop the section 4 change.
