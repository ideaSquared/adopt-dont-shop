#!/usr/bin/env bash
# Post-deploy watchdog: rolls back an image that goes unhealthy after its
# deploy passed the health gates, for a window after that deploy.
#
# One pass per run. ads-deploy-watchdog@<env>.timer (infra/systemd/) runs it
# every minute from /opt/ads/<env>. Each pass:
#
#   1. Reads .deploy_record, written by scripts/deploy-rollout.sh after a
#      successful rollout. No record, a record whose SHA is not .env's
#      DEPLOY_SHA (a later deploy or rollback.yml re-pinned), or a pass more
#      than WATCHDOG_WINDOW_SECONDS after the deploy: nothing to do. An image
#      failing hours later is more likely the database, Redis or NATS, which
#      rolling code back won't fix; Prometheus alerts cover that.
#   2. Samples every release image. An image is unhealthy when its Docker
#      health status is `unhealthy`, it is restarting, exited or missing, or
#      its restart count went up since the last pass (a restart loop).
#   3. When an image this deploy changed has been unhealthy for
#      WATCHDOG_GRACE_SECONDS, it rolls back together with every image that
#      calls it and changed in the same deploy (scripts/deploy-rollback-lib.sh,
#      the same rollback deploy-rollout.sh uses), re-pinning .env through
#      scripts/deploy-pin-env.sh.
#   4. Unless a shared dependency looks down: one of WATCHDOG_INFRA_SERVICES
#      is unhealthy, an image this deploy did not change is unhealthy too, or
#      WATCHDOG_BROAD_COUNT or more images are unhealthy at once. Then it
#      alerts once and rolls nothing back.
#
# Acts at most once per deploy: the outcome goes in .deploy_watchdog, keyed by
# the record's RUN_ID, and a later pass that finds one does nothing. The next
# deploy writes a new record, which starts afresh. Alerts go through
# scripts/send-alert.sh, signed with secrets/alert_secret.
#
# Host .env settings (seconds): WATCHDOG_WINDOW_SECONDS (default 1800),
# WATCHDOG_GRACE_SECONDS (default 120), WATCHDOG_INFRA_SERVICES (default
# 'database redis nats'), WATCHDOG_BROAD_COUNT (default 3),
# WATCHDOG_ALERT_URL (default ideasquared-bot's /alert).
# Env: HEALTH_RETRIES (default 60), HEALTH_INTERVAL (default 2) for the health
# check after a rollback.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
RECORD=.deploy_record
STATE_FILE=.deploy_watchdog

# deploy.yml and rollback.yml hold this lock for their whole run, so a pass
# never rolls back while a deploy re-pins .env.
exec 9> .deploy.lock
flock -n 9 || {
  echo "A deploy holds the lock; skipping this pass."
  exit 0
}

[ -f "$RECORD" ] || exit 0

field() { sed -n "s/^$1=//p" "$2" | head -n1; }
env_value() {  # <key> <default>: from the host .env, quotes stripped
  local v
  v="$(field "$1" .env)"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  printf '%s' "${v:-$2}"
}
number() {  # <key> <default>
  local v
  v="$(env_value "$1" "$2")"
  [[ "$v" =~ ^[0-9]+$ ]] || { echo "ERROR: $1 must be a whole number of seconds, got '$v'" >&2; exit 1; }
  printf '%s' "$v"
}

WINDOW="$(number WATCHDOG_WINDOW_SECONDS 1800)"
GRACE="$(number WATCHDOG_GRACE_SECONDS 120)"
BROAD_COUNT="$(number WATCHDOG_BROAD_COUNT 3)"
INFRA_SERVICES="$(env_value WATCHDOG_INFRA_SERVICES 'database redis nats')"
NOW="$(date +%s)"
ENV_NAME="$(basename "$PWD")"

