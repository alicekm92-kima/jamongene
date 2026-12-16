# Family OS development rules

Read README.md and docs/PHASE0_REPORT.md first.

- Do not modify other jamongene projects (dashboard, home-assistant, household-ledger) or the live
  services/collectors from here. Integrations call them (HA REST, collector CSV folders) without changing them.
- The kitchen dishwasher ESL (PSJ-266) and its HA automation are out of scope; never retarget it.
- Inventory changes go through server/pantry/inventory.mjs (ledger + undo). Never UPDATE qty directly.
- Migrations are append-only once deployed: add server/db/migrations/NNN_name.sql, never edit a deployed one.
- Codex must be spawned with stdin closed (see server/core/llm.mjs) or it hangs.
- Run `npm test` before every change is proposed. Tests must not need real accounts, network or hardware.
