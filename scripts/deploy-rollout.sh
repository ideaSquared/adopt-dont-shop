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
# When a failed rollback left other images on their previous tag, a second line
# "<RUN_ID> also_rolled_back <imgs>" names them (scripts/deploy-components.mjs).
# Exits 0 only on success.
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

# Intentional word-split of OVERLAY_ARGS (extra `-f <file>` pairs).
# shellcheck disable=SC2086
compose() { docker compose -f "$COMPOSE_FILE" ${OVERLAY_ARGS:-} --env-file .env "$@"; }

key_for() { printf '%s_TAG' "$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')"; }
has() { case "$1" in *" $2 "*) return 0 ;; esac; return 1; }
pair_value() {  # <list 'K=v<sep>K=v'> <separator> <key>
  printf '%s\n' "$1" | tr "$2" '\n' | { grep -E "^$3=" || true; } | head -n1 | cut -d= -f2-
}

health_port() {
  case "$1" in
    service-notifications) echo 5001 ;;
    service-auth) echo 5002 ;;
    service-pets) echo 5003 ;;
    service-rescue) echo 5004 ;;
    service-applications) echo 5005 ;;
    service-chat) echo 5006 ;;
    service-moderation) echo 5007 ;;
    service-matching) echo 5008 ;;
    service-audit) echo 5009 ;;
    service-cms) echo 5010 ;;
    service-ops) echo 4100 ;;
    service-gateway) echo 4000 ;;
  esac
}

# /api/v1/auth/login exists whenever the auth client is wired: an empty POST
# returns 400 when the gateway registered its routes, 404 when it came up
# without them (e.g. a missing service URL).
gateway_routes_ok() {
  local status
  status="$(compose exec -T service-gateway curl -o /dev/null -w '%{http_code}' -s -X POST \
    -H 'content-type: application/json' -d '{}' \
    http://localhost:4000/api/v1/auth/login 2> /dev/null || echo 000)"
  echo "Gateway route smoke check: HTTP $status"
  [ "$status" != "404" ] && [ "$status" != "000" ]
}

container_healthy() {
  local status
  for _ in $(seq 1 "$RETRIES"); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
      "$(compose ps -q "$1")" 2> /dev/null || true)"
    case "$status" in healthy | running) echo "$1 healthy." && return 0 ;; esac
    sleep "$INTERVAL"
  done
  echo "ERROR: $1 is not healthy (last status: ${status:-none})"
  return 1
}

healthy() {
  local port
  port="$(health_port "$1")"
  if [ -z "$port" ]; then
    container_healthy "$1"
    return
  fi
  "$HERE/wait-for-services.sh" "$COMPOSE_FILE" "$RETRIES" "$INTERVAL" "$1:$port" || return 1
  [ "$1" != "service-gateway" ] || gateway_routes_ok
}

# Current overrides, edited as images roll back, re-pinned through deploy-pin-env.sh.
OVERRIDES="$({ grep -E '^(SERVICE|APP)_[A-Z_]+_TAG=' .env || true; } | paste -sd, -)"
set_tag() {  # <image> <sha>
  local key
  key="$(key_for "$1")"
  OVERRIDES="$(printf '%s\n' "$OVERRIDES" | tr ',' '\n' | { grep -vE "^$key=" || true; } | paste -sd, -)"
  [ "$2" = "$SHA" ] || OVERRIDES="${OVERRIDES:+$OVERRIDES,}$key=$2"
  TAG_OVERRIDES="$OVERRIDES" "$HERE/deploy-pin-env.sh" "$SHA" > /dev/null
}

STARTED=" "
ROLLED=" "
MANUAL=" "

roll_back() {  # <failed image>
  local failed="$1" callers members restart="" image prev
  if ! has "$CHANGED" "$failed"; then
    echo "::error::$failed is unhealthy but this deploy did not change it - nothing to roll back to." >&2
    MANUAL="$MANUAL$failed "
    return
  fi
  callers="$(pair_value "$DEPLOY_CALLERS" ';' "$failed" | tr ',' ' ')"
  members="$failed"
  for image in $callers; do
    has "$CHANGED" "$image" && ! has "$ROLLED" "$image" && members="$members $image"
  done
  echo "::error::$failed failed its health check; rolling back:$(printf ' %s' $members)" >&2
  for image in $members; do
    prev="$(pair_value "${PREVIOUS:-}" ',' "$(key_for "$image")")"
    if [ -z "$prev" ]; then
      echo "::error::$image has no earlier version to roll back to." >&2
      MANUAL="$MANUAL$image "
      continue
    fi
    set_tag "$image" "$prev"
    ROLLED="$ROLLED$image "
    has "$STARTED" "$image" && restart="$restart $image"
  done
  [ -z "$restart" ] && return
  # shellcheck disable=SC2086
  compose up -d --no-deps $restart
  for image in $restart; do
    healthy "$image" || MANUAL="$MANUAL$image "
  done
}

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
  if [ "$ROLLED" != " " ]; then
    echo "$RUN_ID also_rolled_back $(list "$ROLLED")" >> .deploy_outcome
  fi
  exit 1
fi
if [ -n "$(printf '%s' "$ROLLED" | tr -d ' ')" ]; then
  echo "::error::Rolled back $(list "$ROLLED"); the rest of $SHA is deployed and healthy." >&2
  echo "$RUN_ID rolled_back $(list "$ROLLED")" > .deploy_outcome
  exit 1
fi
echo "$SHA" > .last_sha
echo "$RUN_ID success" > .deploy_outcome
echo "Deployed $SHA; every image is healthy."
