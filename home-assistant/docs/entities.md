# Current Home Assistant inventory

Captured from the live instance on 2026-11-30. Treat this as a development
reference: entity availability and states can change with devices/integrations.

## Platform

- Home Assistant Core: `2026.11.2`
- Home Assistant OS: `18.5`
- Architecture: `aarch64` (Raspberry Pi 4 image)
- Dishwasher integration: `lg_thinq` (LG ThinQ, config-entry version `1`)
- BLE ESL custom integration: `1.11.0`
- BLE ESL configured entry: Poshiji PSJ-266 2.66-inch BWRY (config-entry version `1`)

## Dishwasher entities

| Entity ID | Purpose / common values |
| --- | --- |
| `sensor.jubang_siggiseceoggi_current_status` | Main status: `running`, `rinsing`, `drying`, `night_dry`, `end`, `power_off`, `cancel`, `error` |
| `sensor.jubang_siggiseceoggi_current_cycle` | Active cycle |
| `sensor.jubang_siggiseceoggi_total_time` | Total minutes |
| `sensor.jubang_siggiseceoggi_remaining_time` | Remaining time |
| `sensor.jubang_siggiseceoggi_delayed_start` | Delayed-start value |
| `sensor.jubang_siggiseceoggi_rinse_aid_dispenser_level` | Rinse-aid level |
| `sensor.jubang_siggiseceoggi_softening_level` | Water-softening level |
| `binary_sensor.jubang_siggiseceoggi_door` | Door state |
| `binary_sensor.jubang_siggiseceoggi_rinse_refill_needed` | Rinse-aid refill state |
| `binary_sensor.jubang_siggiseceoggi_machine_clean_reminder` | Machine-clean reminder |
| `binary_sensor.jubang_siggiseceoggi_chime_sound` | Chime setting |
| `event.jubang_siggiseceoggi_error` | Error event |
| `event.jubang_siggiseceoggi_notification` | Notification event |
| `input_datetime.dishwasher_last_completed` | Last-completed timestamp maintained by UI automation |

## Existing UI-managed automations

These remain in Home Assistant UI ownership and are stored only as snapshots in
`ui-managed/`:

1. **식기세척기 마지막 완료시간 저장**: when the status changes to `end`, saves
   the current time in `input_datetime.dishwasher_last_completed`.
2. **식기세척기 전자라벨 자동 갱신**: reacts to active/end/error states, timestamp
   updates, and HA start; waits three seconds and calls `ble_esl.write_guarded`.

## BLE ESL services

- `ble_esl.write`: write a label payload immediately.
- `ble_esl.write_guarded`: serialized/debounced write, used by the production
  dishwasher automation to avoid overlapping BLE updates.
- `switch.ble_esl_pre_release` and `update.ble_esl` are the registered BLE ESL
  control/update entities.
