import { chromium, request, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { AUTH_FILES, URLS } from './playwright.config';
import { fetchCsrfToken } from './helpers/csrf';
import { devStackRefusal } from './helpers/dev-stack-guard';
import { ROLES, type RoleKey } from './fixtures/roles';
import { loginViaUI } from './helpers/auth';

const HEALTH_BUDGET_MS = 90_000;
const HEALTH_INTERVAL_MS = 1_500;

async function waitForUrl(url: string, label: string): Promise<void> {
  const ctx = await request.newContext({ ignoreHTTPSErrors: true });
  const deadline = Date.now() + HEALTH_BUDGET_MS;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const response = await ctx.get(url, { timeout: 5_000 });
      if (response.status() >= 200 && response.status() < 500) {
        await ctx.dispose();
        return;
      }
      lastError = new Error(`status ${response.status()}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(r => setTimeout(r, HEALTH_INTERVAL_MS));
  }
  await ctx.dispose();
  throw new Error(
    `Timed out after ${HEALTH_BUDGET_MS}ms waiting for ${label} (${url}). ` +
      `Last error: ${lastError instanceof Error ? lastError.message : String(lastError)}. ` +
      `Hint: ensure 'pnpm docker:dev:detach' is running and ports 3000/3001/3002/4000 are free.`
  );
}

async function probeApiLogin(roleKey: RoleKey): Promise<void> {
  // Hit the gateway's login endpoint directly first so a credential / gateway
  // failure surfaces as a sharp error before we spend time driving the UI.
  // ADS-919: login enforces the CSRF double-submit and returns the session as
  // httpOnly cookies, so we do the GET /api/v1/csrf-token → x-csrf-token
  // handshake and assert on `response.ok()` (not a body token).
  const role = ROLES[roleKey];
  const ctx = await request.newContext({ baseURL: URLS.api });
  try {
    const csrfToken = await fetchCsrfToken(ctx);
    const response = await ctx.post('/api/v1/auth/login', {
      data: { email: role.email, password: role.password },
      headers: { 'x-csrf-token': csrfToken },
      timeout: 15_000,
    });
    if (!response.ok()) {
      const body = await response.text();
      throw new Error(
        `API probe login failed for ${roleKey} (${role.email}): ${response.status()} ${body.slice(0, 500)}`
      );
    }
  } finally {
    await ctx.dispose();
  }
}

async function loginAndPersist(roleKey: RoleKey): Promise<void> {
  // Drive a real UI login through the app's /login form, then snapshot the
  // resulting session (Bearer token pair + user in localStorage) to
  // storageState. Each project reuses its role's file so specs start
  // authenticated. This is only possible post-#1076 — the gateway↔SPA auth
  // contract (Bearer tokens, /me envelope, enum casing) had to be aligned
  // before the UI login path produced a usable session.
  const role = ROLES[roleKey];
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: role.appUrl });
    const page = await context.newPage();

    // Diagnostics: a UI-login failure otherwise surfaces only as a blind
    // `waitForURL` timeout. Capture the browser console, page errors, and
    // the auth network round-trips so the CI log reveals the actual cause
    // (thrown auth error vs. cold-compile/fill not registering vs. redirect).
    const consoleLogs: string[] = [];
    page.on('console', msg => consoleLogs.push(`[${msg.type()}] ${msg.text()}`));
    page.on('pageerror', err => consoleLogs.push(`[pageerror] ${err.message}`));
    const authResponses: Array<Promise<string>> = [];
    page.on('response', resp => {
      const url = resp.url();
      if (/\/auth\/login|\/csrf-token|\/auth\/me/.test(url)) {
        authResponses.push(
          (async () => {
            let body = '<unreadable>';
            try {
              body = (await resp.text()).slice(0, 300);
            } catch {
              /* keep placeholder */
            }
            return `${resp.request().method()} ${url} -> ${resp.status()} ${body}`;
          })()
        );
      }
    });

    try {
      await loginViaUI(page, role.email, role.password);
    } catch (error) {
      const emailValue = await page
        .getByLabel(/email/i)
        .first()
        .inputValue()
        .catch(() => '<no field>');
      const passwordLen = await page
        .getByLabel(/password/i)
        .first()
        .inputValue()
        .then(v => String(v.length))
        .catch(() => '<no field>');
      const submitDisabled = await page
        .getByRole('button', { name: /^(sign in|log ?in)$/i })
        .first()
        .isDisabled()
        .catch(() => '<no button>');
      const alerts = await page
        .locator('[role="alert"]')
        .allTextContents()
        .catch(() => [] as string[]);
      const network = (await Promise.all(authResponses.map(p => p.catch(() => '<err>')))).join(
        '\n'
      );
      console.error(`\n===== UI LOGIN DIAGNOSTICS (${roleKey} @ ${role.appUrl}) =====`);
      console.error(`current URL : ${page.url()}`);
      console.error(
        `email field : "${emailValue}"  password len: ${passwordLen}  submit disabled: ${submitDisabled}`
      );
      console.error(`visible alerts: ${JSON.stringify(alerts)}`);
      console.error(`auth network:\n${network || '  (no auth/csrf responses observed)'}`);
      console.error(`console:\n${consoleLogs.join('\n') || '  (none)'}`);
      console.error(`============================================================\n`);
      throw error;
    }

    // Suppress first-run onboarding overlays for the seeded session. The client
    // app's SwipeOnboarding is a global, pointer-intercepting modal that pops
    // ~1s after load for a logged-in adopter and would flakily block clicks in
    // interactive specs (e.g. the profile "Save Changes" button). Seeded e2e
    // users are not onboarding, so bake the "seen" marker into the captured
    // storageState. Harmless on the admin/rescue origins, which don't read it.
    await page.evaluate(() => {
      try {
        localStorage.setItem('hasSeenSwipeOnboarding', 'true');
      } catch {
        // localStorage can be unavailable on some origins — ignore.
      }
    });

    const filePath = resolve(import.meta.dirname, AUTH_FILES[roleKey]);
    mkdirSync(dirname(filePath), { recursive: true });
    await context.storageState({ path: filePath });
    await context.close();
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const refusal = devStackRefusal(URLS.api, process.env);
  if (refusal) {
    throw new Error(refusal);
  }

  const skipHealth = process.env.E2E_SKIP_HEALTH === '1';
  if (!skipHealth) {
    await Promise.all([
      // Gateway health path is `/health/simple` (services/gateway/src/server.ts).
      waitForUrl(`${URLS.api}/health/simple`, 'service.gateway'),
      waitForUrl(URLS.client, 'app.client'),
      waitForUrl(URLS.admin, 'app.admin'),
      waitForUrl(URLS.rescue, 'app.rescue'),
    ]);
  }

  if (process.env.E2E_SKIP_AUTH === '1') {
    return;
  }

  const roles: RoleKey[] = ['adopter', 'rescue', 'admin'];
  for (const role of roles) {
    await probeApiLogin(role);
    await loginAndPersist(role);
  }
}
