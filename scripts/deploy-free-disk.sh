#!/usr/bin/env bash
# Free disk on the deploy host before a deploy pulls its images.
#
# Every deploy pulls up to 15 new image tags. The prune at the end of a
# deploy only runs when the deploy succeeds, so once the disk fills, every
# later deploy fails mid-pull and nothing ever frees the space again.
#
# Removes every image no container uses. The running containers' images stay:
# they are what the auto-rollback in scripts/deploy-rollout.sh returns to.
# Older SHAs are re-pulled from GHCR on rollback (rollback.yml pulls first).
#
# A failed prune is a warning, not a failure: the pull reports a full disk
# on its own, and a prune error alone should not block a deploy.
#
# Usage (on the deploy host, from /opt/ads/<env>):
#   scripts/deploy-free-disk.sh
set -uo pipefail

if ! docker image prune -af; then
  echo "::warning::docker image prune failed before pulling; check disk space on the host."
fi
