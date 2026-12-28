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
# Three updates are asked for:
#
#   1. from PREVIOUS_TAG to this commit, run by the script PREVIOUS_TAG installed;
#   2. with an image that no longer exists: it must fail at the download, and leave the
#      application in service as it was;
#   3. once that image is back: this commit's own script, to its end.
#
# Run from the repository root; works in ./selfupdate. REGISTRY_PORT, MAILPILOT_PORT and
# INSTALL_ENV (lines added to the installation's .env) let it run beside another one;
# PYTHON names the interpreter where « python3 » is not one.
set -Eeuo pipefail

previous="$1"
api="$2"
web="$3"
port="${MAILPILOT_PORT:-3000}"
registry="localhost:${REGISTRY_PORT:-5000}"
registry_name="${REGISTRY_NAME:-selfupdate-registry}"
published="${PUBLISHED_IMAGES:-ghcr.io/clemntts}"
address="http://localhost:${port}/api/v1"
account='{"full_name":"CI","email":"ci@mailpilot.example","password":"ci-only-passphrase-2026","organization_name":"CI"}'
login='{"email":"ci@mailpilot.example","password":"ci-only-passphrase-2026"}'
services="backend worker scheduler frontend"

mkdir selfupdate
cd selfupdate
updater() { docker compose --profile self-update exec -T updater "$@"; }
explain() {
  code=$?
  [ "$code" = 0 ] && return
  echo "::endgroup::"
  echo "::group::Why it failed"
  docker compose --profile self-update ps -a || true
  updater cat /state/status /state/log || true
  docker compose logs --tail 40 backend frontend || true
  echo "::endgroup::"
}
trap explain EXIT
# Which check stopped the script: without it, a silent « test » leaves no trace. On the
# error output: this also runs inside the substitutions, whose output is a value read.
trap 'echo "Stopped at line $LINENO: $BASH_COMMAND" >&2' ERR

python="${PYTHON:-python3}"
# The code of an answer; « 000 » when none came. What curl thinks of the way the
# connection ended is not the subject.
status() {
  curl -s --max-time 30 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "$@" || true
}
# One value of the answer of /system/version, e.g. « self_update.state ».
version() {
  curl -s --max-time 30 -b cookies.txt "$address/system/version" | "$python" -c '
import json, sys
value = json.load(sys.stdin)
for key in sys.argv[1].split("."):
    value = value[key]
print(json.dumps(value) if isinstance(value, (list, dict)) else value)' "$1" 2> /dev/null | tr -d '\r' || true
}
# Serve SOURCE as the « latest » NAME, then leave the tag of this machine on LOCAL: the
# updater drives this same Docker, and must not find the new image already there.
publish() {
  docker tag "$1" "$registry/$2:latest"
  docker push -q "$registry/$2:latest"
  docker tag "$3" "$registry/$2:latest"
}
# What an image is made of, whatever name or digest it was fetched under.
layers_of() { docker image inspect "$1" --format '{{json .RootFS.Layers}}'; }
container_of() { docker compose ps -aq "$1" | tr -d '\r'; }
running() { layers_of "$(docker inspect "$(container_of "$1")" --format '{{.Image}}' | tr -d '\r')"; }
trial_of() {
  docker inspect "$(container_of "$1")" --format '{{index .Config.Labels "mailpilot.trial"}}' | tr -d '\r'
}
# The same image with a label: something to download that changes nothing else.
second() { printf 'FROM %s\nLABEL mailpilot.trial=second\n' "$1" | docker build -q -t "$2" - > /dev/null; }
containers() { for service in $services; do container_of "$service"; done | tr '\n' ' '; }
archives() { ls backups | grep -cE '^mailpilot-.*\.tar$' || true; }
# What the installation holds, to FILE; the audit trail apart, in FILE.audit: an update
# writes its own request there, and nothing else may change.
fingerprint() {
  docker compose stop scheduler worker > /dev/null 2>&1
  docker compose exec -T backend python -m app.fingerprint | tr -d '\r' > "$1.raw"
  "$python" - "$1" << 'PY'
import json, sys
found = json.load(open(sys.argv[1] + ".raw"))
audit = {name: found["rows"].pop(name) for name in list(found["rows"]) if "audit" in name}
open(sys.argv[1], "w").write(json.dumps(found, sort_keys=True) + "\n")
open(sys.argv[1] + ".audit", "w").write(str(sum(audit.values())) + "\n")
PY
  cat "$1"
}
migration() {
  docker compose exec -T backend python -m app.first_boot run alembic current 2>&1 | tail -1 | tr -d '\r'
}
available() {
  for attempt in $(seq 1 20); do
    [ "$(version self_update.available)" = True ] && return
    sleep 3
  done
  return 1
}
# Press the button, then wait for the updater itself to say how it ended: it is asked
# directly, because the API restarts on the way. An ending only counts for a request
# taken after the button was pressed.
update() {
  taken_before="$(updater stat -c %Y /state/handled 2> /dev/null | tr -d '\r' || true)"
  csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
  test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/system/update")" = 202
  state=""
  for attempt in $(seq 1 120); do
    read -r taken state waiting <<< "$(updater sh -c '
      echo "$(stat -c %Y /state/handled 2> /dev/null || echo 0)" \
        "$(cat /state/status 2> /dev/null || echo none)" \
        "$([ -e /state/request ] && echo waiting || echo taken)"' 2> /dev/null | tr -d '\r' || true)"
    if [ "${taken:-0}" -gt "${taken_before:-0}" ] && [ "${waiting:-}" = taken ]; then
      case "${state:-}" in done | failed) break ;; esac
    fi
    sleep 3
  done
  echo "update ended: $state"
  updater cat /state/log
  # The application says the same thing once it answers again.
  for attempt in $(seq 1 40); do
    [ "$(version self_update.state)" = "$state" ] && break
    sleep 3
  done
  test "$(version self_update.state)" = "$state"
}
# What the settings card shows for the three steps, in order.
steps_are() {
  version self_update.steps | tee steps.json
  "$python" - "$@" << 'PY'
import json, sys
steps = json.load(open("steps.json"))
assert [step["key"] for step in steps] == ["backup", "images", "restart"], steps
assert [step["status"] for step in steps] == sys.argv[1:], steps
PY
}
log_says() {
  for line in "$@"; do updater grep -qF "$line" /state/log; done
}
in_service() {
  test "$(status -d "$login" "$address/auth/login")" = 200
  curl --fail -s --max-time 30 "$address/health/ready" | grep -q '"storage":{"ok":true}'
}

