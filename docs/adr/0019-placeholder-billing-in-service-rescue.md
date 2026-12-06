# ADR 0019 — Keep placeholder billing inside service.rescue

- Status: Accepted
- Date: 2026-12-06
- Scope: `services/rescue` (billing tables, `ApplyBillingEvent`, `ClearRescuePlanOverride`),
  `services/gateway/src/routes/billing-webhook.ts` and `src/billing/`, `packages/config-secrets`
  (`loadBillingConfig`), `packages/proto` (rescue), `packages/lib.types` (`PLAN_CATALOGUE`,
  billing permissions)
- Linear: —
- Supersedes / Superseded by: — (reverses the "no monetisation" stance in
  `docs/backend/product-requirements.md`, `docs/production-readiness-review.md` and
  `docs/frontend/app-rescue-prd.md`, which are updated with this ADR)

## Context

Rescues could not pay for anything. A plan (`free`, `growth`, `professional`) was set only by a platform
admin, through `PATCH /api/v1/admin/rescues/:rescueId/plan`, and the docs said payments were out of
scope. The owner has now decided to build a placeholder billing path (issue #2354) so that the rest of
the product can be built and tested against it before there is a payment account.

Fixed facts at the time of this decision:

- There is no Stripe account, no prices, and no decision on VAT. The owner does not expect to be
  VAT-registered for a while.
- Plan limits are enforced in the rescue and pets services and are already read from
  `@adopt-dont-shop/lib.types`. An expired paid plan already reads as free.
- A manually assigned plan must keep working, and must not be undone by billing.
- The gateway is the only public HTTP surface; services reach each other over gRPC.

## Decision

1. **Billing lives inside `service.rescue`.** Billing state is two small tables in the `rescue` schema
   (`billing_subscriptions` and `billing_events`) and one column (`rescues.plan_override`). A plan change
   and the billing event that caused it commit in one transaction. No new service, no new schema.
2. **The gateway terminates the webhook; the rescue service decides.** `POST /api/v1/webhooks/stripe`
   verifies a Stripe-style signature on the raw body, maps the event onto a normalised request, and calls
   `ApplyBillingEvent` as a signed system principal that holds `rescue.billing.events.apply`. No user role
   holds that permission. The webhook path is public and CSRF-exempt for that path only.
   People reach billing through `rescue.billing.read` and `rescue.billing.manage`. Auth grants neither
   to any role: the gateway derives them per request for a full `rescue_staff` member who is a rescue
   admin (with the other admin-only permissions), so volunteers, non-admin staff and platform admins
   do not hold them, and the handler still checks the caller's own rescue.
3. **No Stripe SDK and no network call in this phase.** Signature handling is HMAC-SHA256 in the
   gateway. A stub checkout and a dev-only route that fires a signed fake event stand in for Stripe. The
   stub checkout is `POST /api/v1/rescues/:rescueId/billing/checkout-session`: it needs
   `rescue.billing.manage` for that rescue, is rate limited, and only accepts return URLs on an origin
   in `CORS_ORIGIN`. It returns a stub session and records the plan and any promotion code in the audit
   trail; it never changes the rescue's plan. `GET /api/v1/rescues/:rescueId/billing` (needs `rescue.billing.read`) reports where the subscription stands, with no provider ids, prices or promotion codes, for the Plan page. A plan can be bought only when it is published and has a
   price, so every checkout is refused (`FAILED_PRECONDITION`) until prices are set. The dev
   route needs `BILLING_DEV_WEBHOOK=true` and `NODE_ENV` of exactly `development` or `test`.
4. **Double gate, off by default.** `BILLING_ENABLED=false` (backend) and the Statsig gate
   `rescue_billing_enabled` (frontend). A live Stripe key (`sk_live_`, `rk_live_`) refuses boot in every
   environment.
5. **Plans stay in code.** `PLAN_CATALOGUE` in `lib.types` holds each plan's `status` and optional monthly
   price in pence; limits and features stay in `PLAN_LIMITS`. No plan has a price yet (`pricing: null`), so
   nothing can be bought and the apps say "Pricing to be confirmed". Prices are set in a later change; no
   price appears in production code until then. No plan table, no plan editor.
6. **Money.** Monthly, GBP, plain pence. No VAT is charged or shown. **VAT must be revisited before
   billing goes live, and on VAT registration.**
7. **Plan rules.**
   - The admin override wins. A hand-set plan is marked `plan_override`; while it is set, billing
     events record the subscription but never change the plan. An admin can remove the override, which
     puts the plan back in line with the stored subscription.
   - Cancelling or downgrading takes effect at period end: the paid plan stays until `plan_expires_at`,
     which is set from the period end, and then reads as free. Nothing is deleted or hidden when a rescue
     is over the lower plan's limits; only additions are blocked, as before.
   - A failed payment starts a 7-day grace period from the first failure, then the plan expires.
   - Events are idempotent (the provider event id is the primary key). An event older than the last one
     applied is ignored. The cancellation of a subscription other than the stored one is ignored, and a
     different subscription replaces the stored one only when it is being created or the stored one is
     canceled.
8. **Who can pay.** A rescue admin (see issue #2451), not every staff member.

Out of scope: real charges, live keys, Stripe Tax, invoices and the customer portal, live promotion codes,
proration, dunning emails, refunds, fraud and chargeback handling (#2455), annual plans, and a plan
editor.

## Consequences

### Positive

- Everything downstream (plan pages, upgrade flow, the admin Plan tab) can be built and tested without
  an account.
- One transaction per billing event: no window where a subscription and a plan disagree.
- Nothing can be bought, charged or exposed by accident: two gates, a boot-time live-key refusal, and a
  dev route that cannot boot outside development or test.

### Negative / accepted costs

- Payment concerns sit in the rescue service. If billing grows (several providers, invoicing, tax) it
  should move to its own service; the tables are keyed by rescue and hold no personal data, so that
  move is a copy, not a rewrite.
- A price or limit change needs a deploy, because plans are in code.
- The stub proves the wiring, not Stripe's behaviour. Real events must be re-checked against the
  mapper when an account exists. In particular the webhook endpoint must deliver
  `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.
- Until the rescue admin role (#2451) lands, "who can pay" is not enforced by a role.

### Follow-on work

- Promotion codes wired to Stripe (#2446), Stripe Tax (#2447), invoices and the customer portal (#2448),
  fraud and chargebacks (#2455): all need a real Stripe account.
- Prices, and the VAT decision, before going live.
- Wire the three billing variables through `docker-compose.prod.yml` and `deploy.yml`'s secret
  materialisation; today only the dev compose file passes them.

## Alternatives considered

**A new `service.billing`.** Cleaner separation, but a whole new service, schema and deploy unit before
there is anything to charge for, and the plan write would cross a service boundary and lose the single
transaction. Rejected for the placeholder; revisit if billing grows.

**Plans in the database with an admin editor (Option B in #2354).** Edits without a deploy, but it moves
enforcement in two services onto a database read, adds a proto, caching and an admin UI. Plans stay in
code; the plan shape is a subset of such a row, so moving later is additive.

**Using the Stripe SDK in test mode now.** Needs an account and a key that does not exist yet, and puts a
network dependency in the placeholder.

## Compliance

- Tests: `services/rescue/src/grpc/billing-handlers.test.ts`, `services/gateway/src/billing/*.test.ts`,
  `services/gateway/src/routes/billing-webhook.test.ts`, and the gateway and `config-secrets` config tests.
- `pnpm check:permission-casts`, `check:proto-breaking` and `check:openapi-fresh` cover the contract.
- Review: any PR that adds a way to take money, shows a price, or enables the dev route outside
  development or test must supersede or amend this ADR.
