# Home Assistant development rules

This directory supports Codex and Claude development for the existing Home
Assistant instance. Safety and continuity take priority over refactoring.

## Ownership boundary

- `ui-managed/` is a read-only snapshot of UI-managed automations, scripts,
  scenes, and root configuration. Never deploy or overwrite it from Git.
- `managed/` is the only future Git-managed configuration area. It starts
  empty; moving an item there requires an explicit review and matching HA
  include configuration.
- The existing dishwasher automation and BLE ESL screen are production
  configuration. Do not change them as part of repository setup.

## Secrets and runtime data

Never commit `secrets.yaml`, `.storage/`, databases, logs, media, runtime
fonts, Home Assistant backups, or SSH private keys. Use local environment
configuration for host/key paths.

## Deployment

Deployment is deliberately **manual** at initial setup. The GitHub Actions
workflow only runs through `workflow_dispatch`. It uses the self-hosted Mac
runner and `deploy/manual-deploy.sh`.

The deployment helper validates the running HA configuration first, creates a
full HA backup before an apply, stages files, re-validates, reloads only after
success, and restores the previous managed snapshot if validation/reload fails.
Do not turn on push-triggered deployment without explicit approval.