echo "::group::A registry of the job, serving ${previous} as « latest »"
docker run -d --name "$registry_name" -p "127.0.0.1:${registry#*:}:5000" \
  -e REGISTRY_STORAGE_DELETE_ENABLED=true registry:2 > /dev/null
for attempt in $(seq 1 20); do
  curl -s --max-time 5 -o /dev/null "http://$registry/v2/" && break
  sleep 1
done
for image in mailpilot-api mailpilot-web; do
  docker pull -q "$published/$image:${previous#v}"
  publish "$published/$image:${previous#v}" "$image" "$published/$image:${previous#v}"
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
# An answer lost on the way back is not a refusal: the account is there if it signs in.
[ "$(status -c cookies.txt -d "$account" "$address/setup")" = 201 ] ||
  test "$(status -c cookies.txt -d "$login" "$address/auth/login")" = 200
csrf="$(awk '$6 == "csrf_token" {print $7}' cookies.txt)"
test "$(status -b cookies.txt -H "x-csrf-token: $csrf" -X POST "$address/demo/load")" = 202
for attempt in $(seq 1 60); do
  # One poll that gets no answer is not an ending: the last one read is judged below.
  state="$(curl --fail -s --max-time 30 -b cookies.txt "$address/setup/checklist" || true)"
  case "$state" in *'"state":"done"'*) break ;; *'"state":"failed"'*) echo "$state"; exit 1 ;; esac
  sleep 3
done
echo "$state" | grep -q '"state":"done"'
docker compose --profile self-update up -d updater
available
migration | tee migration-before
fingerprint before.json
grep -q '"cases": 5' before.json
grep -q '"missing": 0' before.json
old_api="$(running backend)"
old_web="$(running frontend)"
echo "::endgroup::"

echo "::group::1. Publish this commit, update from the application"
publish "$api" mailpilot-api "$published/mailpilot-api:${previous#v}"
publish "$web" mailpilot-web "$published/mailpilot-web:${previous#v}"
# On this machine the tag still names the old image: without a download, the update
# would start the old version again and the checks below would say so.
test "$(layers_of "$registry/mailpilot-api:latest")" = "$old_api"
test "$(layers_of "$registry/mailpilot-web:latest")" = "$old_web"
test "$(layers_of "$api")" != "$old_api"
update
test "$state" = done
echo "::endgroup::"

