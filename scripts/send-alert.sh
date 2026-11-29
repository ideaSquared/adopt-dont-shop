#!/usr/bin/env bash
# Sends one operational alert through ideasquared-bot's POST /alert endpoint, which posts it to
# the project's github channel in Discord and pings @everyone.
#
# Usage: scripts/send-alert.sh <critical|warning> <title> [details] [source]
#
# Environment:
#   ALERT_URL     ideasquared-bot's /alert endpoint (not a secret)
#   ALERT_SECRET  HMAC key shared with ideasquared-bot; signs the request body
#
# Unconfigured (either variable empty) is a valid state: it skips quietly. A failed send never
# fails the caller and prints only the HTTP status, never the URL, the secret or the body.
set -uo pipefail

severity="${1:?usage: send-alert.sh <critical|warning> <title> [details] [source]}"
title="${2:?usage: send-alert.sh <critical|warning> <title> [details] [source]}"
details="${3:-}"
source_name="${4:-github-actions}"

if [ -z "${ALERT_URL:-}" ] || [ -z "${ALERT_SECRET:-}" ]; then
  echo "ALERT_URL or ALERT_SECRET not set - skipping alert."
  exit 0
fi

body=$(jq -cn \
  --arg severity "$severity" --arg title "$title" \
  --arg details "$details" --arg source "$source_name" \
  '{project: "ads", severity: $severity, title: $title[0:200],
    details: $details[0:1500], source: $source[0:100]}')

# HMAC-SHA256 (RFC 2104) built from `openssl dgst`, so it runs on the deploy host, which has no
# node. `openssl dgst -hmac <key>` would put the key in argv, where a process listing shows it;
# here it only ever passes through bash builtins and pipes.
hmac_sha256_hex() {  # <message>; key in ALERT_SECRET
  local key_hex ipad="" opad="" byte esc
  if [ "$(printf '%s' "$ALERT_SECRET" | LC_ALL=C wc -c)" -gt 64 ]; then
    key_hex=$(printf '%s' "$ALERT_SECRET" | openssl dgst -sha256 -binary | od -An -tx1 -v)
  else
    key_hex=$(printf '%s' "$ALERT_SECRET" | od -An -tx1 -v)
  fi
  key_hex=$(printf '%s' "$key_hex" | tr -d ' \n')
  while [ "${#key_hex}" -lt 128 ]; do key_hex="${key_hex}00"; done
  while [ -n "$key_hex" ]; do
    byte=$((16#${key_hex:0:2}))
    key_hex="${key_hex:2}"
    printf -v esc '\\x%02x' $((byte ^ 0x36))
    ipad="$ipad$esc"
    printf -v esc '\\x%02x' $((byte ^ 0x5c))
    opad="$opad$esc"
  done
  # shellcheck disable=SC2059  # the pads are escape sequences printf must expand
  { printf "$opad"; { printf "$ipad"; printf '%s' "$1"; } | openssl dgst -sha256 -binary; } |
    openssl dgst -sha256 | awk '{print $NF}'
}
signature=$(hmac_sha256_hex "$body")

status=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ALERT_URL" \
  -H 'Content-Type: application/json' \
  -H "X-Alert-Signature-256: sha256=${signature}" \
  --data-binary "$body") || true

case "$status" in
  2??) ;;
  *) echo "::warning::Alert not sent (HTTP ${status:-000})." ;;
esac
exit 0
