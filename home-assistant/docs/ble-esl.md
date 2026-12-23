# BLE ESL reference

## Installed label

- Vendor/model: Poshiji PSJ-266
- Panel: 2.66-inch BWRY electronic shelf label
- Resolution: **296 × 152 px**
- Palette: black, white, red, yellow (BWRY)

## Rendering model

`custom_components/ble_esl` renders absolute-position elements into the label
canvas. Coordinates use the upper-left origin. A payload is sent through
`ble_esl.write` or, for production automation, `ble_esl.write_guarded`.

The component's default Korean font is `NotoSansKR-Regular.ttf`. The runtime
also resolves component-local fonts and optional fonts in `/config/www/fonts`.
Font binaries are deliberately excluded from Git; retain the installed runtime
fonts before changing a layout.

## Current dishwasher screen

One layout: only the last completion time, with no live status. The automation
runs when `input_datetime.dishwasher_last_completed` changes (set the moment the
status turns `end`) and on HA start, with no delay and `debounce_override_ms: 0`.

| Element | Position / size | Content |
| --- | --- | --- |
| Heading | x=12, y=8, 19 px | `LG DISHWASHER` |
| Caption | x=12, y=46, 18 px | 마지막 세척 완료 |
| Time | x=8, y=66, 66 px | `HH:MM` or `--:--` |
| Date | right-aligned x=284, y=80, 26 px | `MM/DD` or `기록 없음` |
| Weekday | right-aligned x=284, y=112, 22 px | `(월)`…`(일)` |

## Dressing-room (옷방) weather screen

`managed/packages/closet_weather_esl.yaml` defines `sensor.closet_weather`
(REST, Open-Meteo, every 30 minutes, home-zone coordinates) and the automation
`closet_weather_esl_refresh`. It uses the same fields and weather-code labels as
the family dashboard (`dashboard/server.mjs`). The label is found at run time as
the BLE ESL device whose name contains `옷방`; no device ID is committed.
Triggers: sensor state/attribute change, 00:00:30 (date rollover), HA start.
The layout assumes a 296×152 BWRY panel.

| Element | Content |
| --- | --- |
| Header | `오늘 날씨` and `MM/DD (요일)`, rule at y=30 |
| Now | weather icon (red when sunny) and current temperature, 48 px |
| Summary | weather label, `최고`(red)/`최저`, `강수 N%` |
| Hours | 9/12/15/18/21 시 with icon and temperature |
| Fallback | `날씨 정보 없음` when the sensor has no forecast |

## Change rules

1. Do not modify the live dishwasher automation or registered BLE label while
   establishing this repository.
2. Keep the 296×152 canvas and BWRY palette in every proposed layout.
3. Test a new payload against a non-production label first when one is
   available. Use `write_guarded` for automated updates.
4. Do not commit label MAC addresses, credentials, `.storage` data, or fonts.

## Stale GATT services cache

The BLE stack keeps the services found on a tag's first connection and reuses
them. If that discovery was incomplete, every write fails with
`characteristic … is missing` although the tag exposes it (closet PSJ-266,
2026-12). `esl_ble/base.py` now clears that cache once and retries when a
write ends in a final `GattMismatch`; within 5 minutes a repeat is treated as
a real profile mismatch. Manual fix on older code: `bluetoothctl remove <MAC>`
for that tag only, then write again.
