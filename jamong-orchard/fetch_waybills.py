#!/usr/bin/env python3
"""
한진 운송장번호를 조회해서 구글 시트 주문에 매칭·기록한다.

매칭: 이름 앞글자(마스킹 제외) + 우편번호
  - 한진 응답은 수취인 이름이 마스킹됨: "권은*" → 앞 2글자 "권은"
  - 시트의 "권은지"와 앞글자 일치 + 우편번호 일치 → 같은 사람

사용:
    python fetch_waybills.py                      # 최근 7일, 미리보기만
    python fetch_waybills.py --start 20260708 --end 20260715
    python fetch_waybills.py --write              # 시트에 운송장번호 기록

준비: hanjin_client.py, export_orders.py 와 같은 폴더. .env 설정 완료.
"""

from __future__ import annotations

import argparse
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import hanjin_client as hc          # noqa: E402
import export_orders as eo          # noqa: E402
import solapi_send as ss            # noqa: E402

SENDER = "현광숙"

# 시트에 기록할 컬럼 이름 (없으면 자동 생성)
COL_WAYBILL = "운송장번호"
COL_STATUS = "배송상태"
COL_SMS = "문자발송"

# 접수완료 후 이 기간 안에만 배송안내 문자를 보낸다.
SMS_WINDOW_DAYS = 2

# 이 상태일 때 문자 발송. 출고지시(아직 안 나감)는 제외하되,
# 배송완료여도 접수완료 직후 2일 안에 문자 미발송이면 한 번은 보낸다.
SEND_STATUSES = {"배송중", "배송완료"}


_QUIET = False   # main에서 --quiet 값으로 설정


def tg(msg: str, important: bool = True) -> None:
    """
    텔레그램 알림. hanjin_client의 notify 재사용.
    조용 모드(--quiet)에서는 important=True인 알림만 보낸다.
    (신규 매칭/확인필요/에러 = important, 평범한 '매칭 없음' = 조용)
    """
    print(msg)
    if _QUIET and not important:
        return
    hc.notify(msg)


def norm_zip(z) -> str:
    """우편번호에서 숫자만 뽑고 5자리로 0 채움.
    엑셀·시트에서 숫자 변환되며 앞의 0이 떨어진 경우(06234→6234) 복원."""
    digits = "".join(ch for ch in str(z) if ch.isdigit())
    return digits.zfill(5) if digits else ""


def parse_date(ts: str) -> str:
    """
    timestamp 문자열에서 YYYYMMDD 추출. 다양한 형식 대응.
    예: '2026. 7. 15 오후 3:20', '2026-07-15', '2026/7/15 15:20' 등.
    실패하면 빈 문자열.
    """
    import re as _re
    m = _re.search(r"(\d{4})[.\-/\s]+(\d{1,2})[.\-/\s]+(\d{1,2})", str(ts))
    if not m:
        return ""
    y, mo, d = m.group(1), m.group(2).zfill(2), m.group(3).zfill(2)
    return f"{y}{mo}{d}"


def days_since_ymd(ymd: str, today: datetime | None = None) -> int | None:
    """YYYYMMDD가 오늘로부터 며칠 전인지. 파싱 실패하면 None."""
    if not ymd:
        return None
    try:
        base = datetime.strptime(ymd, "%Y%m%d")
    except ValueError:
        return None
    now = today or datetime.now()
    return (now - base).days


def has_recent_orders(rows: list[dict], today: datetime, days: int = 3) -> bool:
    """최근 days일 이내 주문이 하나라도 있는지."""
    for order in rows:
        delta = days_since_ymd(parse_date(order.get("timestamp", "")), today=today)
        if delta is not None and 0 <= delta < days:
            return True
    return False


def done_within_sms_window(done_value: str, today: datetime | None = None) -> bool:
    """운송장 접수완료 날짜가 문자 발송 허용 기간 안인지."""
    delta = days_since_ymd(parse_date(done_value), today=today)
    return delta is not None and 0 <= delta < SMS_WINDOW_DAYS


