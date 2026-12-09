#!/usr/bin/env python3
"""카드 사용내역(merge_spendlist 결과)에 쿠팡·네이버페이 상세를 BuBoo메모로 채워 넣기

매칭 기준: 이용일자 + 가맹점(포함 검색) + 카드금액
  - 네이버페이: 가맹점에 '네이버페이' 또는 '네이버파이낸셜' 포함
  - 쿠팡:       가맹점에 '쿠팡' 또는 '쿠페이' 포함
  - BuBoo메모가 이미 있는 행은 절대 덮어쓰지 않음

매칭 순서 (앞 단계에서 쓰인 내역은 다시 쓰지 않음)
  1) 같은 날짜 + 같은 금액 1건
  2) [쿠팡] 같은 날짜 상품 여러 개의 합 = 카드금액 (한 주문에 여러 상품) — 조합이 하나일 때만
  3) ±N일(기본 1일) 이내 + 같은 금액 1건 — 가장 가까운 날짜 우선
  4) [쿠팡] 추정 — 그날 남은 카드 행이 하나이고 남은 상품 합계가 카드금액의 70~130%면
     그날 상품 전부를 '(추정) …'으로 기록 (쿠폰·배송비·수량 차이 대응, --no-estimate 로 끄기)
  5) [네이버] 배송비 추정 — 결제내역 목록 금액엔 배송비가 빠져 있으므로, 남은 카드 행에 대해
     결제금액 + 배송비(기본 3,000/3,500/4,000원) = 카드금액인 결제를 같은 날(없으면 ±N일)에서 찾아
     후보가 하나일 때만 '(배송비 +3,000) …'으로 기록 (--ship-fees 로 금액 변경, --ship-fees '' 로 끄기)
  --placeholder '쿠팡(쿠페이)' : 이 문구만 적힌 메모는 빈 메모로 보고 채움
  네이버 전체취소(취소완료·결제취소 등)도 매칭하되 정상 결제보다 후순위. 취소 건과 매칭된 카드 행은
  삭제하고 '삭제_네이버취소' 시트에 보관 (부분취소는 결제가 남아 있으므로 일반 결제로 취급)
  쿠팡 [반품…] 상품은 반품상품 할인 구매이므로 일반 결제
  메모가 '쿠팡(쿠페이)'만 적힌 행은 빈 메모로 보고 채움 (--placeholder 로 변경)
  메모 없이 남은 네이버 행은 '검토_네이버포인트' 시트에 같은 날 결제 후보를 나열 (포인트 혼합결제 검토용)
  쿠팡이츠는 쿠팡 주문목록에 없으므로 매칭 대상에서 제외
  CSV는 UTF-8 / CP949(엑셀 저장) 모두 읽음

사용법
  python3 match_spendlist.py spendlist.xlsx
  python3 match_spendlist.py spendlist.csv --coupang 쿠팡주문_*.csv --naver 네이버페이_*.csv
  python3 match_spendlist.py spendlist.xlsx --inplace        # 원본 덮어쓰기(.bak 백업)

  --coupang / --naver 를 생략하면 COUPANG_OUT, NAVERPAY_OUT 폴더
  (기본 ~/Documents/coupang_orders, ~/Documents/naverpay_orders)의 CSV를 모두 사용합니다.

결과
  <원본>_매칭.xlsx(.csv) 와 <결과파일>_리포트.csv (행별 결과 + 쓰이지 않은 쿠팡/네이버 내역)
  (--inplace면 결과파일 = 원본이므로 <원본>_리포트.csv)
"""
import argparse
import csv
import datetime as dt
import glob
import itertools
import os
import re
import shutil
import sys
from collections import Counter
from pathlib import Path

