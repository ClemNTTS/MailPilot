#!/usr/bin/env bash
# The update an administrator starts from the application, played to its end: the
# previous release is installed and holds data, the images of this commit are published
# where the installation looks for them, the « Mettre à jour » button is pressed through
# the API, and the installation is judged once the updater says it is done.
#
#   update-from-application.sh PREVIOUS_TAG API_IMAGE:TAG WEB_IMAGE:TAG
#
# Nothing published is replaced or needed for the new version: a registry local to the
# job serves the images under the tag « latest », the one an installation follows.
# Then the same update is asked again with an image that no longer exists: it must fail
# at the download, and leave the application in service as it was.
#
# Run from the repository root; works in ./selfupdate. REGISTRY_PORT, MAILPILOT_PORT and
# INSTALL_ENV (lines added to the installation's .env) let it run beside another one;
# PYTHON names the interpreter where « python3 » is not one.
set -euo pipefail

previous="$1"
api="$2"
web="$3"
port="${MAILPILOT_PORT:-3000}"
registry="localhost:${REGISTRY_PORT:-5000}"
registry_name="${REGISTRY_NAME:-selfupdate-registry}"
published="${PUBLISHED_IMAGES:-ghcr.io/clemntts}"
address="http://localhost:${port}/api/v1"
account='{"full_name":"CI","email":"ci@mailpilot.example","password":"ci-only-passphrase-2026","organization_name":"CI"}'

mkdir selfupdate
cd selfupdate
explain() {
  code=$?
  [ "$code" = 0 ] && return
  echo "::endgroup::"
  echo "::group::Why it failed"
  docker compose --profile self-update ps -a || true
  docker compose --profile self-update exec -T updater cat /state/status /state/log || true
  docker compose logs --tail 40 backend frontend || true
  echo "::endgroup::"
}
trap explain EXIT
# Which check stopped the script: without it, a silent « test » leaves no trace.
trap 'echo "Stopped at line $LINENO: $BASH_COMMAND"' ERR

python="${PYTHON:-python3}"
status() { curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "$@"; }
# One value of the answer of /system/version, e.g. « self_update.state ».
version() {
  curl -s -b cookies.txt "$address/system/version" | "$python" -c '
import json, sys
value = json.load(sys.stdin)
for key in sys.argv[1].split("."):
    value = value[key]
print(json.dumps(value) if isinstance(value, (list, dict)) else value)' "$1" 2> /dev/null | tr -d '\r' || true
}
publish() {
  docker tag "$1" "$registry/$2:latest"
  docker push -q "$registry/$2:latest"
}
image_of() { docker inspect "$(docker compose ps -q "$1")" --format '{{.Image}}'; }
# Without what an update writes of its own (its request in the audit trail), the
# installation must hold the same thing before and after.
fingerprint() {
  docker compose stop scheduler worker > /dev/null 2>&1
  docker compose exec -T backend python -m app.fingerprint | "$python" -c '
import json, sys
found = json.load(sys.stdin)
found["rows"] = {name: count for name, count in found["rows"].items() if "audit" not in name}
print(json.dumps(found, sort_keys=True))' | tr -d '\r'
}
# Press the button, wait for the updater to say how it ended.
update() {
  csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
  test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/system/update")" = 202
  # The API restarts on the way: an answer that does not come is not an ending.
  for attempt in $(seq 1 120); do
    state="$(version self_update.state)"
    requested="$(version self_update.requested)"
    if [ "$requested" = False ] || [ "$requested" = false ]; then
      case "$state" in done | failed) break ;; esac
    fi
    sleep 3
  done
  echo "update ended: $state"
  docker compose --profile self-update exec -T updater cat /state/log
}

echo "::group::A registry of the job, serving ${previous} as « latest »"
docker run -d --name "$registry_name" -p "127.0.0.1:${registry#*:}:5000" \
  -e REGISTRY_STORAGE_DELETE_ENABLED=true registry:2 > /dev/null
for image in mailpilot-api mailpilot-web; do
  docker pull -q "$published/$image:${previous#v}"
  publish "$published/$image:${previous#v}" "$image"
done
echo "::endgroup::"

echo "::group::Install ${previous} from that registry, load the examples"
git show "${previous}:deploy/docker-compose.yml" > docker-compose.yml
# The updater reads this file too: it is where the installation says what it follows.
{
  echo "MAILPILOT_API_IMAGE=$registry/mailpilot-api"
  echo "MAILPILOT_WEB_IMAGE=$registry/mailpilot-web"
  echo "MAILPILOT_VERSION=latest"
  echo "EXTRACTION_PROVIDER=deterministic"
  printf '%s' "${INSTALL_ENV:-}"
} > .env
docker compose up -d --wait
test "$(status -c cookies.txt -d "$account" "$address/setup")" = 201
csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/load")" = 202
for attempt in $(seq 1 60); do
  # One poll that gets no answer is not an ending: the last one read is judged below.
  state="$(curl --fail -s -b cookies.txt "$address/setup/checklist" || true)"
  case "$state" in *'"state":"done"'*) break ;; *'"state":"failed"'*) echo "$state"; exit 1 ;; esac
  sleep 3
