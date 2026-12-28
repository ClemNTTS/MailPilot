#!/usr/bin/env bash
# What a customer does on update day: the previous release is installed and holds data,
# then the distribution file and the images of this commit take its place.
#
#   upgrade-from-previous-release.sh PREVIOUS_TAG API_IMAGE:TAG WEB_IMAGE:TAG
#
# With COMPOSE_FILE_OF=previous-release the installation keeps the distribution file it
# has and only the images change: what an update started from the application does.
#
# The images of this commit must already be built under the two names given. Run from the
# repository root; works in ./upgrade. Fails unless the installation's fingerprint (rows,
# documents read back and checked, secrets opened) is the same before and after.
set -euo pipefail

previous="$1"
api="$2"
web="$3"
port="${MAILPILOT_PORT:-3000}"
address="http://localhost:${port}/api/v1"
account='{"full_name":"CI","email":"ci@mailpilot.example","password":"ci-only-passphrase-2026","organization_name":"CI"}'

mkdir upgrade
cd upgrade
# A failure says why: which container is not well, what it and its health check wrote,
# and what the machine had left.
explain() {
  code=$?
  [ "$code" = 0 ] && return
  echo "::endgroup::"
  echo "::group::Why it failed"
  docker compose ps -a || true
  for name in $(docker compose ps -a --format '{{.Name}} {{.Health}} {{.State}}' \
    | awk '$2 == "unhealthy" || $3 == "exited" || $3 == "restarting" {print $1}'); do
    echo "--- $name"
    docker inspect "$name" --format '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' || true
    docker inspect "$name" --format '{{range .State.Health.Log}}{{.ExitCode}} {{.Output}}{{end}}' 2> /dev/null | tail -5 || true
    docker logs --tail 60 "$name" 2>&1 || true
  done
  df -h / | tail -1
  free -m | sed -n 2p
  echo "::endgroup::"
}
trap explain EXIT
fingerprint() {
  # Nothing may write while the installation is described.
  docker compose stop scheduler worker frontend
  docker compose exec -T backend python -m app.fingerprint
}

echo "::group::Install ${previous} as published, load the examples"
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
# The examples of the previous release need the fixed rules to be asked for.
export MAILPILOT_VERSION="${previous#v}" EXTRACTION_PROVIDER=deterministic
# Releases up to 0.8.0 never start when the storage password they draw begins with a
# dash (one time in sixty-four): their health check reads it as an option. That defect
# is theirs and is tested elsewhere; here the secrets are drawn first, and drawn again
# in that one case, so that this job only speaks about the update.
for _ in 1 2 3 4 5; do
  docker compose run --rm init
  first="$(docker compose run --rm --no-deps --entrypoint sh init \
    -c 'head -c 1 /run/mailpilot/minio_password')"
  [ "$first" != "-" ] && break
  docker compose down -v
done
docker compose up -d --wait
status() { curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "$@"; }
test "$(status -c cookies.txt -d "$account" "$address/setup")" = 201
csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/load")" = 202
for attempt in $(seq 1 60); do
  state="$(curl --fail -s -b cookies.txt "$address/setup/checklist")"
  case "$state" in *'"state":"done"'*) break ;; *'"state":"failed"'*) echo "$state"; exit 1 ;; esac
  sleep 3
done
echo "$state" | grep -q '"state":"done"'
fingerprint | tee before.json
grep -q '"cases": 5' before.json
grep -q '"missing": 0' before.json
docker compose exec -T backend python -m app.first_boot run alembic current 2>&1 | tail -1 | tee migration-before
echo "::endgroup::"

if [ "${COMPOSE_FILE_OF:-this-commit}" = previous-release ]; then
  echo "::group::Replace the images by this commit's, keep the distribution file of ${previous}"
else
  echo "::group::Replace the distribution file and the images by this commit's"
  cp ../deploy/docker-compose.yml docker-compose.yml
fi
export MAILPILOT_API_IMAGE="${api%:*}" MAILPILOT_WEB_IMAGE="${web%:*}" MAILPILOT_VERSION="${api##*:}"
# The services that write on their own stay down until the installation is described.
docker compose up -d --wait postgres redis minio backend
docker compose exec -T backend python -m app.first_boot run alembic current 2>&1 | tail -1 | tee migration-after
# Read through the image's entry point: without it the command looks at no database
# and says nothing, which used to pass for an answer.
grep -q '(head)' migration-after
fingerprint | tee after.json
echo "::endgroup::"

diff before.json after.json
# Back in service, and the account of the previous release still signs in.
docker compose up -d --wait
login='{"email":"ci@mailpilot.example","password":"ci-only-passphrase-2026"}'
test "$(status -d "$login" "$address/auth/login")" = 200
curl --fail -s "$address/health/ready" | grep -q '"storage":{"ok":true}'
# The backup of the file in place — its own script, or the image's — still writes a
# complete archive of the updated installation.
docker compose --profile tools run --rm backup
archive="$(ls backups | grep -E '^mailpilot-.*\.tar$' | tail -1)"
mkdir check && sudo tar -xf "backups/$archive" -C check
(cd check && sudo sha256sum -c MANIFEST.sha256)
echo "Upgraded from ${previous}: same fingerprint, migration $(cat migration-before) -> $(cat migration-after)."