echo "::group::Judge the installation: data, images in service, migrations, steps shown"
# First, before the services that write on their own have had time to.
fingerprint after.json
diff before.json after.json
# The trail kept everything, and the request for this update with it.
test "$(cat after.json.audit)" -gt "$(cat before.json.audit)"
for service in backend worker scheduler; do
  test "$(running "$service")" = "$(layers_of "$api")"
done
test "$(running frontend)" = "$(layers_of "$web")"
log_says "Sauvegarde complète" "Téléchargement des images" "Redémarrage de l'application" \
  "Mise à jour terminée"
docker compose up -d --wait
in_service
# The version the application says it runs is this commit's.
test "$(version current)" \
  = "$(sed -n 's/^version = "\(.*\)"/\1/p' ../backend/pyproject.toml | head -1 | tr -d '\r')"
migration | tee migration-after
grep -q '(head)' migration-after
steps_are done done done
# A full backup was written before anything changed: read where the updater wrote it.
archive="$(ls backups | grep -E '^mailpilot-.*\.tar$' | tail -1)"
test -n "$archive"
updater sh -c '
  cd "$(mktemp -d)" && tar -xf "/backups/$1" && sha256sum -c MANIFEST.sha256 > /dev/null &&
  tar -tzf secrets.tar.gz | grep -q postgres_password &&
  tar -tzf documents.tar.gz | grep -q "/xl.meta$"' sh "$archive"
# The scripts of the installation are now this commit's, every one of them.
for file in ../backend/tools/*; do
  test "$(updater sha256sum "/tools/$(basename "$file")" | cut -d' ' -f1)" \
    = "$(sha256sum "$file" | cut -d' ' -f1)"
done
echo "::endgroup::"

echo "::group::2. The same update with an image that no longer exists"
# The first update was run by the script of ${previous}, already in memory. Started
# again, the updater runs the one this commit left in its place.
restarted="$(updater date +%s | tr -d '\r')"
docker compose --profile self-update restart updater > /dev/null
for attempt in $(seq 1 20); do
  beat="$(updater cat /state/heartbeat 2> /dev/null | tr -d '\r' || true)"
  [ "${beat:-0}" -ge "$restarted" ] && break
  sleep 3
done
test "${beat:-0}" -ge "$restarted"
available
second "$api" selfupdate-api:second
second "$web" selfupdate-web:second
# A new server image is there, on this machine too: restarting anything would show.
docker tag selfupdate-api:second "$registry/mailpilot-api:latest"
docker push -q "$registry/mailpilot-api:latest"
digest="$(curl -sI --max-time 30 -H 'Accept: application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json' \
  "http://$registry/v2/mailpilot-web/manifests/latest" | tr -d '\r' | awk 'tolower($1) == "docker-content-digest:" {print $2}')"
test -n "$digest"
test "$(status -X DELETE "http://$registry/v2/mailpilot-web/manifests/$digest")" = 202
before_failure="$(archives)"
in_place="$(containers)"
update
test "$state" = failed
# For that reason and no other.
updater grep -Eqi 'mailpilot-web.*(not found|manifest unknown)' /state/log
steps_are done failed pending
# The backup still came first, and nothing was restarted: the same containers answer.
test "$(archives)" = "$((before_failure + 1))"
test "$(containers)" = "$in_place"
test "$(trial_of backend)" != second
in_service
echo "::endgroup::"

echo "::group::3. The image is back: this commit's own script, to its end"
publish selfupdate-web:second mailpilot-web "$web"
docker tag "$api" "$registry/mailpilot-api:latest"
update
test "$state" = done
for service in $services; do
  test "$(trial_of "$service")" = second
done
log_says "Sauvegarde complète" "Téléchargement des images" "Redémarrage de l'application" \
  "Mise à jour terminée"
steps_are done done done
test "$(archives)" = "$((before_failure + 2))"
in_service
echo "::endgroup::"
echo "Updated from ${previous} from the application: same data, migration $(cat migration-before) -> $(cat migration-after); a missing image stops at the download; the update goes through once it is back."
