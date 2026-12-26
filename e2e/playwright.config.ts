import { defineConfig, devices } from '@playwright/test';

const CI = !!process.env.CI;

export const URLS = {
  // Phase 11 follow-up: the monolith on :5000 is gone. The Fastify gateway
  // (services/gateway) is the single REST/WS edge and listens on :4000 in
  // docker-compose. Override with E2E_API_URL if a future deploy puts nginx
  // (`http://api.localhost`) or another reverse proxy in front.
  api: process.env.E2E_API_URL ?? 'http://localhost:4000',
  client: process.env.E2E_CLIENT_URL ?? 'http://localhost:3000',
  admin: process.env.E2E_ADMIN_URL ?? 'http://localhost:3001',
  rescue: process.env.E2E_RESCUE_URL ?? 'http://localhost:3002',
  // Second gateway that keeps the PRODUCTION rate limits, started only by the
  // isolated stack's `limits` profile (docker-compose.e2e.yml). The limiter spec
  // (tests/gateway-limits) skips itself when this is unset.
  limiter: process.env.E2E_LIMITER_GATEWAY_URL,
} as const;

// Saved logins. The isolated stack (scripts/e2e-isolated.mjs) points this at its
// own directory so its tokens never overwrite or reuse the dev stack's.
const AUTH_DIR = process.env.E2E_AUTH_DIR ?? '.auth';

export const AUTH_FILES = {
  adopter: `${AUTH_DIR}/adopter.json`,
  rescue: `${AUTH_DIR}/rescue.json`,
  admin: `${AUTH_DIR}/admin.json`,
} as const;

