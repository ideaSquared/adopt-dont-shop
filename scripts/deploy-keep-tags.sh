#!/usr/bin/env bash
# Works out, per image, whether this deploy changes it, so deploy.yml only
# restarts the containers whose image actually changed.
#
# deploy.yml copies an unchanged image to the new commit's tag by digest
# (scripts/image-keys.mjs), but compose recreates a container whenever its
# `image:` string changes, digest or not. So for every image whose new image
# (this deploy's SHA, or its manual override) has the same image id as the
# one running now, this pins the running tag instead (a SERVICE_*/APP_*_TAG
# override for scripts/deploy-pin-env.sh), and compose leaves it alone.
#
# The running tag comes from the host .env (an override, else DEPLOY_SHA).
# Run on the deploy host from /opt/ads/<env> after the new images are pulled
# and before deploy-pin-env.sh. Prints three lines:
#   overrides=KEY=sha,...   every override to pin: kept tags plus this deploy's
#                           manual ones (TAG_OVERRIDES)
#   changed=img img         images this deploy changes
#   previous=KEY=sha,...    the running tag of every image (for rollback)
#
# Env: SHA, ENV, IMAGE_PREFIX, IMAGES (space-separated), TAG_OVERRIDES.
set -euo pipefail

: "${SHA:?}" "${ENV:?}" "${IMAGE_PREFIX:?}" "${IMAGES:?}"

key_for() { printf '%s_TAG' "$(printf '%s' "$1" | tr 'a-z-' 'A-Z_')"; }
tag_for() {
  case "$1" in
    app-*) printf '%s-%s' "$2" "$ENV" ;;
    *) printf '%s' "$2" ;;
  esac
}
env_value() { { grep -E "^$1=" .env || true; } | tail -n1 | cut -d= -f2-; }
manual_value() {
  printf '%s\n' "${TAG_OVERRIDES:-}" | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
    { grep -E "^$1=" || true; } | tail -n1 | cut -d= -f2-
}
image_id() { docker image inspect --format '{{.Id}}' "$1" 2> /dev/null || true; }

running_sha="$(env_value DEPLOY_SHA)"
overrides=()
changed=()
previous=()

for image in $IMAGES; do
  key="$(key_for "$image")"
  prev="$(env_value "$key")"
  prev="${prev:-$running_sha}"
  manual="$(manual_value "$key")"
  target="${manual:-$SHA}"
  [ -n "$prev" ] && previous+=("$key=$prev")

  if [ -n "$prev" ]; then
    prev_id="$(image_id "$IMAGE_PREFIX/$image:$(tag_for "$image" "$prev")")"
    target_id="$(image_id "$IMAGE_PREFIX/$image:$(tag_for "$image" "$target")")"
    if [ -n "$prev_id" ] && [ "$prev_id" = "$target_id" ]; then
      [ "$prev" != "$SHA" ] && overrides+=("$key=$prev")
      continue
    fi
  fi
  [ -n "$manual" ] && overrides+=("$key=$manual")
  changed+=("$image")
done

join() {
  local IFS="$1"
  shift
  printf '%s' "$*"
}
printf 'overrides=%s\n' "$(join , "${overrides[@]+"${overrides[@]}"}")"
printf 'changed=%s\n' "$(join ' ' "${changed[@]+"${changed[@]}"}")"
printf 'previous=%s\n' "$(join , "${previous[@]+"${previous[@]}"}")"
