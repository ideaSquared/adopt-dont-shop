#!/usr/bin/env bash
# Per-image rollback, shared by scripts/deploy-rollout.sh (deploy-time health
# gates) and scripts/deploy-watchdog.sh (the window after a deploy). Sourced,
# never run; run from /opt/ads/<env>, next to the .env it re-pins.
#
# The caller sets:
#   COMPOSE_FILE, OVERLAY_ARGS  the compose invocation
#   SHA                         the deploy's commit (DEPLOY_SHA in .env)
#   CHANGED                     ' a c ' (space-padded): images the deploy changed
#   PREVIOUS                    'A_TAG=sha,...': the tag each ran before the deploy
#   DEPLOY_CALLERS              'a=c,d;c=d;d=': the images that call each image
#   RETRIES, INTERVAL           health-check attempts and the pause between them
#   HERE                        the scripts directory
# then calls rollback_init. roll_back <image> moves <image> and every caller
# of it in CHANGED back to PREVIOUS, restarts those in STARTED and checks
# their health. ROLLED collects what rolled back, MANUAL what needs a person.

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

# Resets the rollback state. OVERRIDES holds the current .env tag overrides,
# edited as images roll back and re-pinned through deploy-pin-env.sh.
rollback_init() {
  OVERRIDES="$({ grep -E '^(SERVICE|APP)_[A-Z_]+_TAG=' .env || true; } | paste -sd, -)"
  STARTED=" "
  ROLLED=" "
  MANUAL=" "
}

set_tag() {  # <image> <sha>
  local key
  key="$(key_for "$1")"
  OVERRIDES="$(printf '%s\n' "$OVERRIDES" | tr ',' '\n' | { grep -vE "^$key=" || true; } | paste -sd, -)"
  [ "$2" = "$SHA" ] || OVERRIDES="${OVERRIDES:+$OVERRIDES,}$key=$2"
  TAG_OVERRIDES="$OVERRIDES" "$HERE/deploy-pin-env.sh" "$SHA" > /dev/null
}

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
