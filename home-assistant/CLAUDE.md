# Claude guidance

Read `AGENTS.md`, `README.md`, and the documents in `docs/` before changing
Home Assistant files.

- Preserve the separation between `ui-managed/` snapshots and `managed/` files.
- The Git-owned dishwasher ESL automation is
  `managed/packages/dishwasher_esl.yaml` (ID `1795333085265`). Do not place
  that ID back in the UI-owned automation file.
- Never expose secrets, `.storage`, local databases, logs, backups, or SSH keys.
- The existing completion-time automation remains UI-owned. The ESL refresh
  automation deploys automatically after its managed configuration is merged
  to `main`.
- Use `deploy/manual-deploy.sh --check` before a manual `--apply`. The GitHub
  Actions workflow performs an apply automatically for managed-file changes.
