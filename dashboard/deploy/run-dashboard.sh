#!/bin/zsh
set -euo pipefail

dashboard_root="${DASHBOARD_ROOT:-/Users/hakyungkim/Applications/jamongene-dashboard}"
config_file="${DASHBOARD_CONFIG:-$HOME/Library/Application Support/JamongeneDashboard/dashboard.env}"

if [[ ! -r "$config_file" ]]; then
  print -u2 "Dashboard configuration is missing: $config_file"
  exit 78
fi

set -a
source "$config_file"
set +a

: "${HOST:=127.0.0.1}"
: "${PORT:=39100}"
: "${DASHBOARD_DATA_DIR:=$HOME/Library/Application Support/JamongeneDashboard/data}"
export HOST PORT DASHBOARD_DATA_DIR

exec /opt/homebrew/bin/node "$dashboard_root/current/server.mjs"
