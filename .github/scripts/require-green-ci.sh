#!/usr/bin/env bash
# Refuses to go on unless the CI workflow passed on a commit.
#
#   require-green-ci.sh OWNER/REPO COMMIT [MINUTES_TO_WAIT]
#
# A release is published from a tag, and a tag can be put on any commit. This looks at every
# CI run started by a push of that commit (its branch, and the tag itself): one failure
# refuses at once, runs still going are waited for, and no run at all is a refusal too.
set -euo pipefail

repository="$1"
commit="$2"
minutes="${3:-45}"

for ((attempt = 0; attempt <= minutes * 2; attempt++)); do
  read -r failed running passed < <(
    gh api "repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${commit}&event=push" --jq '
      .workflow_runs
      | [
          (map(select(.status == "completed" and .conclusion != "success")) | length),
          (map(select(.status != "completed")) | length),
          (map(select(.conclusion == "success")) | length)
        ]
      | @tsv'
  )
  if [ "$failed" -gt 0 ]; then
    echo "CI failed on ${commit}: nothing is published. Fix main, then tag the fixed commit." >&2
    exit 1
  fi
  if [ "$running" -eq 0 ] && [ "$passed" -gt 0 ]; then
    echo "CI passed on ${commit} (${passed} run(s))."
    exit 0
  fi
  if [ "$minutes" -eq 0 ]; then break; fi
  echo "CI on ${commit}: ${passed} passed, ${running} still running. Waiting."
  sleep 30
done
echo "CI has not passed on ${commit} after ${minutes} minutes: nothing is published." >&2
exit 1