// Phase 11 follow-up — incremental un-park. #1076 aligned the gateway↔SPA
// auth contract (Bearer tokens, /me envelope, enum casing), so the UI login
// path produces a real session again and global-setup can snapshot
// storageState per role. We now un-park the legacy app-driven specs ONE
// journey at a time, validating each in CI (the `run-e2e` label, and the full
// suite on push to `main`) before adding it here — so `main` gates on real
// coverage without flipping the entire legacy suite on at once and going red.
//
// UNPARKED[project] lists the spec globs that run; every other spec under the
// project's testDir stays parked. Extend a list once its journey is green in
// CI. The still-parked specs are tracked in e2e/README.md.
const UNPARKED: Record<'client' | 'rescue' | 'admin', string[]> = {
  client: [
    '**/registration-and-login.spec.ts',
    '**/adoption-application.spec.ts',
    // ADS-865 (batch A1) — read journeys grounded in the seed, unblocked by
    // the ADS-863 RBAC grants. Each verified green in CI before listing here.
    '**/pet-discovery.spec.ts',
    '**/distance-sorted-search.spec.ts',
    '**/rescue-publishes-adopter-discovers.spec.ts',
    // cannot-apply: fixed to use the viewable 'pending' pet (adopted pets are
    // hidden → 404, no detail page to gate). session-expiry: anon /favorites →
    // Login Required.
    '**/cannot-apply-to-unavailable-pet.spec.ts',
    '**/session-expiry.spec.ts',
    // Unblocked by the applications seed (services/applications/src/db/seed.ts
    // gives John Smith a seeded application). Both tolerate the status PATCH
    // failing — they assert the dashboard reads the persisted state.
    '**/application-tracking.spec.ts',
    '**/application-status-roundtrip.spec.ts',
    // Unblocked by ADS-869 (migration 017 grants adopters self-scoped
    // notifications.update + notifications.prefs.{read,update}).
    // notification-preferences also needed the gateway route (/notifications/
    // preferences, not /users) and the `email` body field — fixed in the spec.
    '**/notification-badge-updates.spec.ts',
    '**/notification-preferences.spec.ts',
    // Batch B chat (ADS-868): unblocked by the chat seed (a John Smith ↔ Paws
    // chat) + the chat service gating on canonical chats.*/messages.* perms.
    // These post a message via API and read it back from the other side.
    '**/adopter-rescue-chat.spec.ts',
    '**/realtime-chat-propagation.spec.ts',
    // Batch H (ADS-868) — the pets user-favourites feature: proto + pets
    // handlers (add/remove/status/list-mine) + the /pets/:id/favorite[/status]
    // and /pets/favorites/user gateway routes + a 2-favourite seed for John
    // Smith. The page reads the seeded favourites; the spec deletes one and
    // watches the count drop.
    '**/swipe-and-favourite.spec.ts',
    // Batch C (ADS-868) — UI-only auth/profile journeys. No new gateway routes,
    // no CSRF (the gateway is Bearer-only), grounded in the existing John Smith
    // seed:
    // - form-validation: anonymous /register rejects a malformed email
    //   client-side (Zod) — pure UI, no backend.
    // - email-verification-gating: the seeded (verified) adopter is NOT blocked
    //   from the apply flow — a subset of the merged adoption-application path.
    // - password-reset: /forgot-password shows a confirmation; /reset-password
    //   with a bad token is rejected. Gateway already has POST
    //   /auth/forgot-password + /auth/reset-password.
    '**/form-validation-per-field.spec.ts',
    '**/email-verification-gating.spec.ts',
    '**/password-reset-flow.spec.ts',
    // ADS-871 — FULL auth round-trip via the gateway's test-gated token-peek
    // seam (E2E_TOKEN_PEEK, off in prod): register → read the emailed reset
    // token via the seam → reset → log in with the new password. Proves the
    // seam works end-to-end.
    '**/password-reset-roundtrip.spec.ts',
    // ADS-871 — login now REQUIRES a verified email. The auth Login handler
    // answers a fresh (pending_verification) account with an
    // emailVerificationRequired flag and no tokens (mirroring the 2FA flow);
    // verifying via the emailed token (read through the token-peek seam) then
    // lets login complete. register → blocked → verify → login succeeds.
    '**/email-verification-roundtrip.spec.ts',
    // Batch D (ADS-868) — rewritten from the monolith's CSRF + cookie-session
    // model to the gateway's actual Bearer contract:
    // - api-auth-contract (renamed from api-csrf-and-cookie-contract): asserts
    //   there's NO CSRF gate (a bad-creds login is 401 not 403), no /csrf-token
    //   endpoint (404), and a tokenless protected read is 401.
    // - logout-flow: a Bearer-authenticated logout revokes the refresh token
    //   (200), then the SPA falls back to "Sign in required" once wiped.
    //   (The rate-limit spec moved to the gateway-limits project below: it
    //   needs a gateway with production limits, which the e2e stack lifts.)
    '**/api-auth-contract.spec.ts',
    '**/logout-flow.spec.ts',
    // ADS-919 follow-up: the two full-stack specs the acceptance criteria
    // called for (httpOnly-cookie token storage + CSRF double-submit
    // enforcement), deferred when #1218/#1215 shipped the backend/frontend
    // halves. Both drive a real browser session against the live gateway —
    // cookie-auth-token-exfiltration proves the access/refresh tokens are
    // unreachable from in-page JS after a real login and survive a reload;
    // csrf-enforcement proves a state-changing request needs a valid
    // x-csrf-token header once the session cookie is present.
    '**/cookie-auth-token-exfiltration.spec.ts',
    '**/csrf-enforcement.spec.ts',
    // ADS-801 (Batch C / ADS-868): profile-update-persistence was re-parked
    // because authService.updateProfile called PUT /api/v1/auth/me, a route
    // that does not exist in the gateway (the real route is
    // PATCH /api/v1/users/account). Fixed in lib.auth — updateProfile now
    // calls PATCH /users/account and unwraps the { user } envelope the
    // gateway returns.
    '**/profile-update-persistence.spec.ts',
    // ADS-870 — the three journeys parked for want of a live stack, reproduced
    // and fixed against one:
    // - 2fa-login-ui: the API half was fine; the spec's /sign in/ button match
    //   became ambiguous once the social sign-in buttons landed.
    // - favourite-add-via-ui: apiService sent body-less POSTs with a JSON
    //   Content-Type, which the gateway rejects (lib.api now sends `{}`).
    // - custom-question-on-application-form: the apply form treated ANY active
    //   application as "already applied to this pet", and the rescue service
    //   refused applicants the questionnaire (applications.create may read it).
    '**/2fa-login-ui.spec.ts',
    '**/favourite-add-via-ui.spec.ts',
    '**/custom-question-on-application-form.spec.ts',
    // UI journeys — the adopter's flows driven through the browser rather than
    // the API, each of which was broken end to end before its fix landed:
    // - apply-via-ui: core questionnaire never seeded (rescue migration 013),
    //   success screen read `data.applicationId` (the view's id is `id`).
    // - chat-via-ui: lib.chat now maps the gateway's chat/message shapes and
    //   listens for `chat:message:created`.
    // - signup-and-reset-via-ui: register form's hidden phone field + missing
    //   consents; verify/reset pages posted `{ token }`.
    '**/apply-via-ui.spec.ts',
    '**/chat-via-ui.spec.ts',
    '**/signup-and-reset-via-ui.spec.ts',
    // - pet-enquiry-via-ui: "Ask a question before applying" opens a pet
    //   enquiry (no application needed) that the rescue answers from its
    //   shared inbox.
    '**/pet-enquiry-via-ui.spec.ts',
    // Manual-QA automation (CLI-011/022/052/075/090-092/103/104/122/123/130):
    // signed-out boundaries, public pages, cookie banner, cross-user isolation,
    // chat escaping and the onboarding wizard.
    '**/signed-out-visitor.spec.ts',
    '**/public-pages.spec.ts',
    '**/cookie-consent-banner.spec.ts',
    '**/cross-user-isolation.spec.ts',
    '**/chat-message-escaping.spec.ts',
    '**/onboarding-and-top-picks.spec.ts',
    // Manual-QA gap closure: every gap-*.spec.ts is a validated journey.
    '**/gap-*.spec.ts',
    // Shared account settings (lib.account): notification preferences
    // round-trip, change password / email / delete on throwaway accounts, the
    // last-staff-member erasure guard, and the read-only admin tab check.
    '**/account-settings.spec.ts',
    // 2FA set up and switched off from Settings > Security (TwoFactorSettings)
    // on throwaway adopters: enter the authenticator code, see the backup
    // codes once; then disable it with a fresh code.
    '**/2fa-setup-via-ui.spec.ts',
    // Passkeys on a throwaway adopter, with Chromium's virtual authenticator:
    // add one in Settings, sign in with it, remove it.
    '**/passkeys.spec.ts',
    // #1956: sign the rescue's agreement and read the name back from the signed PDF.
    '**/sign-adoption-agreement.spec.ts',
    // ENG-1525: the pet is renamed, or its name has an emoji, before the adopter signs.
    '**/agreement-pet-name-changes.spec.ts',
    // #1753: book, move and cancel a visit; the rescue sees the booking.
    '**/visit-booking.spec.ts',
  ],
  rescue: [
    // ADS-866 (batch A2) — rescue-staff journeys, unblocked by the ADS-863
    // RBAC grants + rescueId propagation. Page-load smokes prove the rescue
    // app's protected routes mount for rescue.manager; the invitation specs
    // assert anonymous invalid/empty-token states on /accept-invitation. Each
    // verified green in CI before listing here.
    '**/pet-listing-management.spec.ts',
    '**/staff-management.spec.ts',
    '**/staff-invitation-acceptance.spec.ts',
    '**/invitation-expiry-and-resend.spec.ts',
    // ADS-871 — staff-invitation round-trip, now COMPLETE: the register-on-
    // accept path is built (rescue AcceptInvitation RPC + auth
    // ProvisionInvitedUser RPC + POST /api/v1/invitations/accept gateway
    // route). The spec drives invite → read-token → resolve → accept (sets a
    // password) → invitee logs in → GET /api/v1/staff/me shows them as
    // verified staff of the inviting rescue.
    '**/staff-invitation-roundtrip.spec.ts',
    // Unblocked by the applications seed — the rescue (Paws) inbox now lists
    // John Smith's seeded application. Tolerant of the status PATCH failing.
    '**/application-review.spec.ts',
    // rescue-onboarding: rescue publishes a pet (createAvailablePet, same path
    // the merged adoption journey exercises) → adopter discovery feed lists it.
    // archive-adopted-pet: reads the seeded adopted pet 'Max' (now Paws-owned)
    // as Paws staff; rescue_staff has pets.read + pets.archive.
    '**/rescue-onboarding.spec.ts',
    '**/archive-adopted-pet.spec.ts',
    // Batch B chat (ADS-868): rescue staffer posts to the seeded chat, adopter
    // reads it back. Unblocked by the chat seed + canonical chat perms.
    '**/messaging-applicants.spec.ts',
    // bulk-edit-pets is a page-load smoke for /analytics (mislabeled file) —
    // same low-risk pattern as the other rescue page-loads.
    '**/bulk-edit-pets.spec.ts',
    // Batch F (ADS-868) — full-stack feature: rescue-service application-
    // questions RPCs (proto + handlers) + the /api/v1/rescues/:id/questions
    // gateway routes. A rescue admin lists (core baseline) + creates a custom
    // question and sees it on re-list.
    '**/custom-application-questions.spec.ts',
    // Still deferred (full feature build, ADS-868):
    // - 2fa-enrollment → /auth/2fa/* RPCs not built yet
    // UI journeys (see the client list):
    // - review-and-approve-via-ui: the stage panel matched no transitions for
    //   the gateway's lower-case stage, and Make Final Decision never asked
    //   approve-or-reject.
    // - add-pet-via-ui: the form sends no rescueId; pets now defaults it to
    //   the staff member's own rescue.
    '**/review-and-approve-via-ui.spec.ts',
    '**/add-pet-via-ui.spec.ts',
    // Manual-QA coverage (RES-003/004/006/022/025/050/080/101, X-010 and the
    // page-load smoke over every rescue route). Cases blocked by app bugs are
    // test.fixme in the specs themselves.
    '**/auth-guards.spec.ts',
    '**/cookie-consent.spec.ts',
    '**/page-load-smoke.spec.ts',
    '**/rescue-settings-persistence.spec.ts',
    '**/foster-coordination.spec.ts',
    '**/add-pet-validation.spec.ts',
    '**/cross-tenant-and-role-isolation.spec.ts',
    // #2451: only a rescue admin manages staff and changes the rescue's settings.
    '**/rescue-admin-role.spec.ts',
    // #1955: write the adoption agreement in Settings and turn signing on.
    '**/write-adoption-agreement.spec.ts',
    // #1947: the website widget, copied from Settings and loaded on a plain page elsewhere.
    '**/website-widget.spec.ts',
    // #1958: approve, the adopter signs on desktop and on a phone, the rescue downloads.
    '**/signed-adoption-agreement.spec.ts',
    '**/gap-*.spec.ts',
    // Shared account settings (lib.account): notification preferences
    // round-trip, change password / email / delete on throwaway accounts, the
    // last-staff-member erasure guard, and the read-only admin tab check.
    '**/account-settings.spec.ts',
    // Account journeys driven through the rescue UI on throwaway rescues:
    // - password-recovery-via-ui: "Forgot your password?" → emailed link →
    //   lib.auth's shared reset form → only the new password signs in.
    // - 2fa-login-ui: the login form's TOTP prompt (2FA enabled over the API).
    // - staff-invitation-via-ui: an invitee accepts at /accept-invitation and
    //   signs in.
    '**/password-recovery-via-ui.spec.ts',
    '**/2fa-login-ui.spec.ts',
    '**/staff-invitation-via-ui.spec.ts',
  ],
  admin: [
    // ADS-867 (batch A3) — admin journeys. superadmin storageState
    // short-circuits all permission checks (ADS-863), and the auth-route
    // rate-limit ceiling was lifted for e2e (#1083). Page-load smokes prove the
    // protected routes mount; role-boundary checks the anonymous redirect;
    // field-permission-override hits the admin-only defaults API. Routes
    // verified against apps/admin/src/App.tsx before listing.
    '**/role-boundary-enforcement.spec.ts',
    '**/field-permission-override.spec.ts',
    '**/audit-log-and-settings.spec.ts',
    '**/user-and-rescue-moderation.spec.ts',
    '**/content-moderation-queue.spec.ts',
    '**/support-ticket-triage.spec.ts',
    '**/blog-post-publishing.spec.ts',
    // Batch E (ADS-868) — new gateway routes. bulk-user-actions exercises the
    // /api/v1/admin/users surface (list, detail, PATCH :id/action suspend|
    // reactivate) wired in services/gateway/src/routes/users.ts onto the
    // existing auth admin RPCs.
    '**/bulk-user-actions.spec.ts',
    // Batch G (ADS-868) — full 2FA feature: proto + auth setup/enable/disable
    // handlers (otplib TOTP) + login enforcement (LoginResponse.
    // two_factor_required) + /auth/2fa/* gateway routes + the lib.auth login
    // prompt. Runs on a throwaway account so the enabled 2FA can't leak into
    // a shared persona's login.
    '**/2fa-enrollment.spec.ts',
    // UI journeys (see the client list):
    // - suspend-user-via-ui: Users page → detail panel → Suspend User.
    // - publish-blog-post-via-ui: the gateway never wired its CMS client, so
    //   every /api/v1/cms/* route 404'd until index.ts created it.
    '**/suspend-user-via-ui.spec.ts',
    '**/publish-blog-post-via-ui.spec.ts',
    // Manual-QA coverage (ADM-003/004/010-170/024/041/074/075/092/140/171). Cases
    // blocked by app bugs (broadcast, sanction) are test.fixme in the specs.
    '**/admin-pages-load.spec.ts',
    '**/admin-access-control.spec.ts',
    '**/admin-broadcast-notification.spec.ts',
    '**/admin-privacy-export.spec.ts',
    '**/admin-user-role-change.spec.ts',
    '**/admin-pet-unpublish.spec.ts',
    '**/admin-moderation-sanction.spec.ts',
    '**/gap-*.spec.ts',
    // Shared account settings (lib.account): notification preferences
    // round-trip, change password / email / delete on throwaway accounts, the
    // last-staff-member erasure guard, and the read-only admin tab check.
    '**/account-settings.spec.ts',
    // Account journeys driven through the admin UI on a throwaway admin
    // (createThrowawayAdmin), never the seeded super admin:
    // - password-recovery-via-ui: "Forgot your password?" → emailed link →
    //   lib.auth's shared reset form → only the new password signs in.
    // - 2fa-login-ui: the login form's TOTP prompt (2FA enabled over the API).
    '**/password-recovery-via-ui.spec.ts',
    '**/2fa-login-ui.spec.ts',
  ],
};

