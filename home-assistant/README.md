# Home Assistant development baseline

This is the Git development baseline for the existing Home Assistant instance.
It keeps live UI-owned configuration isolated while making the custom BLE ESL
integration and current configuration shape available to Codex and Claude.

## Repository layout

- `custom_components/ble_esl/` — installed BLE ESL integration source, excluding
  generated caches and bundled font binaries.
- `ui-managed/` — read-only snapshots of UI-owned configuration. Never deploy
  these files from Git.
- `managed/packages/closet_weather_esl.yaml` — Git-owned dressing-room (옷방)
  weather sensor and ESL refresh automation.
- `managed/packages/dishwasher_esl.yaml` — Git-owned dishwasher ESL refresh
  automation. It preserves the existing automation ID and entities.
- `docs/` — integration, entity, and display references.
- `deploy/` — manual, rollback-capable deployment helper.

## Safety model

The UI still owns its automations, scripts, scenes, and root configuration.
During the first Git deployment, the helper adds one package include to
`configuration.yaml` and removes only the UI definition with ID
`1795333085265`; that same automation is then loaded from
`github-managed/packages/dishwasher_esl.yaml`. The completion-time automation
and every other UI automation remain untouched. Secrets, `.storage`,
databases, logs, media, backups, private keys, and font binaries are excluded.

Before deployment, the helper performs an HA configuration check. An apply
creates a full HA backup, uploads only manifest-listed `managed/` paths to a
staging directory, validates again, then reloads configuration. If validation
or reload fails, the previous Git-managed snapshot is restored. A full HA
backup remains available in Home Assistant for recovery.

## Local manual operation

From the repository root:

```zsh
zsh home-assistant/deploy/manual-deploy.sh --check
zsh home-assistant/deploy/manual-deploy.sh --apply
```

`--apply` deploys only paths listed in `home-assistant/deploy/manifest.txt`.
It creates a full HA backup, stages the package, checks the resulting
configuration, reloads only after success, and restores the package plus the
two changed live YAML files if either validation or reload fails.

The SSH host defaults to `192.168.0.37`; override without committing values:

```zsh
HA_HOST=192.168.0.37 HA_SSH_KEY=$HOME/.ssh/id_ed25519_home_assistant \
  zsh home-assistant/deploy/manual-deploy.sh --check
```

## GitHub Actions

`.github/workflows/home-assistant-manual.yml` runs on the existing self-hosted
Mac runner whenever `main` changes a managed HA file, deployment helper, or
its workflow. It can also be run manually with `check` or `apply`. Changes to
UI-owned files do not trigger deployment.

## BLE ESL and dishwasher

See [docs/entities.md](docs/entities.md) and [docs/ble-esl.md](docs/ble-esl.md).
The current label is a 296×152 BWRY panel and its managed automation uses
`ble_esl.write_guarded`. Edit the managed package, merge to `main`, and the
runner deploys it; no copy/paste through the HA UI is needed.
