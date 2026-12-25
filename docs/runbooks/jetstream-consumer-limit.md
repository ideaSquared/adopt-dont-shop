# JetStream Consumer Limit Reached

> **Audience:** on-call, shell access on the host, no context.
> **Last reviewed:** 2026-12-25
> **Related alerts:** `JetStreamConsumersNearLimit`
> (`infra/prometheus/rules/jetstream-consumers.yml`, `warning` over 500,
> `critical` over 800). At the limit itself you get `ServiceDown` for
> `service-gateway`.

## Symptoms

- `service-gateway` restarts in a loop and logs
  `NatsError: maximum consumers limit reached`.
- A deploy fails with `service-gateway failed health check`, and so does its
  rollback. The previous image needs new consumers too, so rolling back does
  not help.
- Services that were already running keep working.

NATS allows 1000 consumers per stream. The gateway creates 11 with new random
names (`gw-…`) on every start. They expire one hour after the process that made
them is gone; a consumer created without that expiry stays forever.

## Preconditions

See [`README.md`](./README.md#preconditions). The commands use the production
container names; on staging, replace `ads_prod_` with `ads_staging_`.

## Triage in 60 seconds

```bash
docker exec ads_prod_nats wget -qO- http://localhost:8222/jsz | grep '"consumers"'
```

Expected: well under 200. If it is, this is not your problem: go to
[`5xx-spike.md`](./5xx-spike.md). Near 1000 → continue.

## Diagnosis

1. Save the script. It lists gateway consumers that nothing is connected to,
   and deletes them only when `DELETE=yes`:

   ```bash
   cat > /tmp/nats-cleanup.js <<'EOF'
   const fs = require("fs");
   const { connect } = require("nats");
   (async () => {
     const token = process.env.NATS_AUTH_TOKEN || fs.readFileSync(process.env.NATS_AUTH_TOKEN_FILE, "utf8").trim();
     const nc = await connect({ servers: process.env.NATS_URL, token });
     const jsm = await nc.jetstreamManager();
     const all = [];
     for await (const c of jsm.consumers.list("DOMAIN_EVENTS")) all.push(c);
     const stale = all.filter(c => c.name.startsWith("gw-") && c.num_waiting === 0);
     console.log("total", all.length, "stale gateway", stale.length);
     if (process.env.DELETE === "yes") {
       for (const c of stale) await jsm.consumers.delete("DOMAIN_EVENTS", c.name);
       console.log("deleted", stale.length);
     }
     await nc.close();
   })().catch(e => { console.error(e.message); process.exit(1); });
   EOF
   ```

2. Count them. This changes nothing:

   ```bash
   docker exec ads_prod_notifications node -e "$(cat /tmp/nats-cleanup.js)"
   ```

   Expected: nearly all of the total is `stale gateway`. If it is not, something
   other than the gateway is leaking. Do not delete; escalate.

## Mitigation

1. **DESTRUCTIVE.** Delete the stale gateway consumers. Events in the stream and
   other services' consumers are not touched:

   ```bash
   docker exec -e DELETE=yes ads_prod_notifications node -e "$(cat /tmp/nats-cleanup.js)"
   ```

2. Restart the gateway if it was crash-looping:

   ```bash
   docker restart ads_prod_gateway
   ```

3. If a deploy failed on this, re-run it. Its rollback left the old image running.

**Never** wipe the `nats_data` volume to fix this: it holds undelivered events.

## Verify

- `docker inspect ads_prod_gateway --format '{{.State.Health.Status}}'` prints
  `healthy`.
- The triage command prints a number well under 200, and it is still there an
  hour later. If it climbs with each restart, a per-process consumer is missing
  its expiry (`inactiveThresholdMs` on `subscribe()`).

## Rollback

The deletion cannot be undone, and doesn't need to be: the gateway creates its
consumers again on its next start.

## Escalate

If the stale consumers aren't the gateway's, or the gateway is still down after
the cleanup, DM the secondary on-call with the script's output and
`docker logs --tail 80 ads_prod_gateway`.

## Capture

The script's output before and after, and the gateway's log. File a Linear
follow-up for whatever leaked.