done
echo "$state" | grep -q '"state":"done"'
docker compose --profile self-update up -d updater
for attempt in $(seq 1 20); do
  [ "$(version self_update.available)" = True ] && break
  sleep 3
done
test "$(version self_update.available)" = True
fingerprint | tee before.json
grep -q '"cases": 5' before.json
grep -q '"missing": 0' before.json
old_image="$(image_of backend)"
echo "::endgroup::"

echo "::group::Publish this commit, update from the application"
publish "$api" mailpilot-api
publish "$web" mailpilot-web
update
test "$state" = done
echo "::endgroup::"

echo "::group::Judge the installation: version served, migrations, data, steps shown"
new_image="$(docker image inspect "$api" --format '{{.Id}}')"
test "$(image_of backend)" = "$new_image"
test "$(image_of backend)" != "$old_image"
test "$(image_of worker)" = "$new_image"
test "$(image_of frontend)" = "$(docker image inspect "$web" --format '{{.Id}}')"
# The version the application says it runs is this commit's.
test "$(version current)" = "$(sed -n 's/^version = "\(.*\)"/\1/p' ../backend/pyproject.toml | head -1 | tr -d '\r')"
docker compose exec -T backend python -m app.first_boot run alembic current 2>&1 | tail -1 | tr -d '\r' | tee migration
grep -q '(head)' migration
curl --fail -s "$address/health/ready" | grep -q '"storage":{"ok":true}'
# What the settings card shows: the three steps, all done.
version self_update.steps | tee steps.json
"$python" - <<'PY'
import json
steps = json.load(open("steps.json"))
assert [step["key"] for step in steps] == ["backup", "images", "restart"], steps
assert {step["status"] for step in steps} == {"done"}, steps
PY
# A full backup was written before anything changed: read where the updater wrote it.
archive="$(ls backups | grep -E '^mailpilot-.*\.tar$' | tail -1)"
test -n "$archive"
docker compose --profile self-update exec -T updater sh -c '
  cd "$(mktemp -d)" && tar -xf "/backups/$1" && sha256sum -c MANIFEST.sha256 > /dev/null &&
  tar -tzf secrets.tar.gz | grep -q postgres_password &&
  tar -tzf documents.tar.gz | grep -q "/xl.meta$"' sh "$archive"
fingerprint | tee after.json
diff before.json after.json
docker compose up -d --wait
echo "::endgroup::"

echo "::group::The same update with an image that no longer exists"
# The first update was run by the script of ${previous}, the one that installation had.
# Started again, the updater runs the script this commit left in its place.
test "$(docker compose --profile self-update exec -T updater sha256sum /tools/update.sh | cut -d' ' -f1)" \
  = "$(sha256sum ../backend/tools/update.sh | cut -d' ' -f1)"
docker compose --profile self-update restart updater > /dev/null
for attempt in $(seq 1 20); do
  [ "$(version self_update.available)" = True ] && break
  sleep 3
done
test "$(version self_update.available)" = True
before_failure="$(ls backups | grep -cE '^mailpilot-.*\.tar$')"
running="$(docker compose ps -q backend)"
digest="$(curl -sI -H 'Accept: application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json' \
  "http://$registry/v2/mailpilot-web/manifests/latest" | tr -d '\r' | awk 'tolower($1) == "docker-content-digest:" {print $2}')"
test -n "$digest"
test "$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "http://$registry/v2/mailpilot-web/manifests/$digest")" = 202
update
test "$state" = failed
version self_update.steps | tee steps.json
"$python" - <<'PY'
import json
steps = {step["key"]: step["status"] for step in json.load(open("steps.json"))}
assert steps == {"backup": "done", "images": "failed", "restart": "pending"}, steps
PY
# The backup still came first, and nothing was restarted: the same container answers, on the same image, and one signs in.
test "$(ls backups | grep -cE '^mailpilot-.*\.tar$')" = "$((before_failure + 1))"
test "$(docker compose ps -q backend)" = "$running"
test "$(image_of backend)" = "$new_image"
login='{"email":"ci@mailpilot.example","password":"ci-only-passphrase-2026"}'
test "$(status -d "$login" "$address/auth/login")" = 200
curl --fail -s "$address/health/ready" | grep -q '"storage":{"ok":true}'
echo "::endgroup::"
echo "Updated from ${previous} from the application: same data, migration $(cat migration); a missing image stops at the download."
