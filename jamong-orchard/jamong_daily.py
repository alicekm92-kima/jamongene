#!/usr/bin/env python3
"""
자몽농장 하루 브리핑. 주문시트 + 입금로그를 읽어 요약을 텔레그램으로 보낸다.

    python3 daily_brief.py            # 브리핑 발송
    python3 daily_brief.py --dry-run  # 텔레그램 안 보내고 화면에만

집계:
  - 오늘 신규 주문: 건수 / 박스(qty) 합계 / 품목별
  - 송장 접수 대기: 입금확인=Y & 접수완료≠Y (신규/누적, 품목별)
  - 입금: 미입금(주문시트 입금확인 빈칸) / 매칭실패(입금로그 '매칭없음')

.env 추가:
    PAYMENT_TAB=입금로그       # 입금로그 탭 이름 (기본: 입금로그)
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import hanjin_client as hc      # noqa: E402  (notify 재사용)
import export_orders as eo      # noqa: E402  (open_sheet 재사용)

PAYMENT_TAB = os.getenv("PAYMENT_TAB", "입금로그")
PAYMENT_REVIEW_COL = os.getenv("PAYMENT_REVIEW_COL", "확인필요확인")


def today_str() -> str:
    return datetime.now().strftime("%Y%m%d")


def within_days(ymd: str, days: int = 3) -> bool:
    """YYYYMMDD가 오늘 기준 최근 days일 이내인지. 파싱 실패하면 True(안전하게 포함)."""
    if not ymd or len(ymd) != 8:
        return True
    try:
        d = datetime.strptime(ymd, "%Y%m%d")
    except ValueError:
        return True
    delta = (datetime.now() - d).days
    return 0 <= delta < days


def parse_date(ts: str) -> str:
    """timestamp → YYYYMMDD."""
    m = re.search(r"(\d{4})[.\-/\s]+(\d{1,2})[.\-/\s]+(\d{1,2})", str(ts))
    if not m:
        return ""
    return f"{m.group(1)}{m.group(2).zfill(2)}{m.group(3).zfill(2)}"


def to_int(v, default=0) -> int:
    d = "".join(ch for ch in str(v) if ch.isdigit())
    return int(d) if d else default


# ── 주문시트 집계 ──────────────────────────────

def load_orders():
    """주문시트 전체를 dict 리스트로."""
    ws = eo.open_sheet()   # 주문시트 (SHEET_TAB)
    return ws.get_all_records()


def summarize_orders(records: list[dict]) -> dict:
    today = today_str()

    new_cnt = new_box = 0
    new_by_item = defaultdict(lambda: [0, 0])   # 품목 → [건수, 박스]

    wait_new = wait_total = 0
    wait_by_item = defaultdict(lambda: [0, 0])

    unpaid = []   # 미입금 (입금확인 빈칸)

    for r in records:
        item = str(r.get("item", "")).strip() or "(품목없음)"
        qty = to_int(r.get("qty", 0), 0)
        paid = str(r.get("입금확인", "")).strip().upper()
        done = str(r.get("운송장 접수완료", "")).strip().upper()
        ts = parse_date(r.get("timestamp", ""))
        is_today = (ts == today)

        # 오늘 신규 주문
        if is_today:
            new_cnt += 1
            new_box += qty
            new_by_item[item][0] += 1
            new_by_item[item][1] += qty

        # 송장 접수 대기: 입금Y & 접수완료 아님
        if paid == "Y" and not done.startswith("Y"):
            wait_total += 1
            wait_by_item[item][0] += 1
            wait_by_item[item][1] += qty
            if is_today:
                wait_new += 1

        # 미입금: 입금확인 빈칸 + 최근 3일 주문만
        if paid == "" and within_days(ts, 3):
            unpaid.append({
                "name": str(r.get("name", "")).strip(),
                "item": item,
                "amount": to_int(r.get("주문금액", 0), 0),
                "date": ts,
            })

    return {
        "new_cnt": new_cnt, "new_box": new_box, "new_by_item": dict(new_by_item),
        "wait_new": wait_new, "wait_total": wait_total, "wait_by_item": dict(wait_by_item),
        "unpaid": unpaid,
    }


# ── 입금로그 집계 ──────────────────────────────

def load_payment_log():
    """입금로그 탭 읽기. 없으면 빈 리스트."""
    try:
        ws = eo.open_sheet(tab=PAYMENT_TAB)
        return ws.get_all_records()
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 입금로그 탭 '{PAYMENT_TAB}' 읽기 실패: {e}", file=sys.stderr)
        return []


def parse_payment_result(r: str):
    """결과 컬럼 파싱. ('확인'|'매칭없음'|'빈칸'|'기타', 상세)."""
    r = str(r).strip()
    if not r:
        return ("빈칸", None)
    if r.startswith("확인"):
        m = re.search(r"확인\s*[:：]\s*(\S+)", r)
        return ("확인", m.group(1) if m else None)
    if "매칭없음" in r:
        m = re.search(r"찾는값\s*=\s*([^/]+)/(\d+)", r)
        if m:
            return ("매칭없음", {"name": m.group(1).strip(), "amount": int(m.group(2))})
        return ("매칭없음", None)
    return ("기타", r[:40])


def summarize_payments(records: list[dict]) -> dict:
    """입금로그의 '결과' 컬럼 집계. 확인표시된 매칭실패는 알림에서 제외한다."""
    confirmed = 0
    failed = []   # 매칭없음 상세 (최근 3일)
    failed_all = 0   # 매칭없음 전체 (참고용)
    failed_reviewed = 0
    for r in records:
        result = r.get("결과") or r.get("result") or ""
        kind, detail = parse_payment_result(result)
        if kind == "확인":
            confirmed += 1
        elif kind == "매칭없음":
            failed_all += 1
            # 입금로그 시각 컬럼으로 최근 3일 필터
            when = parse_date(r.get("시각") or r.get("timestamp") or "")
            reviewed = str(r.get(PAYMENT_REVIEW_COL, "")).strip().upper()
            if reviewed.startswith("Y"):
                failed_reviewed += 1
                continue
            if within_days(when, 3):
                failed.append(detail or {})
    return {
        "confirmed": confirmed,
        "failed": failed,
        "failed_all": failed_all,
        "failed_reviewed": failed_reviewed,
    }


# ── 메시지 조립 ──────────────────────────────

def build_message(od: dict, pd: dict) -> str:
    lines = ["🍑 자몽농장 현황", ""]

    # 오늘 주문
    lines.append(f"오늘 주문 {od['new_cnt']}건 / {od['new_box']}박스")
    lines.append("")

    # 접수 대기
    lines.append("📦 송장 접수 대기")
    lines.append(f"신규 {od['wait_new']}건 / 누적 {od['wait_total']}건")
    for item, (cnt, box) in sorted(od["wait_by_item"].items(),
                                   key=lambda x: -x[1][1]):
        lines.append(f"- {item} {box}박스")
    lines.append("")

    # 입금
    lines.append("💰 입금")
    lines.append(f"미입금 {len(od['unpaid'])}건 (최근 3일)")
    lines.append(f"입금 매칭실패 {len(pd['failed'])}건 (최근 3일)")

    # 확인 필요 (매칭실패 상세)
    if pd["failed"]:
        lines.append("")
        lines.append("⚠️ 확인 필요")
        for f in pd["failed"][:5]:   # 최대 5건
            if f and f.get("name"):
                lines.append(f"입금 {f['name']} / {f['amount']:,}원 — 주문 매칭 안 됨")
        if len(pd["failed"]) > 5:
            lines.append(f"... 외 {len(pd['failed']) - 5}건")

    return "\n".join(lines)


def should_notify(od: dict, pd: dict) -> bool:
    """알릴 주문·접수대기·입금 이슈가 하나라도 있는지."""
    return any((
        od["new_cnt"],
        od["new_box"],
        od["wait_total"],
        len(od["unpaid"]),
        len(pd["failed"]),
    ))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="텔레그램 안 보내고 화면에만")
    args = ap.parse_args()

    orders = load_orders()
    od = summarize_orders(orders)

    payments = load_payment_log()
    pd = summarize_payments(payments)

    msg = build_message(od, pd)
    print(msg)

    if not args.dry_run:
        if should_notify(od, pd):
            hc.notify(msg)
        else:
            print("[info] 주문·접수대기·입금 이슈가 모두 0건이라 하루 브리핑은 보내지 않습니다.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        hc.notify(f"❌ 하루 브리핑 실패\n{type(e).__name__}: {e}")
        sys.exit(1)
