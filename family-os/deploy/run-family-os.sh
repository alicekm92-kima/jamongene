#!/bin/zsh
# launchd entry point for the Family OS server (com.jamongene.family-os).
set -euo pipefail

app_root="${FAMILY_OS_ROOT:-/Users/hakyungkim/Applications/jamongene-family-os}"
config_file="${FAMILY_OS_ENV:-$HOME/Library/Application Support/JamongeneFamilyOS/family-os.env}"

if [[ -r "$config_file" ]]; then
  set -a; source "$config_file"; set +a
fi

# FAMILY_OS_HOST, not HOST: zsh presets HOST to the machine name (= listening on the LAN).
: "${FAMILY_OS_HOST:=127.0.0.1}"
: "${FAMILY_OS_PORT:=39200}"
: "${FAMILY_OS_DATA_DIR:=$HOME/Library/Application Support/JamongeneFamilyOS/data}"
export FAMILY_OS_HOST FAMILY_OS_PORT FAMILY_OS_DATA_DIR
# launchd starts with a bare PATH; codex is called by absolute path but needs node and a HOME.
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

exec /opt/homebrew/bin/node "$app_root/current/server/server.mjs"
