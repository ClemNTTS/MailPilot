#!/usr/bin/env bash
# The way back, as docs/installation.md gives it: the previous release holds data and
# is backed up, it is updated to this commit and used, then brought back to the previous
# release by restoring that backup under the distribution file it had.
#
#   return-to-previous-release.sh PREVIOUS_TAG API_IMAGE:TAG WEB_IMAGE:TAG
#
# Fails unless the installation is, at the end, what it was before the update: same
# fingerprint (rows, documents read back and checked, secrets opened), same migration,
# same version served — and unless what was done after the update is gone.
#
# The images of this commit must already be built under the two names given. Run from
# the repository root; works in ./return. PYTHON names the interpreter where « python3 »
# is not one.
set -Eeuo pipefail

previous="$1"
api="$2"
web="$3"
port="${MAILPILOT_PORT:-3000}"
address="http://localhost:${port}/api/v1"
account='{"full_name":"CI","email":"ci@mailpilot.example","password":"ci-only-passphrase-2026","organization_name":"CI"}'
login='{"email":"ci@mailpilot.example","password":"ci-only-passphrase-2026"}'
python="${PYTHON:-python3}"

mkdir return
cd return
explain() {
  code=$?
  [ "$code" = 0 ] && return
  echo "::endgroup::"
  echo "::group::Why it failed"
  docker compose ps -a || true
  docker compose logs --tail 40 backend || true
  echo "::endgroup::"
}
trap explain EXIT
trap 'echo "Stopped at line $LINENO: $BASH_COMMAND" >&2' ERR

# The code of an answer; « 000 » when none came.
status() {
  curl -s --max-time 30 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "$@" || true
}
signed_in() {
  test "$(status -c cookies.txt -d "$login" "$address/auth/login")" = 200
  csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
}
fingerprint() {
  # Nothing may write while the installation is described.
  docker compose stop scheduler worker frontend > /dev/null 2>&1
  docker compose exec -T backend python -m app.fingerprint | tr -d '\r'
}
migration() {
  docker compose exec -T backend python -m app.first_boot run alembic current 2>&1 | tail -1 | tr -d '\r'
}
served() {
  curl -s --max-time 30 -b cookies.txt "$address/system/version" |
    "$python" -c 'import json, sys; print(json.load(sys.stdin)["current"])' | tr -d '\r'
}

echo "::group::Install ${previous} as published, load the examples, back up"
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
export MAILPILOT_VERSION="${previous#v}" EXTRACTION_PROVIDER=deterministic
docker compose up -d --wait
[ "$(status -c cookies.txt -d "$account" "$address/setup")" = 201 ] || signed_in
csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/load")" = 202
for attempt in $(seq 1 60); do
  state="$(curl --fail -s --max-time 30 -b cookies.txt "$address/setup/checklist" || true)"
  case "$state" in *'"state":"done"'*) break ;; *'"state":"failed"'*) echo "$state"; exit 1 ;; esac
  sleep 3
done
echo "$state" | grep -q '"state":"done"'
served | tee version-before
test "$(cat version-before)" = "${previous#v}"
fingerprint | tee before.json
grep -q '"cases": 5' before.json
grep -q '"missing": 0' before.json
migration | tee migration-before
docker compose up -d --wait
# What the documentation asks for before any update.
docker compose --profile tools run --rm backup
archive="$(ls backups | grep -E '^mailpilot-.*\.tar$' | tail -1)"
test -n "$archive"
echo "::endgroup::"

echo "::group::Update to this commit: its distribution file, its images; then use it"
cp ../deploy/docker-compose.yml docker-compose.yml
export MAILPILOT_API_IMAGE="${api%:*}" MAILPILOT_WEB_IMAGE="${web%:*}" MAILPILOT_VERSION="${api##*:}"
docker compose up -d --wait
migration | tee migration-updated
grep -q '(head)' migration-updated
# Something is done after the update, that a real return loses: the examples are removed.
signed_in
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/remove")" = 200
fingerprint > updated.json
if diff -q before.json updated.json > /dev/null; then echo "Nothing changed after the update"; exit 1; fi
echo "::endgroup::"

echo "::group::Return to ${previous}: its distribution file, the backup written before the update"
# « down » without « -v »: the containers of this commit go, the volumes stay.
docker compose --profile tools down
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
unset MAILPILOT_API_IMAGE MAILPILOT_WEB_IMAGE
export MAILPILOT_VERSION="${previous#v}"
docker compose --profile tools run --rm restore "$archive"
# The services that write on their own stay down until the installation is described.
docker compose up -d --wait postgres redis minio backend
echo "::endgroup::"

echo "::group::Judge: the installation of before the update"
# Before anybody signs in: a sign-in is written in the audit trail.
fingerprint | tee returned.json
diff before.json returned.json
migration | tee migration-returned
diff migration-before migration-returned
docker compose up -d --wait
signed_in
served | tee version-returned
diff version-before version-returned
curl --fail -s --max-time 30 "$address/health/ready" | grep -q '"storage":{"ok":true}'
echo "::endgroup::"
echo "Back to ${previous} from this commit: same fingerprint, migration $(cat migration-updated) -> $(cat migration-returned)."
