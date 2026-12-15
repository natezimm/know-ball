#!/usr/bin/env bash
# Serialize image pulls and container replacement with backups and storage cleanup.
#
#   deploy.sh <commit-sha> [sha256:<digest>]
#
# CI passes the digest of the image it tested; the commit's tag must resolve to it, or nothing changes.
# A manual rollback can leave the digest out and run an earlier commit's tag as it is.
set -euo pipefail
[[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected a full commit SHA' >&2; exit 1; }
[[ -z "${2:-}" || "$2" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Expected the digest as sha256:<64 hex>' >&2; exit 1; }
REPO=ghcr.io/natezimm/know-ball
cd "${KNOWBALL_ROOT:-$HOME/know-ball}"
exec 9>.operations.lock
flock -w 600 9
docker pull -q "$REPO:$1" >/dev/null
if [ -n "${2:-}" ]; then
  digests="$(docker image inspect --format '{{join .RepoDigests "\n"}}' "$REPO:$1")"
  if ! grep -qxF "$REPO@$2" <<<"$digests"; then
    echo "$REPO:$1 is not the tested image $2 (it has: ${digests//$'\n'/ }); nothing changed." >&2
    exit 1
  fi
fi
sed -i '/^KNOWBALL_TAG=/d' .env
printf 'KNOWBALL_TAG=%s\n' "$1" >> .env
docker compose pull -q
docker compose up -d --remove-orphans
