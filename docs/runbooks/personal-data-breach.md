# Personal data breach

> **Audience:** on-call, shell access on the prod host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** none — manual trigger. `FailedLoginsRising` (`warning`,
> `infra/prometheus/rules/rising-errors.yml`) can lead here, via
> [`failed-login-spike.md`](./failed-login-spike.md). Treat this procedure as
> `critical`: a legal clock starts the moment you become aware.

## Symptoms

Anything that suggests personal data was seen, changed, lost or made unavailable
by someone who should not have done so, or by accident:

- A user or rescue reports seeing another person's details, or an email that was not meant for them.
- A guessed login succeeded (`auth_logins_total{outcome="success"}` rising with `invalid_credentials`).
- A secret, key or database dump was committed, pasted or found outside the host.
- Personal data (emails, names, free text) turns up in logs, Loki or a GlitchTip issue.
- A rescue sees adopter fields it should not (a field-permission or scoping bug).
- Personal data is gone or unreadable (bad restore, volume lost) and cannot be recovered.

A personal data breach is a breach of security that leads to accidental or unlawful
destruction, loss, alteration, unauthorised disclosure of, or access to, personal data.
It covers three kinds of harm, and any one is enough:

| Kind            | Example on this platform                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Confidentiality | Account takeover. A leaked `pg_dump` snapshot or S3 credential. `pets`/`applications` data exposed to the wrong rescue. Misdirected email. |
| Confidentiality | Personal data written to logs or sent to GlitchTip (the shared logger redacts, so this means a redaction gap or a new unredacted field).   |
| Integrity       | Adopter or application records altered by an attacker, or by a bug that wrote to the wrong person's record.                                |
| Availability    | Personal data lost or unavailable: a restore that loses more than the 24-hour RPO, or a wiped `postgres_data` / `uploads` volume.          |

A short outage with no loss of data is an availability incident, not a breach: use [`5xx-spike.md`](./5xx-spike.md).

## Preconditions