RULES = {
    "naver": ("네이버페이", "네이버파이낸셜"),
    "coupang": ("쿠팡", "쿠페이"),
}
EXCLUDE = {
    "coupang": ("쿠팡이츠",),  # 배달 주문은 쿠팡 주문목록에 없음
}
LABEL = {"naver": "네이버페이", "coupang": "쿠팡"}
CANCEL_WORDS = ("취소", "환불", "반품")  # 네이버 상태값 (부분취소는 결제가 남아 있으므로 제외)
MAX_COMBO_POOL = 16
ESTIMATE_RATIO = (0.7, 1.3)  # 추정 매칭: 같은 날 남은 쿠팡 상품 합계가 카드금액의 70~130%일 때  # 같은 날 쿠팡 상품이 이보다 많으면 조합 매칭 생략
MEMO_SEP = " / "
SHIP_FEES = (3000, 3500, 4000)  # 네이버 배송비 추정에 붙여 볼 금액


# ---------- 값 파싱 ----------
def norm(s) -> str:
    return re.sub(r"\s+", "", str(s if s is not None else ""))


def is_blank(v) -> bool:
    if v is None:
        return True
    if isinstance(v, float) and v != v:  # NaN
        return True
    return str(v).strip() in ("", "nan", "None")


def parse_date(v):
    if is_blank(v):
        return None
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    if isinstance(v, (int, float)):
        iv = int(v)
        if 19000101 <= iv <= 29991231:
            return _mk(iv // 10000, iv // 100 % 100, iv % 100)
        if 20000 < iv < 80000:  # 엑셀 일련번호
            return dt.date(1899, 12, 30) + dt.timedelta(days=iv)
        return None
    s = str(v).strip()
    m = re.match(r"^(\d{4})(\d{2})(\d{2})", s)
    if m:
        return _mk(*m.groups())
    m = re.search(r"(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})", s)
    if m:
        return _mk(*m.groups())
    m = re.match(r"^(\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})", s)
    if m:
        return _mk("20" + m.group(1), m.group(2), m.group(3))
    return None


def _mk(y, m, d):
    try:
        return dt.date(int(y), int(m), int(d))
    except ValueError:
        return None


def parse_amount(v):
    if is_blank(v):
        return None
    if isinstance(v, (int, float)):
        return int(round(v))
    s = str(v).strip()
    neg = s.startswith("-") or (s.startswith("(") and s.endswith(")"))
    digits = re.sub(r"[^\d]", "", s)
    if not digits:
        return None
    n = int(digits)
    return -n if neg else n


# ---------- 카드 내역 파일 (xlsx / csv) ----------
class CardTable:
    def __init__(self, path: Path, args):
        self.path = path
        self.ext = path.suffix.lower()
        self.want = {
            "date": norm(args.date_col),
            "merchant": norm(args.merchant_col),
            "amount": norm(args.amount_col),
        }
        self.memo_name = args.memo_col
        if self.ext in (".xlsx", ".xlsm"):
            self._load_xlsx(args.sheet)
        elif self.ext == ".csv":
            self._load_csv()
        else:
            sys.exit(f"지원하지 않는 형식입니다: {self.ext} (xlsx 또는 csv)")

    def _find_header(self, rows):
        for i, row in enumerate(rows[:20]):
            names = [norm(c) for c in row]
            if all(w in names for w in self.want.values()):
                cols = {k: names.index(w) for k, w in self.want.items()}
                return i, cols
        sys.exit(f"헤더({', '.join(self.want.values())})를 찾지 못했습니다. --date-col 등으로 컬럼명을 지정하세요.")

    def ensure_col(self, name) -> int:
        """헤더에서 컬럼 위치를 찾고, 없으면 맨 끝에 새로 만든다 (0부터 시작하는 인덱스)"""
        key = norm(name).lower()
        for j, v in enumerate(self.header):
            if norm(v).lower() == key:
                return j
        j = len(self.header)
        self.header.append(name)
        if self.ext == ".csv":
            for r in self.grid:
                r.extend([""] * (j + 1 - len(r)))
            self.grid[self.h][j] = name
        else:
            self.ws.cell(row=self.h + 1, column=j + 1, value=name)
        return j

    def get_idx(self, row, idx):
        vals = row[1]
        return vals[idx] if idx < len(vals) else None

    def set_idx(self, row, idx, value):
        rownum, vals = row
        if self.ext == ".csv":
            vals.extend([""] * (idx + 1 - len(vals)))
            vals[idx] = value
        else:
            self.ws.cell(row=rownum, column=idx + 1, value=value)
            if idx < len(vals):
                vals[idx] = value

    def _load_xlsx(self, sheet):
        import openpyxl
        self.wb = openpyxl.load_workbook(self.path)
        self.ws = self.wb[sheet] if sheet else self.wb.active
        grid = [[c.value for c in r] for r in self.ws.iter_rows()]
        self.h, self.cols = self._find_header(grid)
        hdr = list(grid[self.h])
        while hdr and is_blank(hdr[-1]):
            hdr.pop()
        self.header = hdr
        self.memo = self.ensure_col(self.memo_name)
        self.rows = [(i + 1, grid[i]) for i in range(self.h + 1, len(grid))]  # (엑셀 행번호, 값)

    def _load_csv(self):
        raw = self.path.read_bytes()
        for enc in ("utf-8-sig", "cp949"):
            try:
                text = raw.decode(enc)
                self.enc = enc
                break
            except UnicodeDecodeError:
                continue
        else:
            sys.exit("CSV 인코딩을 읽지 못했습니다.")
        self.grid = list(csv.reader(text.splitlines()))
        self.h, self.cols = self._find_header(self.grid)
        width = max(len(r) for r in self.grid)
        for r in self.grid:
            r.extend([""] * (width - len(r)))
        hdr = list(self.grid[self.h])
        while hdr and is_blank(hdr[-1]):
            hdr.pop()
        self.header = hdr
        self.memo = self.ensure_col(self.memo_name)
        self.rows = [(i + 1, self.grid[i]) for i in range(self.h + 1, len(self.grid))]

    def get(self, row, key):
        return self.get_idx(row, self.memo if key == "memo" else self.cols[key])

    def set_memo(self, row, text):
        self.set_idx(row, self.memo, text)

    def add_sheet(self, title, header, rows):
        """xlsx면 검토용 시트를 새로 만든다 (같은 이름 시트는 교체). csv는 main에서 별도 파일로 저장."""
        if self.ext == ".csv":
            return
        from openpyxl.styles import Font, PatternFill
        if title in self.wb.sheetnames:
            del self.wb[title]
        ws = self.wb.create_sheet(title)
        ws.append(header)
        for c in ws[1]:
            c.font = Font(bold=True)
        fill = PatternFill("solid", fgColor="F2F2F2")
        prev, shade = None, False
        for r in rows:
            ws.append(r)
            if r[0] != prev:
                shade, prev = not shade, r[0]
            if shade:
                for c in ws[ws.max_row]:
                    c.fill = fill
        widths = {"가맹점": 22, "결제처·상품명": 48, "판단": 30}
        for i, h in enumerate(header, 1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = widths.get(h, 12)
        ws.freeze_panes = "A2"

    def delete_rows(self, rows, keep_sheet):
        """행을 지우고, 지운 행은 keep_sheet(엑셀) 또는 별도 CSV로 보관"""
        if not rows:
            return 0
        header = list(self.header)
        kept = [list(r[1])[:len(header)] for r in sorted(rows, key=lambda r: r[0])]
        if self.ext == ".csv":
            ids = {id(r[1]) for r in rows}
            self.grid = [g for g in self.grid if id(g) not in ids]
            self.deleted_rows = [header] + kept
        else:
            if keep_sheet in self.wb.sheetnames:
                del self.wb[keep_sheet]
            ws = self.wb.create_sheet(keep_sheet)
            ws.append(header)
            for r in kept:
                ws.append(r)
            for rownum in sorted((r[0] for r in rows), reverse=True):
                self.ws.delete_rows(rownum)
        deleted = {id(r) for r in rows}
        self.rows = [r for r in self.rows if id(r) not in deleted]
        return len(rows)

    def save(self, out: Path):
        if self.ext == ".csv":
            with out.open("w", newline="", encoding=self.enc) as f:
                csv.writer(f).writerows(self.grid)
        else:
            self.wb.save(out)


# ---------- 쿠팡/네이버 내역 ----------
def load_source(paths, kind):
    per_file = []
    for p in paths:
        cnt = Counter()
        with open(p, encoding=detect_encoding(p), newline="") as f:
            for r in csv.DictReader(f):
                if kind == "coupang":
                    date, name, amt, status = r.get("주문일"), r.get("상품명"), r.get("표시금액"), ""
                else:
                    date, name, amt, status = r.get("결제일시"), r.get("결제처·상품명"), r.get("금액"), r.get("상태") or ""
                d, a = parse_date(date), parse_amount(amt)
                if d is None or a is None or not (name or "").strip():
                    continue
                cnt[(d, name.strip(), a, status.strip(), (date or "").strip())] += 1
        per_file.append(cnt)
    # 같은 월 파일을 여러 번 받아도 중복되지 않게: 파일별 개수 중 최댓값만 채택
    merged = Counter()
    for cnt in per_file:
        for k, v in cnt.items():
            merged[k] = max(merged[k], v)
    items = []
    for (d, name, a, status, when), n in sorted(merged.items(), key=lambda x: (x[0][4], x[0][1])):
        for _ in range(n):
            it = {"kind": kind, "date": d, "when": when, "name": name, "amount": abs(a),
                  "status": status, "used": False, "cancel": False}
            # 네이버 전체취소도 매칭 후보로 두되(정상 결제보다 후순위), 매칭되면 그 카드 행을 삭제한다
            it["cancel"] = is_cancelled(kind, status)
            items.append(it)
    return items


def is_cancelled(kind, status):
    # 쿠팡 [반품…] 상품은 카드에 결제로 찍히고 환불은 따로 처리되므로 일반 결제로 취급
    if kind == "coupang":
        return False
    return "부분" not in status and any(w in status for w in CANCEL_WORDS)


def detect_encoding(path):
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            raw.decode(enc)
            return enc
        except UnicodeDecodeError:
            continue
    return "utf-8-sig"


def resolve_paths(patterns, env, default_dir):
    if patterns:
        out = []
        for p in patterns:
            out.extend(glob.glob(os.path.expanduser(p)) or ([p] if Path(p).exists() else []))
        return sorted(set(out))
    folder = Path(os.environ.get(env, default_dir)).expanduser()
    return sorted(str(p) for p in folder.glob("*.csv"))


# ---------- 매칭 ----------
def classify(merchant):
    m = norm(merchant)
    for kind, words in RULES.items():
        if any(w in m for w in words) and not any(x in m for x in EXCLUDE.get(kind, ())):
            return kind
    return None


def eligible(item, card_amount):
    return not item["used"] and item["amount"] == abs(card_amount)


def by_priority(pool, card):
    """정상 결제 먼저, 날짜가 가까운 것 먼저"""
    return sorted(pool, key=lambda it: (it["cancel"], abs((it["date"] - card["date"]).days)))


def run_matching(table, items_by_kind, tol, placeholders=(), estimate=True, ship_fees=SHIP_FEES):
    ph = {norm(p).lower() for p in placeholders}
    cards = []
    for row in table.rows:
        kind = classify(table.get(row, "merchant"))
        if not kind:
            continue
        d = parse_date(table.get(row, "date"))
        a = parse_amount(table.get(row, "amount"))
        cards.append({
            "row": row, "kind": kind, "date": d, "amount": a,
            "has_memo": not is_blank(table.get(row, "memo"))
                        and norm(table.get(row, "memo")).lower() not in ph,
            "result": None, "items": [],
        })

    def assign(c, picked, result):
        for it in picked:
            it["used"] = True
        c["items"], c["result"] = picked, result

    pending = [c for c in cards if c["date"] and c["amount"]]
    for c in cards:
        if c not in pending:
            c["result"] = "날짜/금액 읽기 실패"

    # 1) 같은 날짜 + 같은 금액 1건 (기존 메모 행도 내역을 선점해 다른 행에 잘못 붙지 않게)
    for c in pending:
        pool = [it for it in items_by_kind[c["kind"]] if it["date"] == c["date"] and eligible(it, c["amount"])]
        if pool:
            assign(c, [by_priority(pool, c)[0]], "매칭")

    # 2) 쿠팡: 같은 날짜 상품 조합의 합
    for c in pending:
        if c["result"] or c["kind"] != "coupang" or c["amount"] <= 0:
            continue
        pool = [it for it in items_by_kind["coupang"]
                if not it["used"] and not it["cancel"] and it["date"] == c["date"]]
        if len(pool) < 2:
            continue
        if len(pool) > MAX_COMBO_POOL:
            c["result"] = f"조합 생략(같은 날 {len(pool)}건)"
            continue
        found = [combo for r in range(2, len(pool) + 1)
                 for combo in itertools.combinations(pool, r)
                 if sum(it["amount"] for it in combo) == c["amount"]]
        if len(found) == 1:
            assign(c, list(found[0]), "조합 매칭")
        elif len(found) > 1:
            c["result"] = f"조합 모호({len(found)}가지)"

    # 3) ±tol일 + 같은 금액 1건
    if tol > 0:
        for c in pending:
            if c["result"] and not c["result"].startswith("조합"):
                continue
            if c["items"]:
                continue
            pool = [it for it in items_by_kind[c["kind"]]
                    if eligible(it, c["amount"]) and 0 < abs((it["date"] - c["date"]).days) <= tol]
            if pool:
                assign(c, [by_priority(pool, c)[0]], f"±{tol}일 매칭")

    # 4) [쿠팡] 추정: 그날 남은 상품 전부를, 그날 남은 카드 행이 하나뿐이고 합계가 비슷할 때 '(추정)'으로 붙임
    if estimate:
        open_cards = [c for c in pending if c["kind"] == "coupang" and not c["items"] and c["amount"] > 0]
        for c in open_cards:
            same_day = [o for o in open_cards if o["date"] == c["date"] and not o["items"]]
            if len(same_day) != 1:
                continue
            pool = [it for it in items_by_kind["coupang"]
                    if not it["used"] and not it["cancel"] and it["date"] == c["date"]]
            total = sum(it["amount"] for it in pool)
            if pool and ESTIMATE_RATIO[0] <= total / c["amount"] <= ESTIMATE_RATIO[1]:
                assign(c, pool, f"추정(상품합계 {total:,})")
                c["estimate"] = True

    # 5) [네이버] 배송비 추정: 목록 금액 + 배송비 = 카드금액, 후보가 하나일 때만
    if ship_fees:
        for c in pending:
            if c["kind"] != "naver" or c["items"] or c["amount"] <= 0:
                continue
            cands = [(it, c["amount"] - it["amount"]) for it in items_by_kind["naver"]
                     if not it["used"] and not it["cancel"] and c["amount"] - it["amount"] in ship_fees
                     and abs((it["date"] - c["date"]).days) <= tol]
            same_day = [x for x in cands if x[0]["date"] == c["date"]]
            cands = same_day or cands
            if len(cands) == 1:
                it, fee = cands[0]
                assign(c, [it], f"배송비 추정(+{fee:,})")
                c["shipfee"] = fee
            elif cands:
                c["result"] = f"배송비 후보 모호({len(cands)}건)"

    # 메모 기록 (기존 메모는 유지) · 네이버 전체취소와 매칭된 행은 삭제 대상
    written = 0
    for c in cards:
        if not c["items"]:
            c["result"] = c["result"] or "미매칭"
            continue
        if all(it["cancel"] for it in c["items"]):
            if c["has_memo"]:
                c["result"] = "취소 건과 일치 (메모 있어 유지)"
            else:
                c["result"] = "네이버 취소 → 행 삭제"
                c["delete"] = True
            continue
        if c["has_memo"]:
            c["result"] = "기존 메모 유지"
            continue
        memo = MEMO_SEP.join(it["name"] for it in c["items"])
        if c.get("estimate"):
            memo = f"(추정) {memo}"
        elif c.get("shipfee"):
            memo = f"(배송비 +{c['shipfee']:,}) {memo}"
        table.set_memo(c["row"], f"[취소] {memo}" if c["amount"] < 0 else memo)
        written += 1
    return cards, written


REVIEW_SHEET = "검토_네이버포인트"
DELETED_SHEET = "삭제_네이버취소"
REVIEW_HEADER = ["카드행", "이용일자", "가맹점", "카드금액", "후보", "결제일시", "결제처·상품명",
                 "결제금액", "차액(포인트 추정)", "상태", "판단"]


def build_review(table, cards, np_items, days):
    """메모 없이 남은 네이버페이 카드 행마다, 같은 날(±days) 결제내역 중
    결제금액 > 카드금액 인 건(= 포인트를 함께 쓴 것으로 보이는 건)을 차액이 작은 순으로 나열"""
    # 카드내역 어디서든(가맹점 무관) ±1일·같은 금액으로 찍힌 결제는 이미 짝이 있는 것으로 보고 후보에서 뺀다
    paid = set()
    for row in table.rows:
        d, a = parse_date(table.get(row, "date")), parse_amount(table.get(row, "amount"))
        if d and a:
            for k in (-1, 0, 1):
                paid.add((d + dt.timedelta(days=k), abs(a)))
    rows = []
    for c in cards:
        if c["kind"] != "naver" or c["items"] or c["has_memo"] or not c["date"] or not c["amount"] or c["amount"] < 0:
            continue
        head = [c["row"][0], str(c["date"]), table.get(c["row"], "merchant"), c["amount"]]
        cands = []
        for it in np_items:
            gap = abs((it["date"] - c["date"]).days)
            if gap > days or it["amount"] < c["amount"]:
                continue
            if it["used"] or (it["date"], it["amount"]) in paid:
                continue
            cancelled = it["cancel"]
            note = "전체취소 건" if cancelled else (
                "금액 동일 (날짜만 다름)" if it["amount"] == c["amount"] else "포인트 사용 추정")
            cands.append((cancelled, gap, it["amount"] - c["amount"], it, note))
        cands.sort(key=lambda x: (x[0], x[1], x[2]))
        if not cands:
            rows.append(head + ["", "", "후보 없음", "", "", "", "충전·송금·멤버십 등 결제내역 밖 결제일 수 있음"])
            continue
        for k, (_, _, diff, it, note) in enumerate(cands[:5], 1):
            rows.append(head + [k, it["when"] or str(it["date"]), it["name"], it["amount"], diff, it["status"], note])
    return rows


def write_report(path, table, cards, items_by_kind):
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["구분", "행", "이용일자", "가맹점", "카드금액", "결과", "매칭 내역", "매칭 내역 날짜"])
        for c in cards:
            w.writerow([
                LABEL[c["kind"]], c["row"][0], table.get(c["row"], "date"),
                table.get(c["row"], "merchant"), table.get(c["row"], "amount"), c["result"],
                MEMO_SEP.join(it["name"] for it in c["items"]),
                ", ".join(sorted({str(it["date"]) for it in c["items"]})),
            ])
        for kind, items in items_by_kind.items():
            for it in items:
                if not it["used"]:
                    w.writerow([LABEL[kind] + " 내역", "", it["date"], "", it["amount"],
                                "카드내역 없음" + (f" ({it['status']})" if it["status"] else ""), it["name"], ""])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("spendlist", help="merge_spendlist 결과 파일 (xlsx/csv)")
    ap.add_argument("--coupang", nargs="*", help="쿠팡 CSV (glob 가능)")
    ap.add_argument("--naver", nargs="*", help="네이버페이 CSV (glob 가능)")
    ap.add_argument("--inplace", action="store_true", help="원본을 덮어씀 (.bak 백업 생성)")
    ap.add_argument("--out", help="결과 파일 경로")
    ap.add_argument("--tol", type=int, default=1, help="날짜 허용 오차(일), 0이면 정확히 같은 날만")
    ap.add_argument("--sheet", help="xlsx 시트 이름 (기본: 활성 시트)")
    ap.add_argument("--date-col", default="이용일자")
    ap.add_argument("--merchant-col", default="가맹점")
    ap.add_argument("--amount-col", default="카드금액")
    ap.add_argument("--memo-col", default="BuBoo메모")
    ap.add_argument("--placeholder", nargs="*", default=["쿠팡(쿠페이)"],
                    help="빈 메모로 취급할 자리표시 문구 (예: '쿠팡(쿠페이)')")
    ap.add_argument("--no-estimate", action="store_true", help="쿠팡 추정 매칭 끄기")
    ap.add_argument("--ship-fees", default=",".join(map(str, SHIP_FEES)),
                    help="네이버 배송비 추정에 붙여 볼 금액 (쉼표 구분, 빈 값이면 끔)")
    ap.add_argument("--review-days", type=int, default=1, help="검토 시트 후보 날짜 범위(±일)")
    args = ap.parse_args()

    src = Path(args.spendlist).expanduser()
    if not src.exists():
        sys.exit(f"파일이 없습니다: {src}")

    cp_paths = resolve_paths(args.coupang, "COUPANG_OUT", Path.home() / "Documents" / "coupang_orders")
    np_paths = resolve_paths(args.naver, "NAVERPAY_OUT", Path.home() / "Documents" / "naverpay_orders")
    cp_items = load_source(cp_paths, "coupang")
    np_items = load_source(np_paths, "naver")
    items_by_kind = {"coupang": cp_items, "naver": np_items}
    print(f"쿠팡 {len(cp_paths)}개 파일 {len(cp_items)}건 · 네이버페이 {len(np_paths)}개 파일 "
          f"{len(np_items)}건 (전체취소 {sum(it['cancel'] for it in np_items)}건 포함)")

    table = CardTable(src, args)
    cards, written = run_matching(table, items_by_kind, args.tol, args.placeholder, not args.no_estimate,
                                  tuple(int(x) for x in args.ship_fees.split(",") if x.strip()))
    review = build_review(table, cards, np_items, args.review_days)
    table.add_sheet(REVIEW_SHEET, REVIEW_HEADER, review)
    deleted = table.delete_rows([c["row"] for c in cards if c.get("delete")], DELETED_SHEET)

    if args.inplace:
        shutil.copy2(src, src.with_name(src.name + ".bak"))
        out = src
    else:
        out = Path(args.out).expanduser() if args.out else src.with_name(f"{src.stem}_매칭{src.suffix}")
    table.save(out)
    if table.ext == ".csv" and getattr(table, "deleted_rows", None):
        with out.with_name(f"{out.stem}_{DELETED_SHEET}.csv").open("w", newline="", encoding="utf-8-sig") as f:
            csv.writer(f).writerows(table.deleted_rows)
    if table.ext == ".csv":
        review_csv = out.with_name(f"{out.stem}_{REVIEW_SHEET}.csv")
        with review_csv.open("w", newline="", encoding="utf-8-sig") as f:
            csv.writer(f).writerows([REVIEW_HEADER] + review)
    report = out.with_name(f"{out.stem}_리포트.csv")
    write_report(report, table, cards, items_by_kind)

    summary = Counter(c["result"] for c in cards)
    print(f"대상 카드내역 {len(cards)}건 · 메모 기록 {written}건 · 취소로 삭제 {deleted}행 ('{DELETED_SHEET}'에 보관)")
    for k, v in summary.most_common():
        print(f"  {k}: {v}")
    n_cards = len({r[0] for r in review})
    print(f"네이버 검토 대상 {n_cards}건 → '{REVIEW_SHEET}' " + ("시트" if table.ext != ".csv" else "CSV"))
    print(f"결과: {out}\n리포트: {report}")


if __name__ == "__main__":
    main()
