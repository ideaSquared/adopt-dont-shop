#!/bin/sh
# Inject debug IDs into a frontend bundle and upload its source maps to
# GlitchTip (or any Sentry-compatible server). Run by Dockerfile.app's build
# stage, before the .map files are deleted:
#
#   sh scripts/upload-sourcemaps.sh /app/apps/<app>/dist
#
# Debug IDs, not releases: `sourcemaps inject` writes a debug ID into each .js
# file and its .map, and the browser SDK reports it with every stack frame, so
# GlitchTip matches frames to maps without the build and the SDK agreeing on a
# release name.
#
# Settings (build args, not secret):
#   SENTRY_ORG, SENTRY_PROJECT  where to upload; both needed
#   SENTRY_URL                  the server, e.g. https://ads-glitchtip.adoptdontshop.app/
#                               (unset: sentry-cli's default, sentry.io)
# Secrets (BuildKit secret files in $SECRETS_DIR, default /run/secrets, so they
# never land in an image layer or the image history):
#   sentry_auth                  the auth token; needed
#   sentry_access_client_id      Cloudflare Access service token, sent as the
#   sentry_access_client_secret  CF-Access-Client-Id/-Secret headers; both or neither
#
# Never fails the build: missing settings skip the upload and a failed upload
# is reported, each with a WARNING line, and the image is built either way.
# A deploy must not be blocked by its error tracker; the cost is stack traces
# that stay minified until the next build uploads. Never prints a secret.
set -u

DIST="${1:?usage: upload-sourcemaps.sh <dist dir>}"
SECRETS_DIR="${SECRETS_DIR:-/run/secrets}"
# Pinned so a sentry-cli release cannot change the upload under us.
SENTRY_CLI="${SENTRY_CLI:-pnpm dlx @sentry/cli@3.8.2}"

warn() {
  echo "WARNING: $1 Stack traces from this image will NOT be symbolicated (ADS-1319)." >&2
}

# A secret file's contents without line breaks; empty when the secret was not passed.
read_secret() {
  if [ -s "$SECRETS_DIR/$1" ]; then tr -d '\r\n' < "$SECRETS_DIR/$1"; fi
}

TOKEN="$(read_secret sentry_auth)"
ACCESS_ID="$(read_secret sentry_access_client_id)"
ACCESS_SECRET="$(read_secret sentry_access_client_secret)"

if [ -z "$TOKEN" ] || [ -z "${SENTRY_ORG:-}" ] || [ -z "${SENTRY_PROJECT:-}" ]; then
  warn "SENTRY_AUTH_TOKEN (or SENTRY_ORG/SENTRY_PROJECT) not set, skipping the source map upload."
  exit 0
fi

if { [ -n "$ACCESS_ID" ] && [ -z "$ACCESS_SECRET" ]; } || { [ -z "$ACCESS_ID" ] && [ -n "$ACCESS_SECRET" ]; }; then
  warn "Only one of the Cloudflare Access client id and secret is set, skipping the source map upload."
  exit 0
fi

# Global options go before the subcommand. The auth token travels in the
# environment, never in the arguments.
set --
if [ -n "${SENTRY_URL:-}" ]; then
  set -- "$@" --url "$SENTRY_URL"
fi
if [ -n "$ACCESS_ID" ]; then
  set -- "$@" --header "CF-Access-Client-Id:$ACCESS_ID" --header "CF-Access-Client-Secret:$ACCESS_SECRET"
fi
export SENTRY_AUTH_TOKEN="$TOKEN"

# $SENTRY_CLI is split into words on purpose ("pnpm dlx @sentry/cli@x").
# shellcheck disable=SC2086
if ! $SENTRY_CLI sourcemaps inject "$DIST"; then
  warn "sentry-cli could not inject debug IDs into $DIST, skipping the source map upload."
  exit 0
fi

# shellcheck disable=SC2086
if ! $SENTRY_CLI "$@" sourcemaps upload --org "$SENTRY_ORG" --project "$SENTRY_PROJECT" "$DIST"; then
  warn "The source map upload to ${SENTRY_URL:-sentry.io} failed (check the auth token, the Cloudflare Access service token and that GlitchTip is up)."
  exit 0
fi

echo "Uploaded the source maps in $DIST to ${SENTRY_URL:-sentry.io} ($SENTRY_ORG/$SENTRY_PROJECT)."
