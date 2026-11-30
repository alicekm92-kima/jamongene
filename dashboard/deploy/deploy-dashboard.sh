#!/bin/zsh
# Deploy a checked-out dashboard without ever touching its persistent data or
# environment file. Intended to be run by the GitHub Actions self-hosted runner.
set -euo pipefail

source_dir="${0:A:h:h}"
deploy_root="${DASHBOARD_DEPLOY_ROOT:-/Users/hakyungkim/Applications/jamongene-dashboard}"
config_file="${DASHBOARD_CONFIG:-$HOME/Library/Application Support/JamongeneDashboard/dashboard.env}"
label="${DASHBOARD_LAUNCHD_LABEL:-com.jamongene.dashboard}"
uid="$(id -u)"
release_id="${GITHUB_SHA:-$(git -C "${source_dir:h}" rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)}"
release_id="${release_id[1,12]}"
releases_dir="$deploy_root/releases"
release_dir="$releases_dir/$release_id"
stage_dir="$releases_dir/.${release_id}.staging.$$"

[[ -f "$config_file" ]] || { print -u2 "Missing dashboard config: $config_file"; exit 78; }
[[ -f "$source_dir/server.mjs" ]] || { print -u2 "Missing dashboard source: $source_dir"; exit 66; }

mkdir -p "$releases_dir"
if [[ -e "$release_dir" ]]; then
  print "Dashboard release already present: $release_id"
else
  trap 'rm -rf "$stage_dir"' EXIT
  mkdir "$stage_dir"
  /usr/bin/rsync -a --delete \
    --exclude '.git' --exclude '.env' --exclude 'data' --exclude 'node_modules' \
    "$source_dir/" "$stage_dir/"
  /opt/homebrew/bin/node --check "$stage_dir/server.mjs"
  mv "$stage_dir" "$release_dir"
  trap - EXIT
fi

next_link="$deploy_root/.current.next.$$"
ln -s "releases/$release_id" "$next_link"
# BSD mv follows a destination symlink that points at a directory.  rename(2)
# replaces the link itself, so this remains an atomic release switch on macOS.
/usr/bin/python3 -c 'import os, sys; os.replace(sys.argv[1], sys.argv[2])' \
  "$next_link" "$deploy_root/current"

if ! /bin/launchctl kickstart -k "gui/$uid/$label"; then
  print -u2 "Release $release_id installed, but failed to restart $label. The previous release is retained at $releases_dir."
  exit 70
fi
print "Dashboard deployed: $release_id"
