#!/usr/bin/env bash
# The whole installation in one archive of ./backups: database, documents, secrets and
# the .env file. Run by the « backup » service of docker-compose.yml:
#   docker compose --profile tools run --rm backup
set -euo pipefail
umask 077
stamp="$(date +%Y%m%d-%H%M%S)"
# The scheduled backups give another name, to tell theirs from those made by hand.
file="/backups/${MAILPILOT_BACKUP_NAME:-mailpilot}-$stamp.tar"
work="$(mktemp -d)"
# Taken away whatever happens: the scheduled backups run in a container that stays, and
# a copy of the database and of the secrets left at each round would fill its disk.
trap 'cd / && rm -rf "$work"' EXIT
cd "$work"

echo "1/3 Base de données"
PGPASSWORD="$(cat /run/mailpilot/postgres_password)" \
  pg_dump -h postgres -U mailpilot -Fc -f database.dump mailpilot

echo "2/3 Documents"
# Un fichier écrit pendant la copie fait sortir tar avec le code 1 : la base a été
# prise avant, elle ne le référence pas.
tar -C /documents --numeric-owner --exclude=./.mailpilot-restore -czf documents.tar.gz . || [ "$?" -eq 1 ]

echo "3/3 Secrets et réglages"
tar -C /run/mailpilot --numeric-owner --exclude=./.mailpilot-restore -czf secrets.tar.gz .
parts="database.dump documents.tar.gz secrets.tar.gz VERSION"
if [ -f /project/.env ]; then cp /project/.env env; parts="$parts env"; fi
echo "format=1 created=$stamp" > VERSION
sha256sum $parts > MANIFEST.sha256

# Écrite sous un autre nom puis renommée : une archive incomplète ne porte jamais
# le nom d'une sauvegarde.
tar -cf "$file.partial" $parts MANIFEST.sha256
mv "$file.partial" "$file"
echo "Sauvegarde complète écrite : ./backups/$(basename "$file") ($(du -h "$file" | cut -f1))"
echo "Elle contient les secrets de l'installation : gardez-la comme le serveur."
