#!/usr/bin/env bash
# Select the blackbox-public-endpoints probe targets for this environment.
#
# Prometheus config has no env-var interpolation, and deploy.yml/rollback.yml
# overwrite observability/ on the host every time, so the probe target cannot
# be edited on the host. Instead each environment's targets live in the repo
# (observability/prometheus/targets/<env>.yml) and this script copies the
# right one to observability/prometheus/targets/active.yml, which
# docker-compose.observability.yml mounts into Prometheus as a file_sd file.
# Prometheus re-reads file_sd files when they change; no restart needed.
#
# An unknown environment gets an empty target list and a warning rather than
# a failure: a rollback must not stop on a monitoring file.
#
# Usage (on the deploy host, from /opt/ads/<env>):
#   scripts/deploy-probe-targets.sh "$ENV"
set -euo pipefail

env_name="${1:-}"
dir="observability/prometheus/targets"
dest="$dir/active.yml"

mkdir -p "$dir"

if [[ "$env_name" =~ ^[a-z][a-z0-9-]*$ ]] && [ -f "$dir/$env_name.yml" ]; then
  # cp writes into an existing active.yml in place (same inode), so the file
  # bind-mounted into a running Prometheus container sees the new content.
  cp "$dir/$env_name.yml" "$dest"
  echo "Probe targets: using $dir/$env_name.yml."
else
  echo "::warning::No probe targets for environment '$env_name' ($dir/$env_name.yml); the blackbox-public-endpoints job will probe nothing."
  printf '[]\n' > "$dest"
fi
