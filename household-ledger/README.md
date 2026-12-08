# Household ledger

Monthly household-ledger workflow. The active production scripts currently remain at `/Users/hakyungkim/Documents/Dev/spendlist`; this directory is the sanitized Git source copy.

## Layout

- `run_step1.py` — downloads statements and creates the combined monthly workbook.
- `run_step2.py` — creates summaries after manual category review and sends the report email.
- `scripts/` — current workflow implementation.
- `tools/` — optional transaction matching and categorization utilities.
- [`MAIL_READING.md`](MAIL_READING.md) — 명세서 메일 읽는 방식, 카드별 파서, 출력 엑셀 형식, 알려진 문제점.

## Setup and run

```bash
cd household-ledger
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
cp .env.example .env
```

Fill `.env` with the Gmail account, app password, and report recipient. Keep the file local: it is ignored by Git.

Run the monthly workflow from the existing service path until migration is approved:

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
python3 run_step1.py
# review and save the generated workbook
python3 run_step2.py
```

## Build

There is no compiled build artifact. Validate Python syntax before release:

```bash
python3 -m compileall run_step1.py run_step2.py scripts tools
```

## Deployment

Deployment is currently a reviewed, manual synchronization from this Git folder to `/Users/hakyungkim/Documents/Dev/spendlist`. Do not move the production directory or the ledger data at `/Users/hakyungkim/Documents/가계부`. After copying approved code, preserve the local `.env` credentials and run the syntax check above before executing the monthly workflow.
