# Server Power Cycle (netcup KVM Update)

> **Audience:** the maintainer, on a laptop with the repo, server SSH and the netcup login.
> **Last reviewed:** 2026-12-28
> **Related alerts:** _none — manual trigger_. Expect the external uptime checks and the `Watchdog`
> dead-man's switch to notice the outage.

## Symptoms

The netcup Server Control Panel (SCP) shows: "New KVM Version available! Please power cycle this
instance to activate new improvements." It has no deadline, so pick a quiet time.

A `reboot` is not enough: the virtual machine has to be fully off, then started from outside.

## Preconditions

- SSH to the server as `deploy`, through a host alias called `ads` in `~/.ssh/config`. For another
  name, set `ADS_SSH_HOST`. On Windows the command uses Windows' own OpenSSH, so unlock 1Password first.
- `gh` logged in, and the netcup SCP login.
- No merges to `main` until it is finished, because each one deploys.

## Mitigation

One command does all of it:

```bash
pnpm server:power-cycle
```

It prints a netcup link. Open it, approve the login, then type `yes` when asked. It then:

1. Stops if a deploy or backup is running, a container is unhealthy, or Docker does not start at boot.
   These checks come before the `yes`.
2. Dumps every Postgres database to `~/power-cycle-backup/` on the server and reads each dump back.
   This replaces the dumps from the last run. It does not cover uploads.
3. Stops the containers, datastores last.
4. Sends the ACPI shutdown and waits until the server is off. It never forces the power off.
5. Starts the server and waits until every container is healthy.

ideasquared-bot posts to `#ads-alerts` in Discord when step 3 starts and when everything is healthy again,
without a ping. If the sites are left down, it posts a critical alert that pings `@everyone`. A failed post
only prints a warning.

The sites are offline from step 3 until the end. The netcup login is not stored: it is revoked when
the command ends.

## Verify

- The command ends with `Server on, every container healthy.` and no KVM warning.
- `https://adoptdontshop.app` loads, and you can log in to staging.
- The KVM notice has gone from the panel.

## Rollback

If the command was interrupted, or the server is off, this starts the server and any stopped
containers, then waits until all are healthy. It is safe to repeat:

```bash
pnpm server:power-on
```

Without the repo: SCP → the server → **Control** → start it, then follow
[`host-reboot.md`](./host-reboot.md).

## Escalate

- **Not off after 5 minutes.** Look at the **Screen** tab in the panel to see what it is waiting for.
  **Power Off** there cuts the power and is a last resort. **DESTRUCTIVE:** unsaved data can be lost.
- **No SSH after 5 minutes.** Look at **Screen** for a boot error, then contact netcup support.
- **Containers not healthy.** Follow [`host-reboot.md`](./host-reboot.md).

## Capture

Keep the command's output. The dumps contain personal data: delete `~/power-cycle-backup/` on the
server once you no longer need them.

## Related

- [`host-reboot.md`](./host-reboot.md) — the server rebooted by itself, or a container did not return.
- [`../db-backup-runbook.md`](../db-backup-runbook.md) — the regular backups, and how to restore.