def name_prefix(masked: str) -> str:
    """'권은*' → '권은'. 마스킹 문자(*) 앞까지만."""
    s = str(masked)
    idx = s.find("*")
    return (s[:idx] if idx >= 0 else s).strip()


def match(order: dict, waybills: list[dict]) -> list[dict]:
    """
    시트 주문 하나에 매칭되는 한진 운송장 행들을 찾는다.
    - 이름 앞글자 + 우편번호 일치
    - 주문 timestamp 이후에 접수된 운송장만 (그 전 이력은 제외 → 재주문 구분)
    - 여러 개면 접수일(ordDt) 최신순 정렬 (첫 번째가 가장 최근)
    """
    o_zip = norm_zip(order["zipcode"])
    o_name = str(order["name"]).strip()
    o_date = parse_date(order.get("timestamp", ""))   # 주문일 YYYYMMDD

    hits = []
    for w in waybills:
        w_zip = norm_zip(w.get("rcvrZip", ""))
        if w_zip != o_zip:
            continue
        pfx = name_prefix(w.get("rcvrNm", ""))
        if not (pfx and o_name.startswith(pfx)):
            continue
        # 주문일 이후 접수 건만 (주문 전에 보낸 옛 운송장 제외)
        w_date = str(w.get("ordDt", "")).strip()
        if o_date and w_date and w_date < o_date:
            continue
        hits.append(w)

    # 접수일 최신순 (같은 사람 여러 건이면 최근 것 우선)
    hits.sort(key=lambda w: str(w.get("ordDt", "")), reverse=True)
    return hits


def load_all_sheet_rows(ws) -> tuple[list[dict], list[str]]:
    """
    시트 전체 행을 dict로. 입금확인/미접수 필터 없이 전부 (운송장 매칭 대상은
    이미 접수된 사람들이므로).
    """
    records = ws.get_all_records()
    header = ws.row_values(1)
    rows = []
    for i, rec in enumerate(records, start=2):
        rows.append({
            "_row": i,
            "timestamp": str(rec.get("timestamp", "")).strip(),
            "name": str(rec.get("name", "")).strip(),
            "phone": str(rec.get("phone", "")).strip(),
            "zipcode": str(rec.get("zipcode", "")).strip(),
            "address": str(rec.get("address", "")).strip(),
            "item": str(rec.get("item", "")).strip(),
            "done": str(rec.get("운송장 접수완료", "")).strip(),
            "waybill": str(rec.get(COL_WAYBILL, "")).strip(),
            "status": str(rec.get(COL_STATUS, "")).strip(),
            "sms": str(rec.get(COL_SMS, "")).strip(),
        })
    return rows, header


def ensure_col(ws, header: list[str], name: str) -> int:
    """컬럼 인덱스(1-based) 반환. 없으면 맨 뒤에 만든다."""
    if name in header:
        return header.index(name) + 1
    col = len(header) + 1
    ws.update_cell(1, col, name)
    header.append(name)
    return col


def matched_names_text(matched: list[tuple[dict, dict]]) -> str:
    """신규 매칭된 사람 이름을 짧게 요약."""
    if not matched:
        return ""

    names = [o["name"] for o, _ in matched]
    shown = ", ".join(names[:5])
    extra = len(names) - 5
    if extra > 0:
        shown += f" 외 {extra}명"
    return f"\n조회됨: {shown}"


def row_by_index(rows: list[dict]) -> dict[int, dict]:
    """행번호로 원본 주문 dict를 빠르게 찾기 위한 맵."""
    return {int(r["_row"]): r for r in rows}


