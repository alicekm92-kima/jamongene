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

The automation picks one of two layouts with a `choose` block.

**Active** (`running`, `rinsing`, `drying`, `night_dry`, `error`): the current status is the big text.

| Element | Position / size | Content |
| --- | --- | --- |
| Heading | x=12, y=8, 19 px | `LG DISHWASHER` |
| Status | x=12, y=43, 36 px | 세척 중 / 건조 중 / 오류 발생 |
| Caption | x=12, y=95, 17 px | 마지막 세척 완료 |
| Timestamp | x=12, y=118, 25 px | `MM/DD HH:MM` or `기록 없음` |

**Idle/finished** (`end`, `power_off`, `cancel`, anything else): the last completion time is the big text.

| Element | Position / size | Content |
| --- | --- | --- |
| Heading | x=12, y=8, 19 px | `LG DISHWASHER` |
| Status chip | right-aligned x=282, y=10, 17 px, white on fill | 세척 완료 (red fill) / 대기 중 (black fill) |
| Caption | x=12, y=46, 18 px | 마지막 세척 완료 |
| Time | x=8, y=66, 66 px | `HH:MM` or `--:--` |
| Date | right-aligned x=284, y=80, 26 px | `MM/DD` or `기록 없음` |
| Weekday | right-aligned x=284, y=112, 22 px | `(월)`…`(일)` |

## Change rules

1. Do not modify the live dishwasher automation or registered BLE label while
   establishing this repository.
2. Keep the 296×152 canvas and BWRY palette in every proposed layout.
3. Test a new payload against a non-production label first when one is
   available. Use `write_guarded` for automated updates.
4. Do not commit label MAC addresses, credentials, `.storage` data, or fonts.
