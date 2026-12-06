# Rotate the billing webhook secret

> **Audience:** on-call, shell access on the prod host, no context.
> **Last reviewed:** 2026-12-06
> **Related alerts:** _none — manual trigger_ (a leaked secret, or a scheduled rotation)

**Status of billing today.** Billing is a placeholder: it is off unless `BILLING_ENABLED=true`, and the
prod and staging compose files do not pass the billing variables, so it is **off in production**. This
runbook is for when billing has been wired through and turned on (see
[ADR 0019](../adr/0019-placeholder-billing-in-service-rescue.md)). If `BILLING_ENABLED` is not `true` on the
gateway, there is nothing to rotate; stop.

## Symptoms

- `STRIPE_WEBHOOK_SECRET` was exposed (committed, pasted, logged) and must be replaced.
- Billing webhooks are answered `400 invalid signature`: `billing webhook signature rejected` in the
  gateway log, and the provider shows failing deliveries. Check the secret matches first.
- A scheduled rotation.

## Preconditions

- Prod SSH, `cd /opt/ads/production`, `docker compose -f docker-compose.prod.yml` (see the shared list in
  [`README.md`](./README.md#preconditions)).
- Access to the GitHub Actions repository secrets, the source of truth `deploy.yml` re-materialises from.
- Access to the payment provider's webhook endpoint settings.
- If you cannot do all three, escalate now.

## Triage in 60 seconds

1. Is billing on? `docker compose -f docker-compose.prod.yml exec service-gateway printenv BILLING_ENABLED`
   Expected: `true`. Anything else: billing is off here; this runbook does not apply.
2. Do the gateway and the rescue service both have a secret? The gateway verifies signatures. The rescue
   service refuses to boot with billing on and no secret, so **both** need the value, and it must be the same.
   `STRIPE_WEBHOOK_SECRET_FILE` (a mounted secret file) is read in preference to a plain
   `STRIPE_WEBHOOK_SECRET`; setting both is an error.

## Blast radius

- **Rotating the secret does not log anyone out and does not touch plans.** It only changes which
  signatures the webhook accepts.
- Between the provider switching to the new secret and the gateway restarting with it, the gateway
  answers `400`. The provider retries failed deliveries for days, and every event is idempotent (the
  provider event id is stored), so nothing is lost or applied twice.
- Never use a value from another environment. `STRIPE_SECRET_KEY` is not used in this phase, and a live
  key (`sk_live_`, `rk_live_`) refuses boot.

## Mitigation

The provider can send two signatures at once while a secret is being rolled, and the gateway accepts a
request when **any one** signature matches. So roll the secret at the provider first, then deploy the new
value inside the overlap window, and no delivery is rejected.

1. **Roll the secret at the provider** (webhook endpoint settings, "roll secret"). Keep the old secret
   valid for the overlap period the provider offers, and note its expiry. Copy the new value off the
   provider page; do not paste it into chat or a ticket.
2. **Update the GitHub Actions secret** `STRIPE_WEBHOOK_SECRET` to the new value.
3. **Redeploy** so `deploy.yml` re-materialises the secret file and restarts the containers that read it:
   `gh workflow run deploy.yml`. Both `service-gateway` and `service-rescue` must restart. (The file name,
   `stripe_webhook_secret` by the convention of the other secrets, and the deploy wiring do not exist yet;
   they are follow-on work in ADR 0019. Check the compose file for the real mount.)
4. Confirm the endpoint still lists exactly these events, since the mapper needs all three:
   `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`.
5. **Under active compromise**, edit the host file first for speed, restart both services, then do steps
   1 to 3 so the next deploy does not revert it:
   `docker compose -f docker-compose.prod.yml up -d service-gateway service-rescue`.

## Verify

1. Both services are healthy: `docker compose -f docker-compose.prod.yml ps service-gateway service-rescue`
   Expected: `Up (healthy)`.
2. Send the provider's "test webhook" to the endpoint. Expected: the provider shows `200`, and the gateway
   log shows one of `billing webhook event ignored` (a test event of a type the mapper does not handle),
   `billing webhook event applied`, or `billing webhook event for unknown rescue`. Any of the three means
   the signature was accepted.
3. No `billing webhook signature rejected` lines for 10 consecutive minutes after the restart, apart from
   deliveries signed only with the old secret after its expiry.

## Rollback

If deliveries fail with the new value, put the previous value back in the GitHub secret and redeploy. This
only works while the provider still accepts the old secret; once it has expired, roll again and repeat.
Nothing is lost while deliveries fail: the provider retries.

## Escalate

Escalate if deliveries still fail 30 minutes after a verified redeploy, or if you suspect the secret was
used to forge events (a plan changed with no matching provider delivery). Hand over the audit rows for
`rescue.actionTaken` with `source: billing`, and the gateway log lines above.

## Capture

The provider's delivery log (status, timestamps), the gateway log lines `billing webhook signature
rejected` and `billing webhook event applied`, the time of each step, and the audit events for any plan
changed in the window. Never capture the secret value.

## Related

[ADR 0019](../adr/0019-placeholder-billing-in-service-rescue.md),
[`secret-rotation-emergency.md`](./secret-rotation-emergency.md) (other secrets and the shared procedure),
`docs/env-reference.md` (the billing variables).
