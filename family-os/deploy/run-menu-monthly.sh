#!/bin/zsh
# launchd entry point for the daily daycare-menu check (com.jamongene.family-os-menu).
set -euo pipefail

app_root="${FAMILY_OS_ROOT:-/Users/hakyungkim/Applications/jamongene-family-os}"
config_file="${FAMILY_OS_ENV:-$HOME/Library/Application Support/JamongeneFamilyOS/family-os.env}"

if [[ -r "$config_file" ]]; then
  set -a; source "$config_file"; set +a
fi

: "${FAMILY_OS_DATA_DIR:=$HOME/Library/Application Support/JamongeneFamilyOS/data}"
export FAMILY_OS_DATA_DIR
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

print "$(date '+%Y-%m-%d %H:%M:%S') menu check"
exec /opt/homebrew/bin/node "$app_root/current/scripts/menu-monthly.mjs" "$@"
