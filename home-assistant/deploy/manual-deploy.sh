#!/bin/zsh
set -euo pipefail

project_root=${0:A:h:h}
managed_dir="$project_root/managed"
manifest="$project_root/deploy/manifest.txt"
ha_host=${HA_HOST:-192.168.0.37}
ha_user=${HA_USER:-root}
ha_key=${HA_SSH_KEY:-$HOME/.ssh/id_ed25519_home_assistant}
target="$ha_user@$ha_host"

if (( $# != 1 )) || [[ "$1" != --check && "$1" != --apply ]]; then
  print -u2 "Usage: $0 --check | --apply"
  exit 64
fi
mode=${1#--}

[[ -r "$ha_key" ]] || { print -u2 "Home Assistant SSH key is unavailable: $ha_key"; exit 1; }
ssh_base=(ssh -i "$ha_key" -o BatchMode=yes -o ConnectTimeout=10 "$target")

print "Checking Home Assistant configuration on $ha_host…"
"${ssh_base[@]}" 'ha core check'

typeset -a paths
paths=()
while IFS= read -r entry || [[ -n "$entry" ]]; do
  entry="${entry//[[:space:]]/}"
  [[ -z "$entry" || "${entry[1]}" == "#" ]] && continue
  [[ "$entry" == /* || "$entry" == *'..'* ]] && { print -u2 "Unsafe manifest path: $entry"; exit 1; }
  [[ -e "$managed_dir/$entry" ]] || { print -u2 "Missing managed path: $entry"; exit 1; }
  paths+=("$entry")
done < "$manifest"

if (( ${#paths} == 0 )); then
  print "No managed paths are enabled. Nothing was changed."
  exit 0
fi

if [[ "$mode" == check ]]; then
  print "Validation passed. ${#paths} reviewed managed path(s) would be deployed manually."
  exit 0
fi

stamp=$(date +%Y%m%d-%H%M%S)
remote_base=/homeassistant
remote_live=$remote_base/github-managed
remote_stage=$remote_base/.github-managed-staging-$stamp
remote_rollback=$remote_base/.github-managed-rollback-$stamp.tar
remote_config=$remote_base/configuration.yaml
remote_automations=$remote_base/automations.yaml
remote_config_rollback=$remote_base/.github-managed-configuration-$stamp.yaml
remote_automations_rollback=$remote_base/.github-managed-automations-$stamp.yaml

print "Creating a full Home Assistant backup before deployment…"
"${ssh_base[@]}" "ha backups new --name pre-github-managed-$stamp >/dev/null"

print "Uploading managed configuration to a staging directory…"
"${ssh_base[@]}" "rm -rf '$remote_stage'; mkdir -p '$remote_stage' '$remote_live'"
tar -C "$managed_dir" -cf - "${paths[@]}" | "${ssh_base[@]}" "tar -C '$remote_stage' -xf -"

print "Promoting staged files, moving the ESL automation to Git management, and validating…"
if ! "${ssh_base[@]}" "REMOTE_LIVE='$remote_live' REMOTE_STAGE='$remote_stage' REMOTE_ROLLBACK='$remote_rollback' REMOTE_CONFIG='$remote_config' REMOTE_AUTOMATIONS='$remote_automations' REMOTE_CONFIG_ROLLBACK='$remote_config_rollback' REMOTE_AUTOMATIONS_ROLLBACK='$remote_automations_rollback' sh -s" <<'REMOTE'; then
set -eu
tar -C "$REMOTE_LIVE" -cf "$REMOTE_ROLLBACK" . 2>/dev/null || true
cp "$REMOTE_CONFIG" "$REMOTE_CONFIG_ROLLBACK"
cp "$REMOTE_AUTOMATIONS" "$REMOTE_AUTOMATIONS_ROLLBACK"
# Mirror the manifest: a package removed from Git is removed from HA too.
# The previous contents are in $REMOTE_ROLLBACK if validation fails.
rm -rf "$REMOTE_LIVE" && mkdir -p "$REMOTE_LIVE"
cp -a "$REMOTE_STAGE"/. "$REMOTE_LIVE"/

# This one-time root include leaves all UI-managed files in place. Git owns
# only the package directory below; it never deploys configuration.yaml.
if ! grep -Fq '!include_dir_named github-managed/packages' "$REMOTE_CONFIG"; then
  if grep -q '^homeassistant:' "$REMOTE_CONFIG"; then
    echo 'configuration.yaml already has a homeassistant section without the Git package include.' >&2
    exit 1
  fi
  cat >> "$REMOTE_CONFIG" <<'YAML'

# Git-managed Home Assistant packages. UI-managed files remain separate.
homeassistant:
  packages: !include_dir_named github-managed/packages
YAML
fi

# The Git package preserves this existing automation ID. Remove only its old
# UI-owned definition, leaving every other UI automation untouched.
if grep -q "^- id: '1795333085265'" "$REMOTE_AUTOMATIONS"; then
  sed -i "/^- id: '1795333085265'/,\$d" "$REMOTE_AUTOMATIONS"
fi

ha core check
REMOTE

  print -u2 "Validation failed; restoring the previous Git-managed files."
  "${ssh_base[@]}" "rm -rf '$remote_live'; mkdir -p '$remote_live'; test -f '$remote_rollback' && tar -C '$remote_live' -xf '$remote_rollback' || true; test -f '$remote_config_rollback' && cp '$remote_config_rollback' '$remote_config' || true; test -f '$remote_automations_rollback' && cp '$remote_automations_rollback' '$remote_automations' || true; ha core reload || true; rm -rf '$remote_stage'"
  exit 1
fi

print "Reloading Home Assistant configuration…"
if ! "${ssh_base[@]}" 'ha core reload'; then
  print -u2 "Reload failed; restoring the previous Git-managed files."
  "${ssh_base[@]}" "rm -rf '$remote_live'; mkdir -p '$remote_live'; test -f '$remote_rollback' && tar -C '$remote_live' -xf '$remote_rollback' || true; test -f '$remote_config_rollback' && cp '$remote_config_rollback' '$remote_config' || true; test -f '$remote_automations_rollback' && cp '$remote_automations_rollback' '$remote_automations' || true; ha core reload || true; rm -rf '$remote_stage'"
  exit 1
fi

"${ssh_base[@]}" "rm -rf '$remote_stage' '$remote_rollback' '$remote_config_rollback' '$remote_automations_rollback'"
print "Home Assistant deployment completed successfully."
