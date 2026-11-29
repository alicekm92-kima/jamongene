#!/usr/bin/env python3
"""
자몽농장 주문 파이프라인: 구글 시트 → 한진 접수용 엑셀 → 접수완료 체크

흐름:
  1) 구글 시트에서 입금확인=Y 이고 아직 미접수인 주문만 읽는다
  2) address + detail 을 합쳐 한진용 주소로 만든다
  3) 한진 양식(이름/전화번호/우편번호/주소/수량/배송타입/메모) 엑셀로 저장
  4) (여기서 hanjin_client.py 로 접수)
  5) 접수 성공한 행의 '운송장 접수완료' 컬럼에 Y + 날짜 기록

사용:
    python export_orders.py                 # 엑셀만 생성 (접수 전)
    python export_orders.py --check ROW,ROW  # 특정 시트행 접수완료 체크
    python export_orders.py --auto           # 엑셀 생성 + 한진 접수 + 체크까지 한 번에

준비:
    pip install gspread google-auth openpyxl python-dotenv
    service_account.json 을 이 스크립트와 같은 폴더에 두고,
    시트를 서비스계정 이메일과 '편집자'로 공유.

.env:
    SHEET_ID=<구글시트 URL의 /d/ 다음 부분>
    SHEET_TAB=시트1                          # 탭 이름 (기본 첫 번째 탭)
    SERVICE_ACCOUNT=service_account.json     # 상대경로 or 절대경로
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

import gspread
from dotenv import load_dotenv
from google.oauth2.service_account import Credentials

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")

SHEET_ID = os.getenv("SHEET_ID", "")
SHEET_TAB = os.getenv("SHEET_TAB", "")
SA_PATH = os.getenv("SERVICE_ACCOUNT", "service_account.json")

# 시트 헤더 이름 (실제 시트와 정확히 일치해야 함)
COL = {
    "name": "name",
    "phone": "phone",
    "zipcode": "zipcode",
    "address": "address",
    "detail": "detail",
    "item": "item",
    "qty": "qty",
    "memo": "memo",
    "paid": "입금확인",          # Y 인 사람만 대상
    "done": "운송장 접수완료",   # 없으면 자동 생성해서 여기 체크
}

SCOPES = ["https://www.googleapis.com/auth/spreadsheets"]


def open_sheet(tab: str = None):
    """주문시트를 연다. tab을 주면 그 탭을, 없으면 SHEET_TAB(기본 첫 탭)을 연다."""
    sa_path = Path(SA_PATH)
    if not sa_path.is_absolute():
        sa_path = HERE / sa_path
    if not sa_path.exists():
        raise FileNotFoundError(
            f"서비스계정 키를 못 찾음: {sa_path}\n"
            f"GCP에서 JSON 키를 받아 여기에 두고, .env의 SERVICE_ACCOUNT 확인하세요."
        )
    if not SHEET_ID:
        raise RuntimeError(".env 에 SHEET_ID 를 설정하세요 (시트 URL의 /d/ 다음 부분)")

    creds = Credentials.from_service_account_file(str(sa_path), scopes=SCOPES)
    gc = gspread.authorize(creds)
    sh = gc.open_by_key(SHEET_ID)
    if tab:
        return sh.worksheet(tab)
    return sh.worksheet(SHEET_TAB) if SHEET_TAB else sh.sheet1


def load_orders(ws) -> tuple[list[dict], list[str]]:
    """
    입금확인=Y 이고 아직 미접수인 행만 반환.
    반환: (주문 dict 리스트, 헤더 리스트)
    각 dict엔 시트 실제 행번호 '_row' 가 포함됨 (나중에 체크할 때 씀).
    """
def load_orders(ws, item_filter: str = "") -> tuple[list[dict], list[str]]:
    """
    입금확인=Y 이고 아직 미접수인 행만 반환.
    item_filter 가 있으면 해당 품목(item 컬럼)만, 없으면 전체.
    반환: (주문 dict 리스트, 헤더 리스트)
    각 dict엔 시트 실제 행번호 '_row' 가 포함됨 (나중에 체크할 때 씀).
    """
    records = ws.get_all_records()      # 헤더 기준 dict 리스트
    header = ws.row_values(1)
    item_filter = item_filter.strip()

    orders = []
    for i, rec in enumerate(records, start=2):  # 실제 행번호 (헤더=1행)
        paid = str(rec.get(COL["paid"], "")).strip().upper()
        done = str(rec.get(COL["done"], "")).strip().upper()
        item = str(rec.get(COL["item"], "")).strip()

        if paid != "Y":
            continue          # 입금 미확인 제외 (입금확인은 정확히 Y)
        if done.startswith("Y"):
            continue          # 이미 접수한 건 제외 ("Y (2026-07-15)" 형태 포함)
        if item_filter and item_filter not in item:
            continue          # 품목 필터: 부분 일치 (예: "1차"로 "백천황도 (1차수확분)" 걸림)

        # 주소 합치기: address + detail
        addr = str(rec.get(COL["address"], "")).strip()
        detail = str(rec.get(COL["detail"], "")).strip()
        full_addr = f"{addr} {detail}".strip()

        orders.append({
            "_row": i,
            "name": str(rec.get(COL["name"], "")).strip(),
            "phone": str(rec.get(COL["phone"], "")).strip(),
            "zipcode": str(rec.get(COL["zipcode"], "")).strip(),
            "address": full_addr,
            "item": item,
            "qty": str(rec.get(COL["qty"], "1")).strip() or "1",
            "memo": str(rec.get(COL["memo"], "")).strip(),
        })
    return orders, header


def ship_type_for(qty) -> str:
    """수량별 배송타입 코드. 수량 2 이상이면 B, 1이면 A."""
    q = "".join(ch for ch in str(qty) if ch.isdigit())
    q = int(q) if q else 1
    return "B" if q >= 2 else "A"


def write_excel(orders: list[dict], out: Path) -> Path:
    """한진 접수용 엑셀. 헤더: 이름/전화번호/우편번호/주소/수량/배송타입/메모"""
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "한진접수"
    ws.append(["이름", "전화번호", "우편번호", "주소", "수량", "배송타입", "메모"])
    for o in orders:
        ws.append([
            o["name"], o["phone"], o["zipcode"], o["address"],
            o["qty"], ship_type_for(o["qty"]), o["memo"],
        ])
    wb.save(out)
    return out


def mark_done(ws, rows: list[int], header: list[str]) -> None:
    """지정한 시트 행들의 '운송장 접수완료' 컬럼에 Y + 오늘 날짜 기록."""
    # '운송장 접수완료' 컬럼 위치 찾기 (없으면 새로 만든다)
    if COL["done"] in header:
        col_idx = header.index(COL["done"]) + 1
    else:
        col_idx = len(header) + 1
        ws.update_cell(1, col_idx, COL["done"])

    today = datetime.now().strftime("%Y-%m-%d")
    from gspread.utils import rowcol_to_a1

    # 배치 업데이트 (한 번에)
    cells = []
    for r in rows:
        cell = ws.cell(r, col_idx)
        cell.value = f"Y ({today})"
        cells.append(cell)
    if cells:
        ws.update_cells(cells)


def check_from_excel(ws, xlsx_path: Path, header: list[str]) -> None:
    """
    엑셀에 남아있는 사람만 시트에서 찾아 접수완료 체크.
    엑셀을 수기로 수정(행 삭제)했어도, 실제 접수된 사람만 체크된다.
    대조 기준: 이름 + 우편번호.
    """
    from openpyxl import load_workbook

    wb = load_workbook(xlsx_path, data_only=True)
    wsx = wb.active
    xrows = [r for r in wsx.iter_rows(values_only=True) if r and any(r)]

    def s(v):
        return str(v).strip() if v is not None else ""

    def norm_zip(z):
        d = "".join(ch for ch in str(z) if ch.isdigit())
        return d.zfill(5) if d else ""

    # 엑셀 헤더 건너뛰기 (3번째 칸에 숫자 없으면 헤더)
    if xrows:
        third = s(xrows[0][2]) if len(xrows[0]) > 2 else ""
        if not any(c.isdigit() for c in third):
            xrows = xrows[1:]

    # 엑셀의 (이름, 우편번호) 집합
    excel_keys = set()
    for r in xrows:
        r = list(r) + [""] * (7 - len(r))
        name, _, zipcode = s(r[0]), s(r[1]), s(r[2])
        if name:
            excel_keys.add((name, norm_zip(zipcode)))

    # 시트에서 엑셀에 있는 사람 찾기
    records = ws.get_all_records()
    match_rows = []
    for i, rec in enumerate(records, start=2):
        name = str(rec.get(COL["name"], "")).strip()
        zipcode = norm_zip(rec.get(COL["zipcode"], ""))
        if (name, zipcode) in excel_keys:
            match_rows.append(i)

    if not match_rows:
        print("[warn] 엑셀과 일치하는 시트 행이 없습니다. 이름/우편번호 확인.")
        return

    mark_done(ws, match_rows, header)
    print(f"[info] 엑셀 대조 완료 — {len(match_rows)}명 접수완료 체크: 행 {match_rows}")
    if len(match_rows) != len(excel_keys):
        print(f"[warn] 엑셀 {len(excel_keys)}명 중 {len(match_rows)}명만 시트에서 찾음. "
              f"나머지는 이름/우편번호 불일치 가능.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=HERE / f"hanjin_{datetime.now():%Y%m%d}.xlsx")
    ap.add_argument("--check", help="접수완료 체크할 시트 행번호들 (쉼표구분). 예: --check 3,4,5")
    ap.add_argument("--check-excel", type=Path, metavar="엑셀경로",
                    help="엑셀과 시트를 대조해 엑셀에 남은 사람만 접수완료 체크")
    ap.add_argument("--item", default="", help="특정 품목만 접수 (예: --item 복숭아). 미입력시 전체")
    ap.add_argument("--list-items", action="store_true",
                    help="접수 대기 중인 품목 종류·건수만 보여주고 종료")
    ap.add_argument("--auto", action="store_true", help="엑셀 생성 + 한진 접수 + 체크까지")
    args = ap.parse_args()

    ws = open_sheet()

    # 체크만 하는 모드 (행번호 직접 지정)
    if args.check:
        rows = [int(x) for x in args.check.split(",") if x.strip()]
        header = ws.row_values(1)
        mark_done(ws, rows, header)
        print(f"[info] {len(rows)}개 행 접수완료 체크: {rows}")
        return 0

    # 엑셀 대조 체크 모드
    if args.check_excel:
        if not args.check_excel.exists():
            ap.error(f"엑셀 파일이 없습니다: {args.check_excel}")
        header = ws.row_values(1)
        check_from_excel(ws, args.check_excel, header)
        return 0

    # 대기 품목 목록만 보기
    if args.list_items:
        all_orders, _ = load_orders(ws)   # 필터 없이 전체 대기 건
        from collections import Counter
        cnt = Counter(o["item"] or "(품목없음)" for o in all_orders)
        if not cnt:
            print("[info] 접수 대기 중인 주문이 없습니다.")
            return 0
        print("[info] 접수 대기 품목별 건수:")
        for item, n in cnt.most_common():
            print(f"  {n:>3}건  {item}")
        print(f"\n특정 품목만 접수: python export_orders.py --item '품목명' --auto")
        return 0

    orders, header = load_orders(ws, item_filter=args.item)
    if not orders:
        scope = f"품목 '{args.item}' " if args.item else ""
        print(f"[info] 접수할 {scope}주문이 없습니다 (입금확인=Y & 미접수).")
        return 0

    scope = f" (품목: {args.item})" if args.item else ""
    print(f"[info] 대상 주문 {len(orders)}건{scope}:")
    for o in orders:
        print(f"  - 행{o['_row']} {o['name']} / {o['item']} / {o['address']}")

    out = args.out
    if args.item and out == (HERE / f"hanjin_{datetime.now():%Y%m%d}.xlsx"):
        # 기본 파일명이면 품목명을 붙여 덮어쓰기 방지 (한글·영숫자만 남김)
        safe = "".join(c for c in args.item if c.isalnum())
        out = HERE / f"hanjin_{datetime.now():%Y%m%d}_{safe}.xlsx"

    out = write_excel(orders, out)
    print(f"[info] 엑셀 저장: {out}")

    if not args.auto:
        print("\n다음: 이 엑셀로 한진 접수 →  python hanjin_client.py", out.name)
        print("접수 성공 후 체크 →  python export_orders.py --check " +
              ",".join(str(o["_row"]) for o in orders))
        return 0

    # --auto: 한진 접수까지 연결
    print("\n[info] 한진 접수 시작...")
    import subprocess
    r = subprocess.run(
        [sys.executable, str(HERE / "hanjin_client.py"), str(out)],
        cwd=str(HERE),
    )
    if r.returncode != 0:
        print("[error] 한진 접수 실패 — 접수완료 체크를 건너뜁니다.", file=sys.stderr)
        return 1

    rows = [o["_row"] for o in orders]
    mark_done(ws, rows, header)
    print(f"[info] 접수 완료 + {len(rows)}개 행 체크 완료")
    return 0


if __name__ == "__main__":
    sys.exit(main())