def summarize_sms_candidates(
    candidates: list[dict],
    row_map: dict[int, dict],
    today: datetime,
) -> tuple[list[str], str]:
    """문자 후보를 접수경과일/품목 기준으로 요약."""
    by_days: dict[int, int] = defaultdict(int)
    by_item: dict[str, int] = defaultdict(int)

    for c in candidates:
        order = row_map.get(int(c["row"]), {})
        delta = days_since_ymd(parse_date(order.get("done", "")), today=today)
        if delta is not None:
            by_days[delta] += 1
        item = str(order.get("item", "")).strip() or "(품목없음)"
        by_item[item] += 1

    day_parts = [f"{days}일 {cnt}건" for days, cnt in sorted(by_days.items())]
    item_parts = [f"{item} {cnt}건" for item, cnt in sorted(by_item.items())]
    detail_lines = [
        f"  행{c['row']} {c['name']} / {row_map.get(int(c['row']), {}).get('item', '(품목없음)')} / {c['status']} / {c['waybill']}"
        for c in candidates
    ]
    summary = (
        f"접수완료 기준: {', '.join(day_parts) if day_parts else '확인불가'}\n"
        f"품목: {', '.join(item_parts) if item_parts else '없음'}"
    )
    return detail_lines, summary


def main() -> int:
    ap = argparse.ArgumentParser()
    today = datetime.now()
    ap.add_argument("--start", default="",
                    help="조회 시작일 YYYYMMDD. 미지정시 매칭대상 최소 주문일부터 자동")
    ap.add_argument("--end", default=today.strftime("%Y%m%d"),
                    help="조회 종료일 YYYYMMDD (기본: 오늘)")
    ap.add_argument("--write", action="store_true", help="시트에 운송장번호 기록")
    ap.add_argument("--sms", action="store_true",
                    help="운송장번호 있고 문자 미발송인 사람의 발송 후보를 텔레그램으로 확인 (--write 필요)")
    ap.add_argument("--send-now", action="store_true",
                    help="실제 문자 발송 실행 (--sms 와 함께 사용)")
    ap.add_argument("--quiet", action="store_true",
                    help="조용 모드: 신규 매칭/확인필요가 있을 때만 텔레그램 알림 (시간별 실행용)")
    args = ap.parse_args()

    if args.sms and not args.write:
        print("⚠️ --sms 는 --write 와 함께 써야 합니다 (운송장 기록 후 발송).")
        print("   미리보기만 하려면 --sms 없이 실행하세요.")
        return 1
    if args.send_now and not args.sms:
        print("⚠️ --send-now 는 --sms 와 함께 써야 합니다.")
        return 1

    global _QUIET
    _QUIET = args.quiet

    # 1. 시트 먼저 로드 (조회 시작일 계산을 위해)
    ws = eo.open_sheet()
    rows, header = load_all_sheet_rows(ws)
    print(f"[info] 시트 주문 {len(rows)}행")
    recent_orders = has_recent_orders(rows, today)

    # 2. 조회 시작일 결정
    if args.start:
        start = args.start
    else:
        # 매칭 대상(접수완료 & 운송장 없음)들의 주문일 중 가장 오래된 날짜
        cand_dates = [
            parse_date(o["timestamp"]) for o in rows
            if o["done"].strip().upper().startswith("Y")
            and not o["waybill"] and parse_date(o["timestamp"])
        ]
        if cand_dates:
            start = min(cand_dates)
            print(f"[info] 조회 시작일 자동: {start} (매칭 대상 최소 주문일)")
        else:
            # 대상 없거나 날짜 파싱 실패 → 최근 14일
            start = (today - timedelta(days=14)).strftime("%Y%m%d")
            print(f"[info] 조회 시작일 기본: {start} (최근 14일)")

    # 3. 한진 운송장 조회
    s = requests.Session()
    token = hc.get_token(s)
    waybills = hc.fetch_tracking(s, token, SENDER, start, args.end)
    print(f"[info] 한진 운송장 {len(waybills)}건 ({start}~{args.end}, 보내는분 {SENDER})")

    # 4. 매칭 (대상: 접수완료=Y로 시작 & 운송장번호 아직 없음)
    matched, unmatched, multi = [], [], []
    waiting_wbl = []   # 접수완료했지만 아직 운송장 안 나온 정상 대기 (2일 이내, 조용)
    skipped_not_done = 0
    for o in rows:
        done_y = o["done"].strip().upper().startswith("Y")  # "Y (2026-07-15)" 도 Y
        if not done_y:
            skipped_not_done += 1
            continue          # 아직 접수 안 한 사람은 대상 아님
        if o["waybill"]:
            continue          # 이미 운송장번호 있으면 건너뜀

        hits = match(o, waybills)
        if len(hits) >= 1:
            # timestamp 이후 필터 + 최신순 정렬됐으므로 첫 번째(가장 최근)를 선택.
            # 같은 사람에게 여러 번 보냈어도 이번 주문일 이후 최신 운송장으로 매칭.
            matched.append((o, hits[0]))
            if len(hits) > 1:
                multi.append((o, hits))   # 참고용 기록 (경고 표시)
        else:
            # 접수완료인데 운송장 매칭 실패.
            # 접수완료 후 2일 이내면 "아직 운송장 안 나온 정상 대기" → 조용
            # 2일 넘었으면 진짜 "확인필요" → 알림
            done_date = parse_date(o["done"])   # "Y (2026-08-15)" → 20260815
            days_since = days_since_ymd(done_date, today=today)
            if days_since is None or days_since >= SMS_WINDOW_DAYS:
                unmatched.append(o)          # 확인필요 (알림 대상)
            else:
                waiting_wbl.append(o)        # 아직 운송장 대기 (조용)

    # 4. 결과 출력
    print(f"\n=== 매칭 결과 ===")
    print(f"대상: 접수완료 & 운송장번호 없는 사람")
    print(f"매칭: {len(matched)}건")
    for o, w in matched:
        print(f"  행{o['_row']} {o['name']} ({o['zipcode']}) → {w['wblNum']} "
              f"[{w.get('wblStCd','')}] 접수 {w.get('ordDt','?')}")

    if waiting_wbl:
        print(f"\n[info] 운송장 대기 중 (접수 2일 이내, 정상): {len(waiting_wbl)}건")

    if unmatched:
        print(f"\n⚠️ 접수 2일 지났는데 운송장 없음 (확인필요): {len(unmatched)}건")
        for o in unmatched:
            print(f"  행{o['_row']} {o['name']} ({o['zipcode']}) — 조회기간·이름/우편번호 확인")

    if multi:
        print(f"\nℹ️ 복수 후보 (최신 운송장 자동 선택됨): {len(multi)}건")
        for o, hits in multi:
            picked = hits[0]["wblNum"]
            others = ", ".join(h["wblNum"] for h in hits[1:])
            print(f"  행{o['_row']} {o['name']} → 선택 {picked} (제외: {others})")
        print("  → 복수 매칭은 자동 기록 안 함. 수동 확인 필요.")

    if not args.write:
        print("\n[info] 미리보기만 했습니다. 실제 기록하려면 --write 추가")
        return 0

    # 요약 집계 (텔레그램 발송용)
    n_matched = len(matched)
    n_unmatched = len(unmatched)
    n_multi = len(multi)
    matched_text = matched_names_text(matched)

    # 5. 시트에 운송장번호 기록
    wbl_col = ensure_col(ws, header, COL_WAYBILL)
    st_col = ensure_col(ws, header, COL_STATUS)
    cells = []

    # (a) 새로 매칭된 사람: 운송장번호 + 상태 기록
    if matched:
        for o, w in matched:
            c1 = ws.cell(o["_row"], wbl_col); c1.value = w["wblNum"]
            c2 = ws.cell(o["_row"], st_col); c2.value = w.get("wblStCd", "")
            cells += [c1, c2]
            o["waybill"] = w["wblNum"]   # 이후 발송 단계에서 쓰도록 갱신
        print(f"[info] {len(matched)}건 운송장번호 기록")
    else:
        print("[info] 새로 기록할 매칭 없음")

    # (b) 이미 운송장 있는 사람: 배송상태가 바뀌었으면 갱신 (배송중→배송완료 등)
    matched_rows = {o["_row"] for o, _ in matched}
    wbl_status_now = {str(w.get("wblNum", "")): w.get("wblStCd", "") for w in waybills}
    updated = 0
    for o in rows:
        if o["_row"] in matched_rows or not o["waybill"]:
            continue
        cur = wbl_status_now.get(str(o["waybill"]))
        if cur and cur != o["status"]:
            c = ws.cell(o["_row"], st_col); c.value = cur
            cells.append(c)
            updated += 1
    if updated:
        print(f"[info] 배송상태 갱신 {updated}건")

    if cells:
        ws.update_cells(cells)

    # 6. 문자 발송 (--sms)
    if not args.sms:
        if matched:
            print("[info] 문자 발송하려면 --sms 추가")
        # 문자 없이 조회/기록만 한 경우 요약
        if n_matched or n_unmatched or n_multi:
            tg(f"🍑 운송장 조회 완료\n"
               f"신규 매칭 {n_matched}건 기록"
               + matched_text
               + (f"\n⚠️ 확인필요 {n_unmatched}건" if n_unmatched else "")
               + (f"\n⚠️ 복수매칭 {n_multi}건" if n_multi else ""),
               important=True)
        else:
            if recent_orders:
                tg("🍑 운송장 조회 완료 — 매칭할 게 없어요", important=False)
            else:
                print("[info] 최근 3일 주문이 없어 빈 매칭 결과 알림은 보내지 않습니다.")
        return 0

    # 발송 대상: 접수완료 후 2일 이내 + (배송중/배송완료) + 문자 미발송
    #   상태는 한진 조회결과(waybills)에서 운송장번호로 찾는다.
    #   출고지시 상태(아직 배송 안 나감)와 오래된 미발송 건은 제외.
    wbl_status = {str(w.get("wblNum", "")): w.get("wblStCd", "") for w in waybills}

    # (a) 방금 매칭된 사람 + (b) 기존에 운송장 있는데 문자 안 보낸 사람 을 합쳐서
    #     각각 현재 배송상태를 확인
    candidates = []   # (row, name, phone, waybill)
    seen = set()
    for o, w in matched:
        candidates.append((o["_row"], o["name"], o["phone"], str(w["wblNum"])))
        seen.add(o["_row"])
    for o in rows:
        if o["_row"] in seen:
            continue
        if (
            o["waybill"]
            and not o["sms"].upper().startswith("Y")
            and done_within_sms_window(o["done"], today=today)
        ):
            candidates.append((o["_row"], o["name"], o["phone"], str(o["waybill"])))

    order_map = row_by_index(rows)
    to_send, not_yet, expired = [], [], []
    for row, name, phone, wbl in candidates:
        status = wbl_status.get(wbl, "?")
        order = order_map.get(int(row))
        done_recent = bool(order and done_within_sms_window(order["done"], today=today))
        if done_recent and status in SEND_STATUSES:
            to_send.append({"row": row, "name": name, "phone": phone,
                            "waybill": wbl, "status": status})
        elif not done_recent:
            expired.append((row, name, status))
        else:
            not_yet.append((row, name, status))

    if not_yet:
        print(f"\n[info] 아직 배송 전이라 대기 {len(not_yet)}건:")
        for row, name, st in not_yet:
            print(f"  행{row} {name} — 상태 '{st}'")

    if expired:
        print(f"\n[info] 접수완료 {SMS_WINDOW_DAYS}일 지나 문자 발송 제외 {len(expired)}건:")
        for row, name, st in expired:
            print(f"  행{row} {name} — 상태 '{st}'")

    if not to_send:
        print(f"[info] 발송할 대상이 없습니다 (접수완료 {SMS_WINDOW_DAYS}일 이내 & 배송중/배송완료 & 문자 미발송).")
        if n_matched or n_unmatched or n_multi:
            tg(f"🍑 운송장 조회 완료\n"
               f"신규 매칭 {n_matched}건 기록"
               + matched_text
               + "\n문자 발송 0건"
               + (f"\n배송 대기 {len(not_yet)}건" if not_yet else "")
               + (f"\n문자 제외 {len(expired)}건" if expired else "")
               + (f"\n⚠️ 확인필요 {n_unmatched}건" if n_unmatched else "")
               + (f"\n⚠️ 복수매칭 {n_multi}건" if n_multi else ""),
               important=True)
        elif not_yet:
            # 신규 매칭은 없고 배송 대기만 있음 → 조용
            tg(f"🍑 운송장 조회 완료\n배송 대기 {len(not_yet)}건", important=False)
        elif expired:
            tg(f"🍑 운송장 조회 완료\n문자 제외 {len(expired)}건", important=False)
        else:
            if recent_orders:
                tg("🍑 운송장 조회 완료 — 매칭할 게 없어요", important=False)
            else:
                print("[info] 최근 3일 주문이 없어 빈 매칭 결과 알림은 보내지 않습니다.")
        return 0

    print(f"\n=== 문자 발송 대상 {len(to_send)}건 (접수완료 {SMS_WINDOW_DAYS}일 이내 / 배송중·배송완료) ===")
    for t in to_send:
        print(f"  행{t['row']} {t['name']} / {t['phone']} / {t['waybill']}")

    detail_lines, sms_summary = summarize_sms_candidates(to_send, order_map, today)
    approval_msg = (
        f"🍑 배송안내 발송 확인 필요\n"
        f"{len(to_send)}건이 발송 후보입니다.\n"
        f"{sms_summary}\n"
        "배송중 메시지를 보낼까요?\n"
        "원하시면 '문자 보내'라고 답해주세요."
    )

    if not args.send_now:
        tg(approval_msg, important=True)
        print("[info] 승인 요청만 보냈습니다. 실제 발송은 --send-now로 실행하세요.")
        for line in detail_lines:
            print(line)
        return 0

    sms_col = ensure_col(ws, header, COL_SMS)
    from datetime import datetime as _dt
    today = _dt.now().strftime("%Y-%m-%d")

    ok_cnt = 0
    for t in to_send:
        res = ss.send_waybill_sms(t["phone"], t["waybill"])
        mark = "✅" if res.ok else "❌"
        print(f"  {mark} {t['name']} ({res.to}) — {res.detail}")
        if res.ok:
            ok_cnt += 1
            # 보내자마자 즉시 시트에 체크 → 재시도해도 중복 발송 안 됨
            try:
                ws.update_cell(t["row"], sms_col, f"Y ({today})")
            except Exception as e:  # noqa: BLE001
                print(f"    [warn] 문자발송 체크 실패 (문자는 나감): {e}")
    print(f"\n[info] 문자 발송 완료: {ok_cnt}/{len(to_send)}건")

    tg(f"🍑 운송장 조회·발송 완료\n"
       f"신규 매칭 {n_matched}건 기록"
       + matched_text
       + f"\n문자 발송 {ok_cnt}/{len(to_send)}건"
       + f"\n{sms_summary}"
       + (f"\n배송 대기 {len(not_yet)}건" if not_yet else "")
       + (f"\n⚠️ 확인필요 {n_unmatched}건" if n_unmatched else "")
       + (f"\n⚠️ 복수매칭 {n_multi}건" if n_multi else ""))
    return 0


def _is_temporary(e: Exception) -> bool:
    """503 등 일시적 오류인지 판별 (재시도 대상)."""
    msg = str(e).lower()
    return any(k in msg for k in ["503", "unavailable", "500", "502", "504",
                                  "deadline", "timeout", "temporarily"])


if __name__ == "__main__":
    import time as _time

    RETRY_WAIT = 600   # 10분
    MAX_TRIES = 3

    for attempt in range(1, MAX_TRIES + 1):
        try:
            sys.exit(main())
        except SystemExit:
            raise
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()

            if _is_temporary(e) and attempt < MAX_TRIES:
                wait_min = RETRY_WAIT // 60
                print(f"[warn] 일시 오류 (시도 {attempt}/{MAX_TRIES}). "
                      f"{wait_min}분 후 재시도합니다.")
                _time.sleep(RETRY_WAIT)
                continue

            # 재시도 대상 아니거나 마지막 시도 실패
            tg(f"❌ 운송장 자동화 실패\n{type(e).__name__}: {e}")
            sys.exit(1)
