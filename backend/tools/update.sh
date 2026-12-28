#!/bin/sh
# The update an administrator asks for from the application. Run by the « updater »
# service of docker-compose.yml, the only container that holds the access to Docker. The
# application can only leave a request in the « updates » volume; the sequence is fixed:
# full backup, download of the images, restart.
chown 10001 /state
# Tout ce que fait ce conteneur vise l'installation dont il fait partie, y compris
# quand elle a été lancée sous un autre nom (docker compose -p) : sans cela, les
# commandes viseraient le nom écrit en tête de ce fichier.
project="$(docker inspect "$(hostname)" --format '{{ index .Config.Labels "com.docker.compose.project" }}')"
if [ -z "$project" ]; then echo "Installation introuvable : mise à jour depuis l'application indisponible."; exit 1; fi
export COMPOSE_PROJECT_NAME="$project"
# La même archive que « docker compose --profile tools run --rm backup ». Elle est
# prise d'ici parce que ce conteneur ne peut pas monter lui-même les dossiers de
# l'hôte : les volumes sont lus par un conteneur de passage.
backup() {
  stamp="$(date +%Y%m%d-%H%M%S)"
  work="$(mktemp -d)"
  umask 077
  read_volume() {
    docker volume inspect "${project}_$1" > /dev/null || return 2
    docker run --rm -v "${project}_$1:/volume:ro" pgvector/pgvector:pg16 \
      tar -C /volume --numeric-owner --exclude=./.mailpilot-restore -czf - .
  }
  parts="database.dump documents.tar.gz secrets.tar.gz VERSION"
  docker compose exec -T postgres pg_dump -U mailpilot -Fc mailpilot > "$work/database.dump" &&
    { read_volume minio-data > "$work/documents.tar.gz" || [ "$?" -eq 1 ]; } &&
    read_volume secrets > "$work/secrets.tar.gz" &&
    echo "format=1 created=$stamp" > "$work/VERSION" &&
    { if [ -f /project/.env ]; then cp /project/.env "$work/env" && parts="$parts env"; fi; } &&
    ( cd "$work" && sha256sum $parts > MANIFEST.sha256 &&
      tar -cf "/backups/mailpilot-$stamp.tar.partial" $parts MANIFEST.sha256 ) &&
    mv "/backups/mailpilot-$stamp.tar.partial" "/backups/mailpilot-$stamp.tar" &&
    echo "Archive : ./backups/mailpilot-$stamp.tar"
  status=$?
  rm -r "$work"
  return $status
}
while true; do
  date +%s > /state/heartbeat
  if [ -f /state/request ]; then
    # Said before the request is taken: nobody may read « taken » beside the ending of
    # the update before this one.
    echo running > /state/status
    mv /state/request /state/handled
    if {
      echo "Sauvegarde complète" &&
      backup &&
      echo "Téléchargement des images" &&
      docker compose pull -q backend frontend &&
      # Les scripts de sauvegarde et de restauration deviennent ceux de la nouvelle image.
      docker compose run --rm --no-deps init > /dev/null &&
      echo "Redémarrage de l'application" &&
      docker compose up -d --no-deps --wait backend worker scheduler frontend &&
      echo "Mise à jour terminée"
    } > /state/log 2>&1; then echo done > /state/status; else echo failed > /state/status; fi
  fi
  sleep 5
done
