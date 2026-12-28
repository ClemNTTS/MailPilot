#!/usr/bin/env bash
# A full backup every day, checked, and the old ones taken away. Run by the
# « backup-schedule » service of docker-compose.yml, which holds no access to Docker: it
# reads the same volumes as the « backup » service and runs the same script.
#
#   BACKUP_AT    time of day, HH:MM in the time zone of TZ (default 03:00) ; « off » stops it
#   BACKUP_KEEP  how many scheduled archives are kept (default 7)
#
# One round now, without waiting for the hour:
#   docker compose run --rm backup-schedule --once
#
# Scheduled archives are named auto-mailpilot-….tar. Those written by hand or before an
# update (mailpilot-….tar) are never counted nor removed here.
set -uo pipefail
state=/state
RETRY_AFTER=3600   # a round that failed is tried again an hour later, not the next day
ROUND_LIMIT=14400  # a round that hangs is stopped: the loop must keep answering

# HH:MM, « off », or nothing when the value cannot be read as a time of day.
hour_of() {
  if [ "$1" = off ]; then echo off; return; fi
  [[ "$1" =~ ^([0-9]{1,2}):([0-9]{2})$ ]] || return 0
  local hours=$((10#${BASH_REMATCH[1]})) minutes=$((10#${BASH_REMATCH[2]}))
  if [ "$hours" -lt 24 ] && [ "$minutes" -lt 60 ]; then printf '%02d:%02d\n' "$hours" "$minutes"; fi
}

# A count of archives to keep, or nothing when the value is not one.
count_of() {
  if [[ "$1" =~ ^[1-9][0-9]{0,3}$ ]]; then echo "$1"; fi
}

# due AT NOW LAST_DAY TODAY: a backup is owed once the hour has come, once a day.
due() {
  [ "$1" != off ] && [ "$3" != "$4" ] && [ ! "$2" \< "$1" ]
}

# An archive is worth keeping only if every part is the one its manifest names. Read as
# a stream: nothing is unpacked, so a disk short of room cannot make a good archive look bad.
valid() {
  local sum part manifest
  manifest="$(tar -xOf "$1" MANIFEST.sha256)" || return 1
  [ -n "$manifest" ] || return 1
  while read -r sum part; do
    [ "$(tar -xOf "$1" "$part" | sha256sum | cut -d' ' -f1)" = "$sum" ] || return 1
  done <<< "$manifest"
}

# The scheduled archives, oldest first.
archives() {
  find /backups -maxdepth 1 -name 'auto-mailpilot-*.tar' | sort
}

# Written under another name, then renamed: what the application reads is never half written.
record() {
  cat > "$state/$1.tmp" && mv "$state/$1.tmp" "$state/$1"
}

restoring() {
  [ -e /documents/.mailpilot-restore ] || [ -e /run/mailpilot/.mailpilot-restore ]
}

# One backup, checked, then the rotation. 0: done ; 1: failed, and said in « failure » ;
# 2: put off, a restore is under way.
round() {
  local started log name file
  if restoring; then
    echo "Restauration en cours : la sauvegarde est reportée."
    return 2
  fi
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  log="$(mktemp)"
  # Left by a round that was cut short. One round at a time (see below): none is being written.
  find /backups -maxdepth 1 -name 'auto-mailpilot-*.tar.partial' -exec rm -f {} +
  if MAILPILOT_BACKUP_NAME=auto-mailpilot timeout "$ROUND_LIMIT" bash /tools/backup.sh > "$log" 2>&1; then
    # The name the backup itself gave, not « the newest »: a clock set back, or an archive
    # dated in the future, must not be taken for the one just written.
    name="$(grep -o 'auto-mailpilot-[0-9]*-[0-9]*\.tar' "$log" | tail -n 1)"
    file="/backups/$name"
    if [ -n "$name" ] && [ -f "$file" ] && valid "$file" >> "$log" 2>&1; then
      printf 'at=%s\nfile=%s\nsize=%s\n' "$started" "$name" "$(stat -c %s "$file")" | record last
      rm -f "$state/failure"
      # Only now that a new archive is known good do the oldest ones go, and never the
      # one just written.
      archives | grep -vxF "$file" | head -n "-$((keep - 1))" | while read -r old; do rm -f "$old"; done
      cat "$log"; rm -f "$log"
      return 0
    fi
    # Written but not the one its manifest names: it does not keep the name of a backup.
    if [ -n "$name" ] && [ -f "$file" ]; then rm -f "$file"; fi
    echo "Archive illisible ou incomplète : elle n'a pas été gardée." >> "$log"
  fi
  { printf 'at=%s\n' "$started"; tail -n 20 "$log"; } | record failure
  cat "$log"; rm -f "$log"
  return 1
}

if [ "${BASH_SOURCE[0]}" != "$0" ]; then return 0; fi

# Asked by the health check: the loop wrote its heartbeat less than two minutes ago, or
# it is in a round, which cannot last longer than its limit.
if [ "${1:-}" = "--healthy" ]; then
  now="$(date +%s)"
  beat="$(cat "$state/heartbeat" 2> /dev/null)"
  busy="$(cat "$state/running" 2> /dev/null)"
  if [[ "$beat" =~ ^[0-9]+$ ]] && [ $((now - beat)) -lt 120 ]; then exit 0; fi
  [[ "$busy" =~ ^[0-9]+$ ]] && [ $((now - busy)) -lt $((ROUND_LIMIT + 300)) ]
  exit
fi

mkdir -p "$state"
at="$(hour_of "${BACKUP_AT:-03:00}")"
keep="$(count_of "${BACKUP_KEEP:-7}")"
problem=""
# A setting that cannot be read does not stop the backups, nor empty the folder: the
# default is used, and the application is told.
if [ -z "$at" ]; then problem="BACKUP_AT=${BACKUP_AT:-} n'est pas une heure (HH:MM) : 03:00 est appliqué."; at=03:00; fi
if [ -z "$keep" ]; then problem="$problem BACKUP_KEEP=${BACKUP_KEEP:-} n'est pas un nombre d'archives : 7 est appliqué."; keep=7; fi
[ -z "$problem" ] || echo "$problem"

# One round at a time, whoever asks for it.
exec 9> "$state/lock"

if [ "${1:-}" = "--once" ]; then
  flock 9
  round
  exit
fi

# The script this loop runs: once the image changed it, the loop ends and the container
# starts again on the new one.
mine="$(sha256sum "$0" | cut -d' ' -f1)"
# A new installation, or one just restored, does not back itself up at once: its first
# scheduled backup is at the next hour set, when it holds something.
if [ ! -e "$state/day" ] && [ "$at" != off ] && [ ! "$(date +%H:%M)" \< "$at" ]; then
  date +%F > "$state/day"
fi

while true; do
  date +%s > "$state/heartbeat"
  printf 'at=%s\nkeep=%s\nproblem=%s\n' "$at" "$keep" "$problem" | record schedule
  if [ "$(sha256sum "$0" | cut -d' ' -f1)" != "$mine" ]; then exit 0; fi
  tried="$(cat "$state/tried" 2> /dev/null)"
  [[ "$tried" =~ ^[0-9]+$ ]] || tried=0
  if due "$at" "$(date +%H:%M)" "$(cat "$state/day" 2> /dev/null)" "$(date +%F)" &&
    [ $(($(date +%s) - tried)) -ge "$RETRY_AFTER" ]; then
    today="$(date +%F)"
    date +%s > "$state/tried"
    flock 9
    date +%s > "$state/running"
    # The day is noted once the backup is made: a round that fails, or is cut short, is
    # owed again.
    if round; then echo "$today" > "$state/day"; rm -f "$state/tried"; fi
    rm -f "$state/running"
    flock -u 9
  fi
  sleep 30
done