// Run exactly the listed specs — or nothing (a never-matching pattern) when a
// project has no validated journeys yet, keeping it fully parked.
const onlyUnparked = (specs: string[]): Array<string | RegExp> =>
  specs.length > 0 ? specs : [/$a^/];

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  // E2E_WORKERS overrides the default (scripts/e2e-isolated.mjs sets it locally).
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI
    ? [['list'], ['html', { open: 'never' }], ['github']]
    : [['list'], ['html', { open: 'never' }]],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // Built bundles (the isolated stack) register a PWA service worker that
    // caches /api/v1/pets responses between tests; the dev servers never do.
    ...(process.env.E2E_BLOCK_SERVICE_WORKERS === '1' ? { serviceWorkers: 'block' as const } : {}),
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    extraHTTPHeaders: {
      'x-e2e-run': process.env.E2E_RUN_ID ?? 'local',
    },
  },
  projects: [
    {
      // Direct gateway probe — proves the API edge is reachable, the
      // seeded personas resolve, and the auth login contract returns the
      // documented shape. This is the only meaningful signal until the
      // UI / API surface is reworked against the gateway's new contract.
      name: 'gateway-smoke',
      testDir: './tests/gateway-smoke',
      use: { baseURL: URLS.api },
    },
    {
      // Rate-limiter behaviour against a gateway with PRODUCTION limits. API
      // only (no browser, no storageState). Skips unless E2E_LIMITER_GATEWAY_URL
      // is set, which only the isolated stack's `limits` profile does.
      name: 'gateway-limits',
      testDir: './tests/gateway-limits',
    },
    {
      // ADS-1326: axe-core smoke coverage, one project per app. app.client runs
      // logged out (its spec signs in for the adopter's own pages); rescue and
      // admin start signed in as their seeded role. Tolerated violations are
      // listed per rule and per page in tests/a11y/known-violations.ts.
      name: 'a11y',
      testDir: './tests/a11y',
      testMatch: ['**/axe-smoke.spec.ts', '**/reflow-320.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.client,
      },
    },
    {
      name: 'a11y-rescue',
      testDir: './tests/a11y',
      testMatch: ['**/axe-rescue.spec.ts', '**/reflow-320.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.rescue,
        storageState: AUTH_FILES.rescue,
      },
    },
    {
      name: 'a11y-admin',
      testDir: './tests/a11y',
      testMatch: ['**/axe-admin.spec.ts', '**/reflow-320.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.admin,
        storageState: AUTH_FILES.admin,
      },
    },
    // Mobile: touch-emulated phone profiles (Pixel 7, Chromium) for each app, so
    // `(pointer: coarse)` / `(hover: none)` rules run and the sideways-scroll
    // gate in tests/mobile applies at a real phone width.
    {
      name: 'mobile-client',
      testDir: './tests/mobile',
      testMatch: ['**/no-horizontal-scroll.spec.ts', '**/tap-targets-client.spec.ts'],
      use: { ...devices['Pixel 7'], baseURL: URLS.client },
    },
    {
      name: 'mobile-rescue',
      testDir: './tests/mobile',
      testMatch: ['**/no-horizontal-scroll.spec.ts', '**/tap-targets-rescue.spec.ts'],
      use: { ...devices['Pixel 7'], baseURL: URLS.rescue, storageState: AUTH_FILES.rescue },
    },
    {
      name: 'mobile-admin',
      testDir: './tests/mobile',
      testMatch: ['**/no-horizontal-scroll.spec.ts', '**/tap-targets-admin.spec.ts'],
      use: { ...devices['Pixel 7'], baseURL: URLS.admin, storageState: AUTH_FILES.admin },
    },
    // Phone smoke: the existing @smoke journeys of each app, run as a touch Pixel 7
    // (Chromium). `grep` keeps these projects to @smoke tests only, so a full run
    // does not repeat the whole suite on a phone. One project per app because the
    // baseURL and saved login differ; the device is the same. A journey that
    // fails here is a mobile bug or a desktop-only selector, never a reason to skip.
    ...(['client', 'rescue', 'admin'] as const).map(app => ({
      name: `phone-${app}`,
      testDir: `./tests/${app}`,
      testMatch: onlyUnparked(UNPARKED[app]),
      grep: /@smoke/,
      use: {
        ...devices['Pixel 7'],
        baseURL: URLS[app],
        storageState: AUTH_FILES[app === 'client' ? 'adopter' : app],
      },
    })),
    // WebKit (iPhone 14) is opt-in: CI installs Chromium only. Run it with
    // `E2E_WEBKIT=1` after `playwright install webkit`.
    ...(process.env.E2E_WEBKIT
      ? [
          {
            name: 'mobile-webkit-client',
            testDir: './tests/mobile',
            use: { ...devices['iPhone 14'], baseURL: URLS.client },
          },
        ]
      : []),
    // Each project runs only its UNPARKED specs (see above); the rest stay
    // parked. global-setup logs in every role via the UI and writes its
    // storageState, so a project starts authenticated as soon as it's
    // un-parked.
    {
      name: 'client',
      testDir: './tests/client',
      testMatch: onlyUnparked(UNPARKED.client),
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.client,
        storageState: AUTH_FILES.adopter,
      },
    },
    {
      name: 'rescue',
      testDir: './tests/rescue',
      testMatch: onlyUnparked(UNPARKED.rescue),
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.rescue,
        storageState: AUTH_FILES.rescue,
      },
    },
    {
      name: 'admin',
      testDir: './tests/admin',
      testMatch: onlyUnparked(UNPARKED.admin),
      use: {
        ...devices['Desktop Chrome'],
        baseURL: URLS.admin,
        storageState: AUTH_FILES.admin,
      },
    },
  ],
});
