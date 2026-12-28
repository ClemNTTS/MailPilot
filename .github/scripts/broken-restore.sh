#!/usr/bin/env bash
# The restore of the image, broken on purpose at a named point. Not shipped: CI mounts
# this file into the « restore » container and runs it in place of the image's script.
#
#   BREAK=fail|cut AT=lecture|documents|secrets|base  broken-restore.sh ARCHIVE
#
# « fail » makes the step fail, as a full disk would; « cut » kills the script on the
# spot, with no handler, as a container killed would be.
source /tools/restore.sh

checkpoint() {
  [ "$1" = "${AT:-}" ] || return 0
  if [ "${BREAK:-}" = cut ]; then
    echo "Coupure provoquée pour un essai (étape « $1 »)."
    trap - EXIT
    exit 137
  fi
  echo "Échec provoqué pour un essai (étape « $1 »)."
  return 1
}

restore "$@"
