# @adopt-dont-shop/lib.auth

## Purpose

Authentication and authorization for the frontend apps. Wraps `lib.api` with
user-facing auth flows (login, registration, sessions, password/email,
two-factor), a React `AuthProvider` + `useAuth` hook, permission providers +
hooks, and drop-in login/register UI components.

## Location in the architecture

See [`docs/README.md`](../../docs/README.md#libraries) for where the shared
libraries sit. Builds on [`@adopt-dont-shop/lib.api`](../lib.api/README.md)
(HTTP transport) and pairs with
[`@adopt-dont-shop/lib.permissions`](../lib.permissions/README.md) (RBAC).
Tokens are never JS-readable: the gateway sets `accessToken` / `refreshToken`
as HttpOnly cookies plus a non-HttpOnly `hasSession` marker cookie, and
`lib.api` sends `credentials: 'include'` on every request. This library never
reads or writes a token; it tracks session state from the `hasSession` marker.

On the three staging hostnames only, `AuthProvider` also signs in from a
`#demo-email=…&demo-password=…` fragment, which the staging simulator
(`apps/dev`) puts in the link it opens, and removes it from the address
(`src/utils/demo-login.ts`). It accepts only the generated
`demo-xxxxxxxxxx@example.com` accounts the ops service's demo recipes make, so
a link cannot sign anyone in to a real account, and it does nothing elsewhere,
production included.

## Scripts

```bash
pnpm dev          # tsc --watch
pnpm build        # tsc → dist/
pnpm test         # Vitest (run mode)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Public API / exports

The canonical list lives in [`src/index.ts`](src/index.ts):

- **Services**: `AuthService` (class) + `authService` (singleton) — session
  (`login`, `register`, `logout`, `refreshToken`, `getCurrentUser`,
  `isAuthenticated`), profile (`getProfile`, `updateProfile`, `deleteAccount` —
  step-up auth per ADS-592), password/email (`forgotPassword`, `resetPassword`,
  `changePassword`, `verifyEmail`, `resendVerificationEmail`), two-factor
  (`twoFactorSetup` / `Enable` / `Disable` / `RegenerateBackupCodes`),
  `loginWithPasskey`, and
  session state (`isAuthenticated()` reads the `hasSession` marker cookie;
  `clearTokens()` clears it on a 401). `register` returns
  `{ user, message }` and requires email verification before login — route to a
  "check your email" screen, not a session.
- **Passkeys**: `listPasskeys`, `addPasskey` (re-checks the password and TOTP
  code), `removePasskey`, `passkeysSupported`, and `isPasskeyPromptDismissed` /
  `isPasskeyAlreadyAdded` to read the browser's errors. `LoginForm` shows
  "Sign in with a passkey" when the browser supports it. A passkey only works on
  the domain the auth service is configured for, so it cannot be used on
  `localhost` against staging (`pnpm dev:web:staging`).
- **React**: `AuthProvider` / `AuthContext` / `useAuth`, `PermissionsProvider` /
  `usePermissions`, `useHasPermission` / `useHasAnyPermission` /
  `useHasAllPermissions`, `useOneTimeUrlToken(paramName = 'token')` (captures a
  single-use URL token once and strips it from the address bar; needs
  `react-router`, a peer dependency), `PermissionGate`, and the UI components (`AuthLayout`,
  `LoginForm`, `RegisterForm`, `SocialSignInButtons`, `TwoFactorSettings`,
  `BackupCodesReveal`, and `ForgotPasswordForm` / `ResetPasswordForm`, and the
  route-level `ForgotPasswordPage` / `ResetPasswordPage` that the rescue and
  admin apps mount at `/forgot-password` and `/reset-password`; app.client
  keeps its own pages). `SanctionBannerHost` is the account-sanction banner bound to the
  shared `apiService`, with toast feedback on acknowledge; each app mounts it in its layout.
- **Utilities**: `isSafeRedirectPath` — open-redirect guard for post-login
  redirect targets (same-origin paths only); `redirectTargetFromState` — reads
  the safe post-login path, query and hash from the `location.state.from` a
  route guard sets (falls back to `/`); `NewPasswordSchema` /
  `NEW_PASSWORD_HINT` — the one rule every "set a new password" form applies
  (`StrongPasswordSchema` from lib.validation, capped at the gateway's 128
  characters); `classifyFailure` / `rateLimitMessage` — how the forgot-password
  forms read a failed reset request (429 surfaces, other 4xx look like "sent").
- **Types**: `User`, `LoginRequest`, `RegisterRequest`, `AuthResponse`, the
  two-factor response types, `RescueRole`, `Permission`, `rolePermissions`.

## Environment variables consumed

None directly — the underlying `lib.api` client resolves the API base URL. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest + React Testing Library — the service is tested against a mocked
`lib.api`, and the provider/hooks + UI components with RTL. See
[`docs/testing.md`](../../docs/testing.md) for anything not
library-specific.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.

<!-- CONSUMERS:START (auto-generated by scripts/generate-dependency-docs.mjs — do not edit by hand) -->

## Consumers

5 workspace package(s) depend on this library. See [lib.auth-consumers.md](../../docs/libraries/lib.auth-consumers.md) for the auto-generated list — check it before making a breaking change.
<!-- CONSUMERS:END -->
