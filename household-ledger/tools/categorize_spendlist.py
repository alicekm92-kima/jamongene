#!/usr/bin/env python3
"""카드 사용내역에 가계부 카테고리 자동 입력

규칙은 아래 RULES 표에서 위→아래 순서로 검사하고, 처음 맞는 규칙 하나만 적용합니다.
  mode     "포함"   : 가맹점에 단어가 들어 있으면 (공백·대소문자 무시)
           "일치"   : 가맹점 이름이 정확히 같으면 (공백·대소문자 무시)
  no_memo  True     : BuBoo메모가 비어 있을 때만 적용 (메모가 있으면 카테고리를 비워 둠)
  금액     (하한, 상한): 카드금액(절댓값)이 하한 이상·상한 미만일 때만 적용, None은 제한 없음
           예) 같은 가맹점을 5,000원 미만/이상으로 나누려면 규칙 두 줄을 연달아 둠

기존 카테고리가 있는 행은 건드리지 않습니다 (--overwrite 로 덮어쓰기).
match_spendlist.py 로 메모를 채운 다음에 실행하세요. (같은 폴더에 match_spendlist.py 필요)

사용법
  python3 categorize_spendlist.py spendlist_매칭.xlsx
  python3 categorize_spendlist.py spendlist.xlsx --inplace
  python3 categorize_spendlist.py spendlist.csv --cat-col 분류
"""
import argparse
import shutil
import sys
from collections import Counter
from pathlib import Path

from match_spendlist import CardTable, is_blank, norm, parse_amount

# (mode, 단어들, 카테고리, 메모 없을 때만[, 기존 카테고리도 덮어쓰기[, (금액 하한, 상한)]])
RULES = [
    ("포함", ["주유"], "주유", False),
    ("포함", ["튼튼영어", "짐보리", "GYMBOREE"], "교육", False),
    ("포함", ["진에어", "JINAIR", "JIN AIR", "마이리얼트립", "MYREALTRIP", "에어비앤비", "AIRBNB",
             "부킹닷컴", "BOOKING.COM"], "여행", False),  # 카드엔 영문 표기로 찍히기도 함
    ("일치", ["지에스 더 프레시 미래점", "지에스24 분당샛별마을점", "지에스25 분당샛별마을점", "투토"], "생필품", True),
    ("포함", ["파리바게트분당건영", "파리바게뜨분당건영"], "생필품", False),  # '파리바게뜨 분당건영점'도 포함
    ("포함", ["금릉"], "식재료", False),
    ("포함", ["약국", "병원", "의원"], "의료비", False),
    ("포함", ["컬리"], "식재료", False),
    ("일치", ["리안베이커리(주)", "리안베이커리"], "생필품", False),
    ("포함", ["쿠팡이츠"], "식비", False, True),  # 카드엔 '쿠팡이츠-쿠팡이츠', 메모·기존 카테고리 무관 식비
    ("포함", ["삼성전자 평택 사무3동"], "용돈", False),  # 사무3동점, (주)메가, 2층 복합매장
    ("일치", ["평택 P3 피트니스"], "운동비", False),
    ("일치", ["씨제이제일제당(주)"], "식재료", False),
    ("포함", ["컴포즈"], "용돈", False),
    ("포함", ["버스", "터널", "도로"], "교통", False),
    ("포함", ["휴게소"], "문화비", False),
    ("포함", ["ANTHROPIC", "CLAUDE.AI"], "구독", False),  # 카드엔 'ANTHROPIC* CLAUDE' 식으로 찍혀 포함으로 둠
    ("일치", ["파스쿠찌 센트로 율동공원점"], "생필품", False),
    ("포함", ["이마트"], "식재료", False),
    ("포함", ["CHATGPT"], "구독", False),
    ("포함", ["와우멤버십"], "구독", False),  # 쿠팡 와우 멤버십 (공백 무시)    # 'OPENAI *CHATGPT SUBSCR' 등
    ("포함", ["홈플러스익스프레스"], "식재료", False),  # '... 분당점' 등 지점명 붙음
    ("포함", ["퐁퐁플라워"], "아기", False),
    ("포함", ["우아한형제들"], "식비", False),  # 카드엔 '(주)우아한형제들-주식회사우아한형제들'
    ("포함", ["KT통신요금"], "공과금", False),  # 'KT통신요금자동납부', 신한 '11월**27-9947KT통신요금'
    ("포함", ["보나비"], "용돈", False, False, (None, 5000)),  # (주)보나비: 5,000원 미만 용돈
    ("포함", ["보나비"], "생필품", False, False, (5000, None)),  # 5,000원 이상 생필품
]