DEPLOYED_AT="$(field DEPLOYED_AT "$RECORD")"
RUN_ID="$(field RUN_ID "$RECORD")"
SHA="$(field SHA "$RECORD")"
CHANGED=" $(field CHANGED "$RECORD") "
PREVIOUS="$(field PREVIOUS "$RECORD")"
DEPLOY_CALLERS="$(field DEPLOY_CALLERS "$RECORD")"
DEPLOY_TIERS="$(field DEPLOY_TIERS "$RECORD")"
COMPOSE_FILE="$(field COMPOSE_FILE "$RECORD")"
OVERLAY_ARGS="$(field OVERLAY_ARGS "$RECORD")"
RETRIES="${HEALTH_RETRIES:-60}"
INTERVAL="${HEALTH_INTERVAL:-2}"

if [ "$(env_value DEPLOY_SHA '')" != "$SHA" ]; then
  echo "The deploy record is for $SHA, but .env no longer pins it; nothing to watch."
  exit 0
fi
if [ $((NOW - DEPLOYED_AT)) -gt "$WINDOW" ]; then
  exit 0
fi

# shellcheck source=scripts/deploy-rollback-lib.sh
. "$HERE/deploy-rollback-lib.sh"

# State for this deploy only: a state file from another RUN_ID is discarded.
STATE=""
if [ -f "$STATE_FILE" ] && [ "$(field RUN_ID "$STATE_FILE")" = "$RUN_ID" ]; then
  STATE="$(grep -v '^RUN_ID=' "$STATE_FILE" || true)"
fi
st() { printf '%s\n' "$STATE" | sed -n "s/^$1=//p" | head -n1; }
st_set() {  # <key> <value>; an empty value removes the key
  STATE="$(printf '%s\n' "$STATE" | { grep -v "^$1=" || true; })"
  [ -z "$2" ] || STATE="$STATE"$'\n'"$1=$2"
}
save() {
  { echo "RUN_ID=$RUN_ID"; printf '%s\n' "$STATE" | sed '/^$/d'; } > "$STATE_FILE.tmp"
  mv "$STATE_FILE.tmp" "$STATE_FILE"
}
alert() {  # <severity> <title> <details>
  ALERT_URL="$(env_value WATCHDOG_ALERT_URL https://ideasquared-bot.idea-squared.workers.dev/alert)" \
    ALERT_SECRET="$(cat secrets/alert_secret 2> /dev/null || true)" \
    "$HERE/send-alert.sh" "$1" "$2" "$3" "ads-deploy-watchdog"
}
list() { printf '%s' "$1" | xargs -n1 2> /dev/null | sort -u | paste -sd, -; }

if [ -n "$(st OUTCOME)" ]; then
  echo "Already acted on deploy $RUN_ID ($(st OUTCOME)); nothing to do."
  exit 0
fi

# Sets SAMPLE to ok, bad or missing. A restart count above the last pass's is a
# restart loop; an image this deploy changed was recreated, so its count
# starts at 0.
sample() {  # <service>
  local key cid status health restarts last
  key="$(key_for "$1")"
  cid="$(compose ps -q "$1" 2> /dev/null || true)"
  if [ -z "$cid" ]; then
    SAMPLE=missing
    return
  fi
  read -r status health restarts <<< "$(docker inspect --format \
    '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' \
    "$cid" 2> /dev/null || true)"
  last="$(st "RESTARTS_$key")"
  if [ -z "$last" ]; then
    if has "$CHANGED" "$1"; then last=0; else last="${restarts:-0}"; fi
  fi
  st_set "RESTARTS_$key" "${restarts:-0}"
  SAMPLE=ok
  case "${status:-}" in restarting | exited | dead | "") SAMPLE=bad ;; esac
  [ "${health:-}" != unhealthy ] || SAMPLE=bad
  [ "${restarts:-0}" -le "$last" ] || SAMPLE=bad
}

