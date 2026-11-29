# 자몽농장 운영 도구

Order, payment, waybill, and SMS-notification tooling for 자몽농장. The live service remains at `/Users/hakyungkim/Public/자몽농장`; this directory is its Git-managed source copy.

## Layout

- `export_orders.py` — creates waybill-registration workbooks from paid orders.
- `hanjin_client.py` — submits a reviewed workbook to Hanjin.
- `fetch_waybills.py` — updates waybills and can send SMS only with an explicit command.
- `jamong_daily.py` — daily operations summary.
- `launchd/` — launch agent templates used by the live service.
- `appsscript/` — Google Apps Script source for the order site.

## Setup and run

```bash
cd jamong-orchard
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Place the Google service-account JSON locally, set `SERVICE_ACCOUNT` in `.env`, and fill the other values. Never commit `.env`, service-account files, spreadsheets, logs, or customer data.

The current live commands must continue to run from their established path:

```bash
cd /Users/hakyungkim/Public/자몽농장
python3 export_orders.py
# review the generated workbook before any actual courier submission
```

## Build

There is no compiled build. Validate Python syntax with:

```bash
python3 -m compileall .
```

For Apps Script changes, deploy from `appsscript/` with the locally configured clasp project; `.clasp.json` is intentionally not tracked.

## Deployment

Deployment is currently manual and reviewed: copy approved source changes into `/Users/hakyungkim/Public/자몽농장` while retaining its `.env`, `service_account.json`, `.venv`, logs, and generated workbooks. Do **not** change the `launchd` program paths or reload/unload agents as part of source synchronization. Any future path migration must be performed as a separate approved change.