See [`README.md`](./README.md#preconditions): prod SSH, `cd /opt/ads/production`,
`docker compose -f docker-compose.prod.yml`, `psql` via the `database` container.
You also need an admin-app login with the `admin.audit_logs` permission (the audit
read RPCs enforce it) and Grafana access for Loki. If you have none of these,
start the incident log (Mitigation step 1) and escalate now.

**TODO (owner): name the person who decides whether to notify the ICO and the person who signs off the notice to affected people.** The repo
does not name a data protection lead. `docs/legal/privacy.md` §1 publishes only
the mailbox `privacy@adoptdontshop.app` for the Data Protection Officer, and the
legal entity fields in that notice are still placeholders.

**TODO (owner): state for each kind of data whether Adopt Don't Shop is the controller or acts as a processor for a rescue organisation.**
`docs/legal/privacy.md` §1 says we are the controller; `docs/GDPR-ROPA.md` §2 says we process applications "on behalf of rescues". Decide it, then
write it here. Step 6 depends on it.

## Triage in 60 seconds

1. Is personal data (anything that identifies a living person: name, email, phone,
   address, date of birth, application text, chat messages, IP, device tokens)
   involved, or could it be? If **no**, this is not a breach: use the runbook for
   the symptom instead.
2. Is it still happening? If **yes**, go straight to Mitigation step 2 and assess
   afterwards.
3. Write down **now, in UTC**, when you became aware and who told you. This is
   the start of the 72-hour clock. Do not wait for certainty: awareness is a
   reasonable degree of certainty that a breach happened, and you can
   investigate within the 72 hours.

## Diagnosis

Establish what, who, how many and how bad. Read-only; change nothing here.

1. **Which data and whose.** Match the data to the categories in
   [`GDPR-ROPA.md`](../GDPR-ROPA.md) (sections 1 to 9: account, applications,
   messaging, support tickets, moderation, marketing, analytics, audit, consent)
   and [`PRIVACY.md`](../PRIVACY.md) (field categories: contact, identity,
   sensitive). Note the subjects (adopters, rescue staff, admins, third-party
   references) and whether children or special-category data are involved.
   Which columns are application-encrypted (passwords, 2FA secrets) and which
   rely on disk encryption is in
   [`security/data-protection.md`](../security/data-protection.md): a stolen
   dump or disk exposes everything not listed as application-encrypted.
2. **Who did what, from the audit trail.** Every state change is a
   `*.actionTaken` event stored by `services/audit` in `audit.audit_events`
   (columns `actor_user_id`, `aggregate_type`, `aggregate_id`, `subject`,
   `action`, `outcome`, `occurred_at`, `ip_address`, `user_agent`). In the admin
   app use **Audit** (`/audit`); from the host:

   ```bash
   docker compose -f docker-compose.prod.yml exec -T database \
     psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
     select occurred_at, service, subject, action, outcome, aggregate_type, aggregate_id
     from audit.audit_events
     where actor_user_id = '<user id>' and occurred_at > now() - interval '7 days'
     order by occurred_at;"
   ```

   Swap the `where` for `aggregate_type = '<type>' and aggregate_id = '<id>'` to see
   everything that happened to one record. `outcome` of denied or failed rows is
   the evidence of attempts. Reads are not all audited: absence of a row is not
   proof that nothing was read.

3. **Account takeover.** Admin app → Security Center → **Login History**
   (filter by user) and **Active Sessions**. Check for sign-ins from unfamiliar
   times or devices, and whether the attacker then changed email or password
   or added a passkey (action `passkey.add`; audit trail, step 2).
4. **Logs and error reports.** Grafana → Explore → Loki, for example
   `{service=~".+"} |= "<request id>" | json | meta_requestId="<request id>"`
   (see [`operations/observability.md`](../operations/observability.md#from-an-error-to-its-logs)).
   Read GlitchTip issue messages in the browser: `idea errors ads` hides them on
   purpose. Logs hold no emails or IP addresses by design, so a hit there is
   itself a finding. Source addresses are only in the edge (nginx / Cloudflare)
   logs.
5. **Staff access to personal data.** If the cause could be an operator, read
   `ops.access_log` as described in [`ops-cli.md`](./ops-cli.md#review-the-access-log)
   (it holds field names revealed, never values).
6. **How many people.** Count distinct subjects from the queries above. Give a
   best estimate with the basis; "unknown" is a valid entry, say why.
7. **Likely harm.** For each category: could this lead to identity theft or fraud,
   physical harm (home address of an adopter or a rescue volunteer), distress,
   loss of confidentiality of private messages, discrimination? Note whether the
   data was encrypted or hashed, and whether it reached a known or unknown
   recipient (one misdirected email to a known adopter is lower risk than a
   public dump).

## Mitigation

Contain first, assess in parallel. Least disruptive first. Do not delete anything.

1. **Open an incident log.** One private document or Linear issue, timestamps in
   UTC, one line per action: who, what, when. The breach record below is filled
   in from it.
2. **Cut off access.**
   - Compromised accounts: admin app → Security Center → **Active Sessions** →
     filter by the user → **Revoke all for user**, then force a password reset.
     The reset also deletes every passkey on the account. Revoking sessions
     alone does not: an attacker's passkey could sign straight back in.
   - A leaked secret or key: rotate the narrowest one that covers the exposure,
     following [`secret-rotation-emergency.md`](./secret-rotation-emergency.md)
     (read its blast-radius table first; `encryption_key` and `db_password` are
     escalations, not solo actions). A leaked backup or the S3 credentials used
     for it: rotate the credentials in the bucket provider and the repo's backup
     secrets, then tell whoever made the decision in the Preconditions TODO.
   - A leaking feature: roll back the release
     ([`deploy-rollback.md`](./deploy-rollback.md)). The only feature
     switches are the Statsig gates `adopter_check_in_page` (the adopter
     check-in page), `rescue_recruitment_forms` (the foster and volunteer
     forms) and `visit_self_booking` (adopters booking their own visits); turn one off in Statsig if its feature is the leak.
   - Still being exposed and nothing narrower works: maintenance mode
     ([`maintenance-mode.md`](./maintenance-mode.md)). It answers every `/api/*`
     call with 503, so use it only when the exposure outweighs the outage.
3. **Preserve evidence.** Do not delete, truncate or "clean up" logs, audit rows,
   mailbox items, or the leaked file itself. Take
   `docker compose -f docker-compose.prod.yml logs --since 24h --no-color > breach-$(date -u +%Y%m%dT%H%M%SZ).log`
   per affected service before anything restarts. Screenshot Grafana and
   Security Center. `audit.audit_events` is append-only; leave it alone.
   Record every time in UTC.
4. **Stop it spreading.** Ask the recipient of a misdirected email to delete it
   and confirm in writing. Ask a platform (paste site, repo host) to remove
   published data. Record the request and the reply.
5. **Decide whether to notify the ICO.** This is the decision named in the
   Preconditions TODO, made by that person and written in the breach record
   with the reasoning. The law, UK GDPR Article 33:
   - You **must** report to the ICO **without undue delay and, where feasible,
     within 72 hours of becoming aware**, unless the breach is **unlikely to
     result in a risk to people's rights and freedoms**.
   - If you cannot give the ICO everything within 72 hours, report what you have
     and say more will follow; do not hold the report back to complete it.
   - Late reports must say why they are late.
   - Use the ICO's own breach-reporting page and its self-assessment tool as the
     authority for how to report, what it asks for and how to reach it. Find
     them through ico.org.uk. This runbook deliberately holds no phone number
     or form details.
6. **Tell the controller, if we are not it.** If the affected data is data we
   process on behalf of a rescue organisation (as decided in the Preconditions
   TODO), Article 33(2) requires us to tell that controller **without undue
   delay** after becoming aware, and the rescue decides about the ICO for that
   data. Give them the facts from the breach record.
7. **Tell the people affected.** UK GDPR Article 34: if the breach is **likely to
   result in a high risk** to people's rights and freedoms, tell the affected
   people **without undue delay**, in plain language: what happened, the likely
   consequences, what we have done, what they should do (change a password,
   watch for phishing), and a contact point (the `privacy@adoptdontshop.app`
   mailbox from `docs/legal/privacy.md`). It is not required if the data was
   unintelligible to others (for example properly encrypted with an uncompromised
   key), if we have taken action that means the high risk will no longer
   materialise, or if it would take disproportionate effort (then a public
   notice is needed instead). The ICO can order us to tell people.
8. **Record it, whatever you decide.** Article 33(5): every personal data breach,
   including the ones not reported, must be recorded with the facts, its effects
   and the remedial action taken. Use the template below. Keep it with the
   incident record; the ICO can ask to see it.

## Verify

- The cut-off worked: no new audit rows or sessions from the actor or token,
  `FailedLoginsRising` has resolved (if it fired), the leaked secret no longer
  works, the feature no longer exposes the data.
- The incident log shows the time of awareness, the notify/do-not-notify
  decision with its reason, the ICO report reference (if made), and the date
  affected people were told (if required).
- The breach record is complete and stored.

## Rollback

Containment steps are reversible except where the secret runbook says otherwise:
lift maintenance mode as in [`maintenance-mode.md`](./maintenance-mode.md), turn
the gate back on, redeploy the release. Revoked sessions cannot be restored (users
sign in again). Rotating a secret cannot be undone and should not be. A report
sent to the ICO cannot be withdrawn, but it can be updated: send more detail as it
is found.

## Escalate

Escalate at once, do not wait for the 5-minute ack, if any of these is true:
data left our control (public, or with an unknown party); special-category or
children's data may be involved; more than a handful of people may be affected;
you cannot rule out that the ICO must be told. Use the escalation path in
[`README.md`](./README.md#severity--routing) and the person named in the
Preconditions TODO. Hand over the incident log, the times in UTC, and the draft
breach record. If the decision is not made by hour 48, escalate to the team
lead regardless.

## Capture

Fill in this record from the incident log and keep it (for example attached to
the Linear incident ticket). Keep it factual: ids, not names; no personal data
in the record beyond what is needed.

```
Breach record
-------------
Reference:
Aware at (UTC):                Who became aware / how:
Breach happened (UTC, or unknown):
Contained at (UTC):
What happened:
Kind:                          confidentiality / integrity / availability
Systems and data (ROPA section, fields):
Categories of people:          adopters / rescue staff / admins / references / other
Number of people (estimate + basis):
Special-category or children's data:   yes / no
Likely effects and risk to people (unlikely / risk / high risk, with reasons):
Our role for this data:        controller / processor for <rescue>
Decision on ICO report:        report / do not report   -- by whom, when (UTC), why
ICO reference and time reported (UTC):
Controller told (if processor):  who, when (UTC)
People told (Art. 34):         yes / no / not required -- reason; how and when (UTC)
Actions taken to contain and to remedy:
Evidence kept (where):
Follow-up tickets:
```

## After the incident

1. Fix the cause with a test that reproduces it (red, green), in the owning
   service. A field-permission leak belongs under the `field-permissions` skill.
2. Hold a short review within a week: what let it happen, what slowed detection,
   whether the 72 hours was close. File Linear follow-ups.
3. Update [`GDPR-ROPA.md`](../GDPR-ROPA.md) and [`PRIVACY.md`](../PRIVACY.md) if the
   breach showed an unrecorded processing activity, recipient or retention gap.
   Update the runbooks you used where the steps were wrong or missing.
4. If an alert would have caught it earlier, add one
   ([`operations/observability.md`](../operations/observability.md#security-signals)
   lists the gaps).

## Related

- [`failed-login-spike.md`](./failed-login-spike.md) — credential stuffing, the usual route here.
- [`secret-rotation-emergency.md`](./secret-rotation-emergency.md), [`maintenance-mode.md`](./maintenance-mode.md), [`deploy-rollback.md`](./deploy-rollback.md) — the containment steps.
- [`gdpr-erasure-incident.md`](./gdpr-erasure-incident.md) — a failed erasure is a compliance issue but not by itself a breach.
- [`ops-cli.md`](./ops-cli.md) — access log for staff reads of personal data.
- [`../db-backup-runbook.md`](../db-backup-runbook.md) — restore after a loss of data.
- [`../GDPR-ROPA.md`](../GDPR-ROPA.md), [`../PRIVACY.md`](../PRIVACY.md), [`../security/data-protection.md`](../security/data-protection.md), [`../../SECURITY.md`](../../SECURITY.md).
