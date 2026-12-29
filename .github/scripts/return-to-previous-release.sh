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
# The update is given what makes a return necessary: a migration the previous release
# does not know. It is added to this commit's server image for the trial (one table),
# so the scenario stays the real case — the old version cannot read the new schema —
# even when this commit and the previous release have the same migrations.
#
# The images of this commit must already be built under the two names given. Run from
# the repository root; works in ./return. INSTALL_ENV (lines added to the installation's
# .env) lets it run beside another one; PYTHON names the interpreter where « python3 »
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
  docker compose logs --tail 40 backend init || true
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
image_of() {
  docker inspect "$(docker compose ps -aq "$1" | tr -d '\r')" --format '{{.Config.Image}}' | tr -d '\r'
}
# What the installation follows is written in its .env, as on a real server.
follow() { # VERSION [API_IMAGE WEB_IMAGE]
  {
    echo "MAILPILOT_VERSION=$1"
    if [ -n "${2:-}" ]; then
      echo "MAILPILOT_API_IMAGE=$2"
      echo "MAILPILOT_WEB_IMAGE=$3"
    fi
    echo "EXTRACTION_PROVIDER=deterministic"
    # No scheduled backup in the middle of the scenario.
    echo "BACKUP_AT=off"
    printf '%s' "${INSTALL_ENV:-}"
  } > .env
}
served() {
  curl -s --max-time 30 -b cookies.txt "$address/system/version" |
    "$python" -c 'import json, sys; print(json.load(sys.stdin)["current"])' | tr -d '\r'
}

echo "::group::Install ${previous} as published, load the examples, back up"
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
follow "${previous#v}"
# Never on an installation that is already there: this scenario wipes and restores.
if [ -n "$(docker compose ps -aq)" ]; then
  echo "The project « $(docker compose config --format json | "$python" -c 'import json, sys; print(json.load(sys.stdin)["name"])') » already has containers: not touched."
  exit 1
fi
docker compose up -d --wait
old_image="$(image_of backend)"
test "$(status -c cookies.txt -d "$account" "$address/setup")" = 201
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
# A secret is there to be lost: the fingerprint opens it with the installation's key.
"$python" -c 'import json; assert json.load(open("before.json"))["secrets"]["opened"] >= 1'
docker compose exec -T backend python -m app.fingerprint --stored-objects | tr -d '\r' | tee objects-before
migration | tee migration-before
docker compose up -d --wait
# What the documentation asks for before any update.
docker compose --profile tools run --rm backup
archive="$(ls backups | grep -E '^mailpilot-.*\.tar$' | tail -1)"
test -n "$archive"
echo "::endgroup::"

echo "::group::Update to this commit, with one migration more; then use it"
# The trial migration: one table, on top of this commit's head.
head="$(docker run --rm --entrypoint alembic "$api" heads | awk '{print $1}' | tr -d '\r')"
mkdir next
cat > next/9999_return_trial.py << MIGRATION
"""A table the previous release does not know: what makes a return necessary."""
from alembic import op
import sqlalchemy as sa

revision = "9999"
down_revision = "$head"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("return_trial", sa.Column("id", sa.Integer, primary_key=True))


def downgrade() -> None:
    op.drop_table("return_trial")
MIGRATION
printf 'FROM %s\nCOPY 9999_return_trial.py /app/alembic/versions/\n' "$api" |
  docker build -q -t return-trial-api:next -f - next > /dev/null
cp ../deploy/docker-compose.yml docker-compose.yml
follow next return-trial-api "${web%:*}"
docker tag "$web" "${web%:*}:next"
docker compose up -d --wait
# It is this commit that runs, on a schema the previous release cannot read.
test "$(image_of backend)" = return-trial-api:next
test "$(image_of backend)" != "$old_image"
migration | tee migration-updated
grep -q '^9999 (head)' migration-updated
# Something is done after the update, that a real return loses: the examples are removed.
signed_in
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/remove")" = 200
fingerprint > updated.json
if diff -q before.json updated.json > /dev/null; then echo "Nothing changed after the update"; exit 1; fi
echo "::endgroup::"

echo "::group::Return to ${previous}: its distribution file, the backup written before the update"
# « down » without « -v »: the containers of this commit go, the volumes stay.
docker compose --profile tools --profile self-update down
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
follow "${previous#v}"
docker compose --profile tools run --rm restore "$archive"
# The services that write on their own stay down until the installation is described.
docker compose up -d --wait --remove-orphans postgres redis minio backend
echo "::endgroup::"

echo "::group::Judge: the installation of before the update, on the image of before"
test "$(image_of backend)" = "$old_image"
# Before anybody signs in: a sign-in is written in the audit trail.
fingerprint | tee returned.json
diff before.json returned.json
docker compose exec -T backend python -m app.fingerprint --stored-objects | tr -d '\r' | tee objects-returned
diff objects-before objects-returned
migration | tee migration-returned
diff migration-before migration-returned
docker compose up -d --wait --remove-orphans
# No container of this commit is left: neither its image, nor a service the file of
# before does not name. Which services that is depends on the release returned to: the
# 0.11.0 had no « backup-schedule », the 0.12.0 has one.
if docker compose ps -a --format '{{.Image}}' | grep 'return-trial'; then exit 1; fi
docker compose --profile '*' config --services | tr -d '\r' | sort > services-of-before
docker compose ps -a --format '{{.Service}}' | tr -d '\r' | sort -u > services-left
if [ -n "$(comm -13 services-of-before services-left)" ]; then
  comm -13 services-of-before services-left
  exit 1
fi
signed_in
served | tee version-returned
diff version-before version-returned
curl --fail -s --max-time 30 "$address/health/ready" | grep -q '"storage":{"ok":true}'
echo "::endgroup::"
echo "Back to ${previous} from this commit: same fingerprint, migration $(cat migration-updated) -> $(cat migration-returned)."
