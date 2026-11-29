#!/usr/bin/env python3
"""
자몽농장 제한적 관리 CLI.

허용 작업:
  - payment-confirm     : 주문 한 건 수동 입금완료 처리
  - add-note            : 주문 한 건 비고 추가
  - payment-log-check   : 입금로그의 확인필요 건을 확인완료 표시

안전장치:
  - 주문 수정은 주문번호 exact match만 허용
  - 입금로그 확인표시는 행번호 지정 방식만 허용
  - 기본은 dry-run, 실제 반영은 반드시 --apply 필요
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import gspread
from dotenv import load_dotenv
from google.oauth2.service_account import Credentials

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")

SHEET_ID = os.getenv("SHEET_ID", "").strip()
ORDERS_SHEET = os.getenv("SHEET_TAB", "").strip()
PAYMENT_TAB = os.getenv("PAYMENT_TAB", "입금로그").strip()
SA_PATH = os.getenv("SERVICE_ACCOUNT", "service_account.json").strip()
PAYMENT_REVIEW_COL = os.getenv("PAYMENT_REVIEW_COL", "확인필요확인").strip()

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.readonly",
]

TRUE_VALUES = {"y", "yes", "true", "1", "확인", "완료"}


def clean(v: Any) -> str:
    return str(v or "").strip()


def is_true(v: Any) -> bool:
    return clean(v).lower() in TRUE_VALUES


def sa_file() -> Path:
    path = Path(SA_PATH)
    if not path.is_absolute():
        path = HERE / path
    if not path.exists():
        raise FileNotFoundError(f"서비스계정 키를 못 찾음: {path}")
    return path


def client():
    if not SHEET_ID:
        raise RuntimeError(".env 에 SHEET_ID 를 설정하세요.")
    creds = Credentials.from_service_account_file(str(sa_file()), scopes=SCOPES)
    return gspread.authorize(creds)


def open_ws(tab: str):
    sh = client().open_by_key(SHEET_ID)
    if tab:
        return sh.worksheet(tab)
    return sh.sheet1


def sheet_values(tab: str):
    ws = open_ws(tab)
    values = ws.get_all_values()
    if not values:
        raise RuntimeError(f"{tab!r} 시트가 비어 있습니다.")
    headers = values[0]
    colmap = {h.strip(): i + 1 for i, h in enumerate(headers) if h.strip()}
    return ws, values, headers, colmap


def append_note(old: str, new: str) -> str:
    old = clean(old)
    new = clean(new)
    if not old:
        return new
    if not new or new in old:
        return old
    return f"{old} | {new}"


def ensure_column(ws, headers: list[str], colmap: dict[str, int], col_name: str) -> int:
    if col_name in colmap:
        return colmap[col_name]

    col_idx = len(headers) + 1
    ws.update_cell(1, col_idx, col_name)
    headers.append(col_name)
    colmap[col_name] = col_idx
    return col_idx


def find_order(order_id: str):
    ws, values, headers, colmap = sheet_values(ORDERS_SHEET)
    required = ["주문번호", "입금확인", "입금시각", "비고", "주문금액"]
    missing = [name for name in required if name not in colmap]
    if missing:
        raise RuntimeError(f"필수 컬럼이 없습니다: {', '.join(missing)}")

    matches = []
    order_idx = colmap["주문번호"] - 1
    for rownum, row in enumerate(values[1:], start=2):
        oid = row[order_idx].strip() if len(row) > order_idx else ""
        if oid != order_id:
            continue
        record = {
            header: (row[i] if i < len(row) else "")
            for i, header in enumerate(headers)
        }
        matches.append((rownum, record))

    if len(matches) != 1:
        raise RuntimeError(f"주문번호 {order_id!r} exact match가 {len(matches)}건입니다. 수정하지 않습니다.")
    rownum, record = matches[0]
    return ws, headers, colmap, rownum, record


def payment_confirm(args) -> None:
    ws, _headers, colmap, rownum, record = find_order(args.order_id)
    current_paid = clean(record.get("입금확인"))
    current_paid_at = clean(record.get("입금시각"))
    paid_at = clean(args.paid_at) or current_paid_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    new_note = append_note(clean(record.get("비고")), args.note)

    print("수동 입금완료 처리 예정")
    print(f"- 주문번호: {args.order_id}")
    print(f"- 주문자: {clean(record.get('주문자명')) or clean(record.get('name'))}")
    print(f"- 주문금액: {clean(record.get('주문금액'))}")
    print(f"- 현재 입금확인: {current_paid or '(공백)'}")
    print(f"- 입금시각: {paid_at}")
    print(f"- 비고: {new_note}")
    print("- 주문금액은 변경하지 않습니다.")

    if not args.apply:
        print("\nDRY-RUN: 실제 수정하지 않았습니다. 적용하려면 --apply를 추가하세요.")
        return

    updates = [
        gspread.Cell(rownum, colmap["입금확인"], "Y"),
        gspread.Cell(rownum, colmap["입금시각"], paid_at),
        gspread.Cell(rownum, colmap["비고"], new_note),
    ]
    ws.update_cells(updates, value_input_option="USER_ENTERED")
    print("\nOK: 입금완료 처리했습니다.")


def add_note_cmd(args) -> None:
    ws, _headers, colmap, rownum, record = find_order(args.order_id)
    new_note = append_note(clean(record.get("비고")), args.note)

    print("비고 수정 예정")
    print(f"- 주문번호: {args.order_id}")
    print(f"- 기존 비고: {clean(record.get('비고')) or '(공백)'}")
    print(f"- 변경 비고: {new_note}")

    if not args.apply:
        print("\nDRY-RUN: 실제 수정하지 않았습니다. 적용하려면 --apply를 추가하세요.")
        return

    ws.update_cell(rownum, colmap["비고"], new_note)
    print("\nOK: 비고를 추가했습니다.")


def payment_log_check(args) -> None:
    ws, values, headers, colmap = sheet_values(PAYMENT_TAB)
    if args.row < 2:
        raise RuntimeError("입금로그 행번호는 2 이상이어야 합니다. (1행은 헤더)")
    if args.row > len(values):
        raise RuntimeError(f"입금로그 {args.row}행이 없습니다. 현재 마지막 행은 {len(values)}입니다.")
    if "결과" not in colmap:
        raise RuntimeError("입금로그에 '결과' 컬럼이 없습니다.")

    row = values[args.row - 1]
    result = row[colmap["결과"] - 1] if len(row) >= colmap["결과"] else ""
    checked_col = colmap.get(PAYMENT_REVIEW_COL)
    current_checked = row[checked_col - 1] if checked_col and len(row) >= checked_col else ""
    current_note = row[colmap["비고"] - 1] if "비고" in colmap and len(row) >= colmap["비고"] else ""

    stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    checked_value = f"Y ({stamp})"
    review_note = append_note(current_note, clean(args.note))

    print("입금로그 확인완료 표시 예정")
    print(f"- 시트: {PAYMENT_TAB}")
    print(f"- 행번호: {args.row}")
    print(f"- 결과: {clean(result)}")
    print(f"- 현재 {PAYMENT_REVIEW_COL}: {clean(current_checked) or '(공백)'}")
    print(f"- 변경 {PAYMENT_REVIEW_COL}: {checked_value}")
    if "비고" in colmap and args.note:
        print(f"- 비고: {review_note}")

    if not args.apply:
        print("\nDRY-RUN: 실제 수정하지 않았습니다. 적용하려면 --apply를 추가하세요.")
        return

    checked_idx = ensure_column(ws, headers, colmap, PAYMENT_REVIEW_COL)
    updates = [gspread.Cell(args.row, checked_idx, checked_value)]
    if "비고" in colmap and args.note:
        updates.append(gspread.Cell(args.row, colmap["비고"], review_note))
    ws.update_cells(updates, value_input_option="USER_ENTERED")
    print("\nOK: 입금로그 확인완료로 표시했습니다.")


def build_parser():
    p = argparse.ArgumentParser(description="자몽농장 제한적 관리 CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("payment-confirm", help="주문 한 건 수동 입금완료 처리")
    a.add_argument("--order-id", required=True, help="정확한 주문번호")
    a.add_argument("--note", required=True, help="예외처리 사유")
    a.add_argument("--paid-at", help="실제 입금시각. 생략 시 기존값, 없으면 현재시각")
    a.add_argument("--apply", action="store_true", help="실제 수정")
    a.set_defaults(func=payment_confirm)

    a = sub.add_parser("add-note", help="주문 한 건 비고 추가")
    a.add_argument("--order-id", required=True)
    a.add_argument("--note", required=True)
    a.add_argument("--apply", action="store_true")
    a.set_defaults(func=add_note_cmd)

    a = sub.add_parser("payment-log-check", help="입금로그 확인필요 건을 확인완료 표시")
    a.add_argument("--row", required=True, type=int, help="입금로그 시트의 실제 행번호")
    a.add_argument("--note", default="", help="선택: 확인 메모를 비고에 추가")
    a.add_argument("--apply", action="store_true")
    a.set_defaults(func=payment_log_check)

    return p


def main() -> int:
    args = build_parser().parse_args()
    args.func(args)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        raise SystemExit(1)
