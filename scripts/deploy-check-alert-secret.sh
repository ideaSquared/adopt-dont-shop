#!/usr/bin/env bash
# Guard against an empty alert secret when the observability stack is on.
#
# Alertmanager authenticates to ideasquared-bot with secrets/alert_secret (the
# `alert_secret` Docker secret, see observability/alertmanager/alertmanager.yml).
# scripts/deploy-secrets.sh writes that file empty when the ALERT_SECRET repo
# secret is unset or blank. Alertmanager still starts, the bot answers 401, and
# every critical and warning alert is dropped while the Watchdog keeps the
# dead-man's switch green. Fail a production deploy in that state; warn on
# staging.
#
# Run on the deploy host, from /opt/ads/<env>, after deploy-secrets.sh.
#
# Usage (OVERLAY_ARGS is what scripts/deploy-overlay-args.sh printed):
#   OVERLAY_ARGS="$OVERLAY_ARGS" scripts/deploy-check-alert-secret.sh "$ENV"
set -euo pipefail

env_name="${1:-}"
secret_file="secrets/alert_secret"

case "${OVERLAY_ARGS:-}" in
  *docker-compose.observability.yml*) ;;
  *) exit 0 ;;  # no Alertmanager, nothing to authenticate
esac

# Missing, empty and whitespace-only all count as "not set".
if [ -f "$secret_file" ] && [ -n "$(tr -d '[:space:]' < "$secret_file")" ]; then
  exit 0
fi

message="ALERT_SECRET is empty but the observability stack is on. Alertmanager would send every alert to ideasquared-bot with an empty bearer token, the bot would answer 401, and no critical or warning alert would reach Discord. Set the ALERT_SECRET repository secret (the same value as on the ideasquared-bot Worker) and re-run."

if [ "$env_name" = "production" ]; then
  echo "::error::$message"
  exit 1
fi
echo "::warning::$message"
