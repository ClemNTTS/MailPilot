#!/usr/bin/env bash
# Restore an archive written by backup.sh, on this server or a new one, application
# stopped. Run by the « restore » service of docker-compose.yml:
#   docker compose stop
#   docker compose --profile tools run --rm restore mailpilot-AAAAMMJJ-HHMMSS.tar
#   docker compose up -d
set -euo pipefail

# A named point between two steps of the replacement. It does nothing here: the tests of
# a broken restore (.github/scripts/broken-restore.sh, outside the image) read this file
# as a library and define it again to fail or to die at a given point.
checkpoint() { :; }

restore() {
  name="${1:-}"
  if [ -z "$name" ]; then
    echo "Indiquez l'archive à restaurer, par exemple :"
    echo "  docker compose --profile tools run --rm restore mailpilot-AAAAMMJJ-HHMMSS.tar"
    echo "Archives présentes dans ./backups :"
    ls -1 /backups | grep -E '\.(tar|dump)$' || echo "  (aucune)"
    exit 2
  fi
  file="/backups/$(basename "$name")"
  if [ ! -f "$file" ]; then echo "Archive introuvable : ./backups/$(basename "$name")"; exit 2; fi

  # Restaurer sous une application qui écrit donnerait un mélange des deux états.
  for target in backend:8000 minio:9000; do
    if timeout 3 bash -c "exec 3<>/dev/tcp/${target%:*}/${target#*:}" 2>/dev/null; then
      echo "MailPilot tourne encore (${target%:*}). Arrêtez-le d'abord :"
      echo "  docker compose stop"
      exit 1
    fi
  done

  work="$(mktemp -d)"
  full=true
  case "$file" in
    *.dump) full=false; cp "$file" "$work/database.dump" ;;
    *)
      if ! tar -xf "$file" -C "$work" || [ ! -f "$work/MANIFEST.sha256" ]; then
        echo "Ce fichier n'est pas une sauvegarde MailPilot : rien n'a été modifié."
        exit 1
      fi ;;
  esac
  if $full; then
    echo "Contrôle de l'archive"
    if ! (cd "$work" && sha256sum -c --quiet MANIFEST.sha256); then
      echo "Archive abîmée ou incomplète : rien n'a été modifié."
      exit 1
    fi
  fi

  aside=.mailpilot-restore
  # Ce témoin existe du début du remplacement jusqu'à sa réussite : tant qu'il est là,
  # l'installation est défaite et remise dans l'état d'avant, y compris au lancement
  # suivant si celui-ci a été coupé.
  pending="/run/mailpilot/$aside/pending"
  export PGPASSWORD="$(cat /run/mailpilot/postgres_password)"
  sql() { psql -h postgres -U mailpilot -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
  exists() { [ "$(sql -Atc "SELECT 1 FROM pg_database WHERE datname = '$1'")" = 1 ]; }
  same_owner() { chown --reference="$1" "$2" && chmod --reference="$1" "$2"; }

  # Le contenu d'un volume part dans « old », celui de l'archive prend sa place.
  put_in_place() {
    mkdir "$1/$aside/old"
    same_owner "$1" "$1/$aside/old"
    find "$1" -mindepth 1 -maxdepth 1 ! -name "$aside" -exec mv -t "$1/$aside/old" {} +
    touch "$1/$aside/emptied"
    find "$1/$aside/new" -mindepth 1 -maxdepth 1 -exec mv -t "$1" {} +
    same_owner "$1/$aside/new" "$1"
  }
  # L'inverse, à n'importe quel point d'arrêt de put_in_place, et rejouable.
  put_back() {
    [ -d "$1/$aside/old" ] || return 0
    if [ -e "$1/$aside/emptied" ]; then
      find "$1" -mindepth 1 -maxdepth 1 ! -name "$aside" -exec rm -rf {} + || return 1
      rm "$1/$aside/emptied" || return 1
    fi
    find "$1/$aside/old" -mindepth 1 -maxdepth 1 -exec mv -t "$1" {} + || return 1
    same_owner "$1/$aside/old" "$1" || return 1
    rmdir "$1/$aside/old"
  }
  undo() {
    # Le mot de passe en vigueur est celui qui ouvre la base, parmi ceux connus.
    for candidate in "$PGPASSWORD" \
      "$(cat /run/mailpilot/postgres_password 2> /dev/null)" \
      "$(cat "/run/mailpilot/$aside/old/postgres_password" 2> /dev/null)"; do
      if PGPASSWORD="$candidate" sql -c "SELECT 1" > /dev/null 2>&1; then
        export PGPASSWORD="$candidate"
        break
      fi
    done
    if exists mailpilot_previous; then
      if exists mailpilot; then
        sql -c "DROP DATABASE IF EXISTS mailpilot_restore" \
            -c "ALTER DATABASE mailpilot RENAME TO mailpilot_restore" || return 1
      fi
      sql -c "ALTER DATABASE mailpilot_previous RENAME TO mailpilot" || return 1
    fi
    put_back /documents || return 1
    put_back /run/mailpilot || return 1
    original="$(cat /run/mailpilot/postgres_password)" || return 1
    echo "ALTER ROLE mailpilot PASSWORD :'password'" | sql -v password="$original" || return 1
    export PGPASSWORD="$original"
    rm "$pending"
  }
  clear_aside() { rm -rf "/documents/$aside" "/run/mailpilot/$aside"; }
  finish() {
    status=$?
    trap - EXIT
    set +e
    if [ -e "$pending" ]; then
      if undo; then
        echo "La restauration a échoué : l'installation est restée telle qu'elle était."
      else
        echo "La restauration a échoué, et la remise en l'état d'avant aussi."
        echo "Ne relancez pas MailPilot : relancez cette commande, elle reprendra la remise en état."
        rm -rf "$work"
        exit 1
      fi
    fi
    sql -c "DROP DATABASE IF EXISTS mailpilot_restore" > /dev/null 2>&1
    clear_aside
    rm -rf "$work"
    exit "$status"
  }
  trap finish EXIT
  trap 'exit 143' TERM INT

  if [ -e "$pending" ]; then
    echo "Une restauration précédente a été coupée en route : remise en l'état d'avant."
    if ! undo; then
      echo "Remise en état impossible. Rien d'autre n'a été modifié ; les fichiers d'avant"
      echo "sont dans le dossier $aside/old de chaque volume."
      trap - EXIT
      exit 1
    fi
  fi
  # Restes d'une restauration réussie dont le ménage a été coupé.
  if exists mailpilot_previous && exists mailpilot; then sql -c "DROP DATABASE mailpilot_previous"; fi
  clear_aside

  # Tout est d'abord relu à côté de l'existant : la base sous un autre nom, les
  # documents et les secrets dans un dossier d'attente de leur propre volume.
  echo "1/4 Base de données"
  sql -c "DROP DATABASE IF EXISTS mailpilot_restore" -c "CREATE DATABASE mailpilot_restore OWNER mailpilot"
  pg_restore -h postgres -U mailpilot -d mailpilot_restore --no-owner --exit-on-error "$work/database.dump"

  restored="$PGPASSWORD"
  if $full; then
    echo "2/4 Documents"
    mkdir -p "/documents/$aside/new"
    tar -C "/documents/$aside/new" --numeric-owner --exclude="./$aside" -xzf "$work/documents.tar.gz"

    echo "3/4 Secrets"
    mkdir -p "/run/mailpilot/$aside/new"
    tar -C "/run/mailpilot/$aside/new" --numeric-owner --exclude="./$aside" -xzf "$work/secrets.tar.gz"
    restored="$(cat "/run/mailpilot/$aside/new/postgres_password")"
  else
    echo "2/4 Documents : inchangés (sauvegarde de la base seule)"
    echo "3/4 Secrets : inchangés"
  fi
  checkpoint lecture

  echo "4/4 Mise en service"
  mkdir -p "/run/mailpilot/$aside"
  touch "$pending"
  if $full; then
    put_in_place /documents
    checkpoint documents
    put_in_place /run/mailpilot
    # Sur un serveur neuf, PostgreSQL a été créé avec un autre mot de passe : il
    # prend celui de l'archive.
    echo "ALTER ROLE mailpilot PASSWORD :'password'" | sql -v password="$restored"
    export PGPASSWORD="$restored"
    checkpoint secrets
  fi
  sql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'mailpilot' AND pid <> pg_backend_pid()" > /dev/null
  sql -c "ALTER DATABASE mailpilot RENAME TO mailpilot_previous" \
      -c "ALTER DATABASE mailpilot_restore RENAME TO mailpilot"
  checkpoint base
  # À partir d'ici la restauration est acquise ; le reste est du ménage.
  rm "$pending"
  sql -c "DROP DATABASE mailpilot_previous"
  echo "Restauration terminée. Relancez MailPilot : docker compose up -d"
  if [ -f "$work/env" ]; then
    echo "L'archive contient aussi le fichier .env d'origine (entrée « env ») :"
    echo "  tar -xf backups/$(basename "$file") env   puis comparez-le à votre .env."
  fi
}

# Run as a command; read as a library by the tests, which call restore themselves.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then restore "$@"; fi