_COMPILED = [(r[0], [norm(w).lower() for w in r[1]], r[2], r[3], r[4] if len(r) > 4 else False,
              r[5] if len(r) > 5 else (None, None))
             for r in RULES]


def _in_range(amount, rng):
    lo, hi = rng
    if lo is None and hi is None:
        return True
    if amount is None:
        return False
    a = abs(amount)
    return (lo is None or a >= lo) and (hi is None or a < hi)


def find_rule(merchant: str, amount=None):
    m = norm(merchant).lower()
    if not m:
        return None
    for mode, keys, cat, no_memo, force, rng in _COMPILED:
        hit = any(k in m for k in keys) if mode == "포함" else m in keys
        if hit and _in_range(amount, rng):
            return cat, no_memo, force
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("spendlist", help="카드 사용내역 파일 (xlsx/csv)")
    ap.add_argument("--inplace", action="store_true", help="원본을 덮어씀 (.bak 백업 생성)")
    ap.add_argument("--out", help="결과 파일 경로")
    ap.add_argument("--overwrite", action="store_true", help="기존 카테고리도 규칙대로 덮어씀")
    ap.add_argument("--dry-run", action="store_true", help="파일은 저장하지 않고 결과만 출력")
    ap.add_argument("--sheet")
    ap.add_argument("--cat-col", default="카테고리")
    ap.add_argument("--date-col", default="이용일자")
    ap.add_argument("--merchant-col", default="가맹점")
    ap.add_argument("--amount-col", default="카드금액")
    ap.add_argument("--memo-col", default="BuBoo메모")
    args = ap.parse_args()

    src = Path(args.spendlist).expanduser()
    if not src.exists():
        sys.exit(f"파일이 없습니다: {src}")

    table = CardTable(src, args)
    cat_idx = table.ensure_col(args.cat_col)

    stats, by_cat, unmatched = Counter(), Counter(), Counter()
    for row in table.rows:
        merchant = table.get(row, "merchant")
        if is_blank(merchant):
            continue
        rule = find_rule(merchant, parse_amount(table.get(row, "amount")))
        if not rule:
            unmatched[str(merchant).strip()] += 1
            stats["규칙 없음"] += 1
            continue
        cat, no_memo, force = rule
        current = table.get_idx(row, cat_idx)
        if not is_blank(current) and not (args.overwrite or force):
            stats["기존 카테고리 유지"] += 1
            continue
        if no_memo and not is_blank(table.get(row, "memo")):
            stats["메모 있어 건너뜀"] += 1
            continue
        table.set_idx(row, cat_idx, cat)
        stats["입력"] += 1
        by_cat[cat] += 1

    print(f"카테고리 입력 {stats['입력']}건 · " + " · ".join(f"{k} {v}건" for k, v in stats.items() if k != "입력"))
    for cat, n in by_cat.most_common():
        print(f"  {cat}: {n}")
    if unmatched:
        print("\n규칙 없는 가맹점 (많은 순, 상위 20개):")
        for name, n in unmatched.most_common(20):
            print(f"  {n:>3}  {name}")

    if args.dry_run:
        return
    if args.inplace:
        shutil.copy2(src, src.with_name(src.name + ".bak"))
        out = src
    else:
        out = Path(args.out).expanduser() if args.out else src.with_name(f"{src.stem}_분류{src.suffix}")
    table.save(out)
    print(f"\n결과: {out}")


if __name__ == "__main__":
    main()
