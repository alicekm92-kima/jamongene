# Home Assistant development baseline

This is the Git development baseline for the existing Home Assistant instance.
It keeps live UI-owned configuration isolated while making the custom BLE ESL
integration and current configuration shape available to Codex and Claude.

## Repository layout

- `custom_components/ble_esl/` — installed BLE ESL integration source, excluding
  generated caches and bundled font binaries.
- `ui-managed/` — read-only snapshots of UI-owned configuration. Never deploy
  these files from Git.
- `managed/` — future Git-owned configuration, intentionally empty initially.
- `docs/` — integration, entity, and display references.
- `deploy/` — manual, rollback-capable deployment helper.

## Safety model

The active Home Assistant configuration continues to own the dishwasher
automations and its BLE ESL label. No current live file is replaced by this
baseline. Secrets, `.storage`, databases, logs, media, backups, private keys,
and font binaries are excluded by `.gitignore`.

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

`--apply` is a no-op until reviewed paths are added to
`home-assistant/deploy/manifest.txt`. Before adding a path, first configure a
matching, reviewed include in Home Assistant so Git-managed and UI-managed
configuration do not overlap.

The SSH host defaults to `192.168.0.37`; override without committing values:

```zsh
HA_HOST=192.168.0.37 HA_SSH_KEY=$HOME/.ssh/id_ed25519_home_assistant \
  zsh home-assistant/deploy/manual-deploy.sh --check
```

## GitHub Actions

`.github/workflows/home-assistant-manual.yml` exposes a **manual-only** action.
Use GitHub Actions → **Home Assistant manual deployment** → **Run workflow**,
then choose `check` or `apply`. It runs on the existing self-hosted Mac runner;
no deployment occurs on a push to `main`.

## BLE ESL and dishwasher

See [docs/entities.md](docs/entities.md) and [docs/ble-esl.md](docs/ble-esl.md).
The current label is a 296×152 BWRY panel and its automation uses
`ble_esl.write_guarded`. Treat the captured YAML as reference until a specific
production change is approved.
