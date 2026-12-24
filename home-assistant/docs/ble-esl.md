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

Owned by Family OS, not Home Assistant: `family-os/server/esl/closet.mjs` builds
the payload and `family-os/scripts/esl-closet.mjs` sends it through
`ble_esl.write_guarded` at 21:00 (tomorrow), 03:00 and 08:00 (today), only when
the content changed. Do not add an HA automation that writes to this label.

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
