# Claude guidance

Read `AGENTS.md`, `README.md`, and the documents in `docs/` before changing
Home Assistant files.

- Preserve the separation between `ui-managed/` snapshots and `managed/` files.
- Never expose secrets, `.storage`, local databases, logs, backups, or SSH keys.
- The active dishwasher/BLE ESL automation is reference material only until a
  user explicitly requests a production configuration change.
- Use `deploy/manual-deploy.sh --check` before any `--apply`; deployment stays
  manually dispatched in GitHub Actions.
