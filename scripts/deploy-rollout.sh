#!/usr/bin/env bash
# Rolls a deploy out in gRPC call order and rolls back per image.
#
# Run by deploy.yml on the host from /opt/ads/<env>, after .env is pinned
# (scripts/deploy-keep-tags.sh + scripts/deploy-pin-env.sh):
#
#   1. Start everything that is not one of the release images (database,
#      redis, nats, nginx, observability, ...).
#   2. Start the release images tier by tier (DEPLOY_TIERS, from
#      scripts/deploy-plan.mjs): every server ships before the images that
#      call it. `up -d --no-deps` recreates only containers whose image or
#      config changed. After each tier, every image in it must pass its health
#      check (services: /health/ready, the gateway also its route smoke check;
#      frontends: their Docker healthcheck).
#   3. When an image this deploy changed fails, it rolls back together with
#      every image that calls it (DEPLOY_CALLERS) and changed in this deploy:
#      their tags go back to the running ones (PREVIOUS), the ones already
#      started are restarted on them, and the ones in later tiers start on
#      them. Healthy, independent changes stay deployed.
#   4. `up -d` the whole stack once more to converge.
#
# An unhealthy image this deploy did not change (or one with no earlier tag)
# has nothing to roll back to: that needs a person.
#
# Writes "<RUN_ID> <outcome> [images]" to .deploy_outcome (read by
# scripts/deploy-status-description.sh): `success`, `rolled_back <imgs>` (the
# stack is healthy without them) or `rollback_failed <imgs>` (manual action).
# Exits 0 only on success. On success it also writes .deploy_record, the
# images scripts/deploy-watchdog.sh may still roll back after the deploy; any
# other outcome removes it. The rollback itself is scripts/deploy-rollback-lib.sh.
#
# Env: COMPOSE_FILE, OVERLAY_ARGS, SHA, DEPLOY_TIERS ('a b|c|d'),
#   DEPLOY_CALLERS ('a=c,d;c=d;d='), CHANGED ('a c'), PREVIOUS ('A_TAG=sha,...'),
#   RUN_ID, HEALTH_RETRIES (default 60), HEALTH_INTERVAL (default 2).
set -euo pipefail

: "${COMPOSE_FILE:?}" "${SHA:?}" "${DEPLOY_TIERS:?}" "${DEPLOY_CALLERS:?}" "${RUN_ID:?}"
CHANGED=" ${CHANGED:-} "
RETRIES="${HEALTH_RETRIES:-60}"
INTERVAL="${HEALTH_INTERVAL:-2}"
HERE="$(cd "$(dirname "$0")" && pwd)"

# shellcheck source=scripts/deploy-rollback-lib.sh
. "$HERE/deploy-rollback-lib.sh"
rollback_init
# Every image the watchdog checks or rolls back is in this deploy's record;
# an earlier deploy's record is stale from here on.
rm -f .deploy_record

ALL=" $(printf '%s' "$DEPLOY_TIERS" | tr '|' ' ') "
INFRA="$(compose config --services | while read -r svc; do has "$ALL" "$svc" || echo "$svc"; done)"
if [ -n "$INFRA" ]; then
  echo "Starting infrastructure: $(printf '%s ' $INFRA)"
  # shellcheck disable=SC2086
  compose up -d --no-deps $INFRA
fi

IFS='|' read -r -a TIERS <<< "$DEPLOY_TIERS"
for tier in "${TIERS[@]}"; do
  echo "Rolling out tier: $tier"
  # shellcheck disable=SC2086
  compose up -d --no-deps $tier
  STARTED="$STARTED$tier "
  for image in $tier; do
    if has "$ROLLED" "$image"; then
      # Already back on its running tag; it must still come up healthy.
      healthy "$image" || MANUAL="$MANUAL$image "
      continue
    fi
    healthy "$image" || roll_back "$image"
  done
done

compose up -d

list() { printf '%s' "$1" | xargs -n1 2> /dev/null | sort -u | paste -sd, -; }
if [ -n "$(printf '%s' "$MANUAL" | tr -d ' ')" ]; then
  echo "::error::Manual action needed for: $(list "$MANUAL")" >&2
  echo "$RUN_ID rollback_failed $(list "$MANUAL")" > .deploy_outcome
  exit 1
fi
if [ -n "$(printf '%s' "$ROLLED" | tr -d ' ')" ]; then
  echo "::error::Rolled back $(list "$ROLLED"); the rest of $SHA is deployed and healthy." >&2
  echo "$RUN_ID rolled_back $(list "$ROLLED")" > .deploy_outcome
  exit 1
fi
echo "$SHA" > .last_sha
# Read by scripts/deploy-watchdog.sh, which can still roll these images back
# for WATCHDOG_WINDOW seconds.
cat > .deploy_record << EOF
DEPLOYED_AT=$(date +%s)
RUN_ID=$RUN_ID
SHA=$SHA
CHANGED=$(printf '%s' "$CHANGED" | xargs)
PREVIOUS=${PREVIOUS:-}
DEPLOY_CALLERS=$DEPLOY_CALLERS
DEPLOY_TIERS=$DEPLOY_TIERS
COMPOSE_FILE=$COMPOSE_FILE
OVERLAY_ARGS=${OVERLAY_ARGS:-}
EOF
echo "$RUN_ID success" > .deploy_outcome
echo "Deployed $SHA; every image is healthy."
