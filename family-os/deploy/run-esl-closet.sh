#!/bin/zsh
# launchd entry point for the closet ESL refresh (com.jamongene.family-os-closet).
set -euo pipefail

app_root="${FAMILY_OS_ROOT:-/Users/hakyungkim/Applications/jamongene-family-os}"
config_file="${FAMILY_OS_ENV:-$HOME/Library/Application Support/JamongeneFamilyOS/family-os.env}"

if [[ -r "$config_file" ]]; then
  set -a; source "$config_file"; set +a
fi

: "${FAMILY_OS_DATA_DIR:=$HOME/Library/Application Support/JamongeneFamilyOS/data}"
export FAMILY_OS_DATA_DIR
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

print "$(date '+%Y-%m-%d %H:%M:%S') closet ESL"
exec /opt/homebrew/bin/node "$app_root/current/scripts/esl-closet.mjs" "$@"