ALL="$(printf '%s' "$DEPLOY_TIERS" | tr '|' ' ')"
BAD_CHANGED=""
BAD_OTHER=""
for image in $ALL; do
  sample "$image"
  key="$(key_for "$image")"
  if [ "$SAMPLE" = ok ]; then
    st_set "BAD_SINCE_$key" ""
    continue
  fi
  if ! has "$CHANGED" "$image"; then
    BAD_OTHER="$BAD_OTHER $image"
    continue
  fi
  BAD_CHANGED="$BAD_CHANGED $image"
  [ -n "$(st "BAD_SINCE_$key")" ] || st_set "BAD_SINCE_$key" "$NOW"
done

if [ -z "$BAD_CHANGED" ]; then
  [ -n "$BAD_OTHER" ] || st_set INFRA_ALERTED ""
  save
  exit 0
fi

INFRA_DOWN=""
for svc in $INFRA_SERVICES; do
  sample "$svc"
  [ "$SAMPLE" != bad ] || INFRA_DOWN="$INFRA_DOWN $svc"
done
# shellcheck disable=SC2086  # word counts of space-separated lists
BAD_COUNT="$(printf '%s\n' $BAD_CHANGED $BAD_OTHER | wc -l)"

if [ -n "$INFRA_DOWN" ] || [ -n "$BAD_OTHER" ] || [ "$BAD_COUNT" -ge "$BROAD_COUNT" ]; then
  echo "Unhealthy: $(list "$BAD_CHANGED $BAD_OTHER"); infrastructure down: $(list "$INFRA_DOWN"). Looks like a shared dependency, not this deploy's code; not rolling back."
  # A rollback, once the dependency is back, needs a fresh grace period.
  for image in $BAD_CHANGED; do st_set "BAD_SINCE_$(key_for "$image")" ""; done
  if [ -z "$(st INFRA_ALERTED)" ]; then
    alert critical "Post-deploy watchdog on $ENV_NAME: shared dependency trouble, no rollback" \
      "Unhealthy: $(list "$BAD_CHANGED $BAD_OTHER"). Infrastructure down: $(list "$INFRA_DOWN"). Deploy ${SHA:0:7} (run $RUN_ID). See docs/runbooks/deploy-rollback.md."
    st_set INFRA_ALERTED 1
  fi
  save
  exit 0
fi

OVERDUE=""
for image in $BAD_CHANGED; do
  since="$(st "BAD_SINCE_$(key_for "$image")")"
  [ $((NOW - since)) -lt "$GRACE" ] || OVERDUE="$OVERDUE $image"
done
if [ -z "$OVERDUE" ]; then
  echo "Unhealthy, within the grace period: $(list "$BAD_CHANGED")."
  save
  exit 0
fi

# Recorded before acting: a pass that dies part-way must not be retried by the
# next one. The alert below, or its absence, tells a person to look.
st_set OUTCOME rolling_back
save

rollback_init
STARTED=" $ALL "
for image in $OVERDUE; do
  has "$ROLLED" "$image" || roll_back "$image"
done

if [ -n "$(printf '%s' "$MANUAL" | tr -d ' ')" ]; then
  st_set OUTCOME "rollback_failed $(list "$MANUAL")"
  save
  alert critical "Post-deploy rollback on $ENV_NAME needs a person" \
    "Unhealthy after deploy ${SHA:0:7} (run $RUN_ID): $(list "$OVERDUE"). Rolled back: $(list "$ROLLED"). Manual action needed for: $(list "$MANUAL"). See docs/runbooks/deploy-rollback.md."
  exit 1
fi
st_set OUTCOME "rolled_back $(list "$ROLLED")"
save
alert warning "Post-deploy watchdog rolled back $(list "$ROLLED") on $ENV_NAME" \
  "Unhealthy for ${GRACE}s after deploy ${SHA:0:7} (run $RUN_ID): $(list "$OVERDUE"). Back on their previous tags; the rest of the deploy stays. See docs/runbooks/deploy-rollback.md."
echo "Rolled back $(list "$ROLLED"); the rest of $SHA stays deployed."
