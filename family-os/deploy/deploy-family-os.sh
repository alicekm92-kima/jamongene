#!/bin/zsh
# Install a checked-out Family OS as a new release and restart the server.
# Never touches the data dir, the env file or ~/.config/family-os. Run by the self-hosted runner.
set -euo pipefail

source_dir="${0:A:h:h}"
deploy_root="${FAMILY_OS_DEPLOY_ROOT:-/Users/hakyungkim/Applications/jamongene-family-os}"
label="${FAMILY_OS_LAUNCHD_LABEL:-com.jamongene.family-os}"
uid="$(id -u)"
release_id="${GITHUB_SHA:-$(git -C "${source_dir:h}" rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)}"
release_id="${release_id[1,12]}"
releases_dir="$deploy_root/releases"
release_dir="$releases_dir/$release_id"
stage_dir="$releases_dir/.${release_id}.staging.$$"

[[ -f "$source_dir/server/server.mjs" ]] || { print -u2 "Missing Family OS source: $source_dir"; exit 66; }

mkdir -p "$releases_dir" "$deploy_root/bin"
if [[ -e "$release_dir" ]]; then
  print "Family OS release already present: $release_id"
else
  trap 'rm -rf "$stage_dir"' EXIT
  mkdir "$stage_dir"
  /usr/bin/rsync -a --delete \
    --exclude '.git' --exclude '.env' --exclude 'data' --exclude 'node_modules' --exclude 'tests' \
    "$source_dir/" "$stage_dir/"
  for f in "$stage_dir"/server/**/*.mjs "$stage_dir"/scripts/*.mjs; do
    /opt/homebrew/bin/node --check "$f"
  done
  mv "$stage_dir" "$release_dir"
  # rsync -a copied the checkout folder's old mtime onto the release; stamp it now so pruning sees it as newest.
  touch "$release_dir"
  trap - EXIT
fi

# The launchd entry scripts live outside releases so the plists never need to change.
install -m 755 "$release_dir/deploy/run-family-os.sh" "$deploy_root/bin/run-family-os.sh"
install -m 755 "$release_dir/deploy/run-menu-monthly.sh" "$deploy_root/bin/run-menu-monthly.sh"
install -m 755 "$release_dir/deploy/run-esl-closet.sh" "$deploy_root/bin/run-esl-closet.sh"

next_link="$deploy_root/.current.next.$$"
ln -s "releases/$release_id" "$next_link"
# rename(2) replaces the link itself, so this is an atomic release switch on macOS.
/usr/bin/python3 -c 'import os, sys; os.replace(sys.argv[1], sys.argv[2])' "$next_link" "$deploy_root/current"

# Keep the five newest releases.
# Never the release just switched to: rsync -a once gave every release the same mtime and this removed the new one.
ls -1t "$releases_dir" | grep -v '^\.' | grep -vx "$release_id" | tail -n +5 | while read -r old; do rm -rf "$releases_dir/$old"; done

if ! /bin/launchctl print "gui/$uid/$label" >/dev/null 2>&1; then
  print "Release $release_id installed. $label is not loaded yet (one-time setup in deploy/README.md)."
  exit 0
fi
if ! /bin/launchctl kickstart -k "gui/$uid/$label"; then
  print -u2 "Release $release_id installed, but failed to restart $label. Previous releases are kept in $releases_dir."
  exit 70
fi

# Health check: the new release must answer before the job counts as deployed.
port="${FAMILY_OS_PORT:-39200}"
for i in {1..20}; do
  if /usr/bin/curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    print "Family OS deployed: $release_id"; exit 0
  fi
  sleep 0.5
done
print -u2 "Family OS $release_id did not answer /api/health on port $port."
exit 71
