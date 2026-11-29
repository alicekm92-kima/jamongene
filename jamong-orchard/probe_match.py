#!/usr/bin/env python3
"""
운송장 매칭이 왜 되고 안 되는지 진단한다.
시트 주문 각각에 대해, 우편번호가 같은 한진 건이 있는지 / 이름이 왜 안 맞는지 보여준다.

    python probe_match.py --start 20260708 --end 20260715
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timedelta
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import hanjin_client as hc      # noqa: E402
import export_orders as eo      # noqa: E402
import fetch_waybills as fw     # noqa: E402

SENDER = "현광숙"


def main() -> int:
    ap = argparse.ArgumentParser()
    today = datetime.now()
    ap.add_argument("--start", default=(today - timedelta(days=14)).strftime("%Y%m%d"))
    ap.add_argument("--end", default=today.strftime("%Y%m%d"))
    args = ap.parse_args()

    s = requests.Session()
    token = hc.get_token(s)
    waybills = hc.fetch_tracking(s, token, SENDER, args.start, args.end)
    print(f"[info] 한진 운송장 {len(waybills)}건 ({args.start}~{args.end})\n")

    # 한진 우편번호 → 행 목록
    ws = eo.open_sheet()
    rows, _ = fw.load_all_sheet_rows(ws)

    # 접수완료 & 운송장 없는 사람만 진단
    targets = [o for o in rows
               if o["done"].upper().startswith("Y") and not o["waybill"]]
    print(f"[info] 진단 대상 {len(targets)}건 (접수완료 & 운송장 미기록)\n")

    for o in targets:
        o_zip = fw.norm_zip(o["zipcode"])
        o_name = o["name"]

        # 우편번호가 같은 한진 건들
        same_zip = [w for w in waybills if fw.norm_zip(w.get("rcvrZip", "")) == o_zip]

        print(f"● 시트: {o_name} / 우편번호 {o['zipcode']} (행{o['_row']})")
        if not same_zip:
            print(f"    ✗ 우편번호 {o_zip} 인 한진 건 없음 → 조회기간 밖이거나 우편번호 불일치")
            # 이름이 같은 건이라도 있는지 참고로 보여줌
            same_name = [w for w in waybills
                         if o_name.startswith(fw.name_prefix(w.get("rcvrNm", "")))
                         and fw.name_prefix(w.get("rcvrNm", ""))]
            for w in same_name[:3]:
                print(f"      (참고) 이름은 비슷: {w.get('rcvrNm')} / 우편 {w.get('rcvrZip')} / {w.get('wblNum')}")
        else:
            for w in same_zip:
                pfx = fw.name_prefix(w.get("rcvrNm", ""))
                name_ok = pfx and o_name.startswith(pfx)
                mark = "✓ 매칭" if name_ok else "✗ 이름불일치"
                print(f"    {mark}: 한진 '{w.get('rcvrNm')}' (앞글자 '{pfx}') "
                      f"vs 시트 '{o_name}' / {w.get('wblNum')} [{w.get('wblStCd')}]")
        print()

    return 0


if __name__ == "__main__":
    sys.exit(main())