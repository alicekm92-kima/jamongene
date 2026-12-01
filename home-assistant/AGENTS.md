# Home Assistant development rules

This directory supports Codex and Claude development for the existing Home
Assistant instance. Safety and continuity take priority over refactoring.

## Ownership boundary

- `ui-managed/` is a read-only snapshot of UI-managed automations, scripts,
  scenes, and root configuration. Never deploy or overwrite it from Git.
- `managed/` is the only Git-managed configuration area. The dishwasher ESL
  refresh automation is managed at `managed/packages/dishwasher_esl.yaml`.
- `ui-managed/automations.yaml` keeps the dishwasher completion-time
  automation and every other UI automation. Never re-add ID `1795333085265`
  there: it is owned by the Git package and duplicate execution would result.

## Secrets and runtime data

Never commit `secrets.yaml`, `.storage/`, databases, logs, media, runtime
fonts, Home Assistant backups, or SSH private keys. Use local environment
configuration for host/key paths.

## Deployment

Deployment runs automatically on a push to `main` that changes managed HA
files, the deployment helper, or its workflow. It uses the self-hosted Mac
runner and `deploy/manual-deploy.sh`; UI snapshot changes do not deploy.

The deployment helper validates the running HA configuration first, creates a
full HA backup before an apply, stages files, re-validates, reloads only after
success, and restores the previous package and affected YAML files if
validation/reload fails.
