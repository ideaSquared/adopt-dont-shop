#!/bin/sh
# Writes /runtime-config.js for an app-* container at start-up. Dockerfile.app
# installs it as /docker-entrypoint.d/40-ads-runtime-config.sh, which the nginx
# image's entrypoint runs before nginx starts; nginx serves the file at
# /runtime-config.js and apps/*/index.html loads it before the bundle.
#
# The values come from the container environment (docker-compose.staging.yml /
# docker-compose.prod.yml), not build args: images are reused across commits
# when their content key is unchanged (scripts/image-keys.mjs), so a baked-in
# SHA would be the commit that built the image, not the deploy running it.
#
#   SENTRY_RELEASE  the deployed git SHA (the same value the services report)
#   DEPLOY_ENV      staging | production
#
# Anything that is not a hex SHA or a known environment is dropped, so nothing
# from the environment can inject script. A failed write never stops nginx:
# the app then reports errors without a release, as before.

out="${RUNTIME_CONFIG_PATH:-/tmp/runtime-config.js}"

release=null
if printf '%s' "${SENTRY_RELEASE:-}" | grep -Eqx '[0-9a-f]{7,40}'; then
  release="\"$SENTRY_RELEASE\""
fi

environment=null
case "${DEPLOY_ENV:-}" in
  staging | production) environment="\"$DEPLOY_ENV\"" ;;
esac

if ! printf 'window.__ADS_RUNTIME__ = { "release": %s, "environment": %s };\n' \
  "$release" "$environment" > "$out" 2>/dev/null; then
  echo "WARNING: could not write $out - error reports will carry no release or environment."
fi

exit 0
