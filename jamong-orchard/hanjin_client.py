#!/usr/bin/env python3
"""
한진 n-Focus 출고등록 자동화 — 자몽농장

엑셀 파일을 업로드하는 게 아니라, n-Focus 프론트엔드가 하는 일을 그대로 재현한다:
  1) POST focus.hanjin.com/ccmn/v1/auth/login        → JWT (4시간)
  2) POST ebbp-cprt.../print-data/error-check2       → 검증 + 임시저장, otptId 발급
  3) POST ebbp-cprt.../print-data/multi              → otptId로 확정 저장

사용:
    python hanjin_client.py orders.xlsx              # 검증 후 확정까지
    python hanjin_client.py orders.xlsx --dry-run    # 검증만 (확정 안 함)

주의: 실행하면 실제로 택배가 접수됩니다. 처음엔 반드시 --dry-run 으로 확인하세요.

권장 환경: Python 3.10+ (venv)
    python3 -m venv .venv && source .venv/bin/activate
    pip install requests python-dotenv openpyxl

.env:
    HANJIN_ID=3451876
    HANJIN_PW=<비밀번호>
    TELEGRAM_TOKEN=...
    TELEGRAM_CHAT_ID=7802097012
"""

from __future__ import annotations  # 3.9에서도 str | None 표기가 통과하도록

import argparse
import base64
import json
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import requests
from dotenv import load_dotenv

# cwd가 아니라 이 스크립트가 있는 디렉토리에서 .env를 찾는다.
# (launchd/cron은 cwd가 / 라서 load_dotenv() 만으로는 못 찾음)
load_dotenv(Path(__file__).resolve().parent / ".env")

AUTH_HOST = "https://focus.hanjin.com"
API_HOST = "https://ebbp-cprt.hanjin.com"
TOKEN_CACHE = Path.home() / ".hanjin_jwt.json"

CST_NUM = os.getenv("HANJIN_ID", "")
CST_PGM_CL_SN = "277"   # 커스텀 엑셀 양식
PGM_CL_CD = "D2"        # 출고등록

# 발송인 — 고정값. --sender 로 조회한 결과를 여기 굳혀둔다.
SENDER = {
    "sndrNm": "현광숙",
    "sndrTelNum": "01025489078",
    "sndrMoblNum": "01025489078",
    "sndrZip": "37259",
    "sndrBscsAddr": "경상북도 상주시 외남면 흔평3길 83-13  ",
    "sndrDtlAddr": "번지",
    "sndrChgrNm": "",
}

UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
)


@dataclass
class Order:
    """수취인 한 명 = 운송장 한 건. 엑셀 컬럼: 이름/전화번호/우편번호/주소/수량/배송타입/메모"""
    name: str
    tel: str
    zipcode: str
    addr: str
    qty: str = "1"             # godNm — 이 양식(277)은 품목명 자리에 수량이 들어감
    ship_type: str = "A"        # 배송타입 A/B → payTypeCd 로 전송
    memo: str = ""
    dtl_addr: str = ""

    def to_row(self, idx: int) -> dict:
        zip_digits = "".join(ch for ch in str(self.zipcode) if ch.isdigit())
        if not zip_digits:
            raise ValueError(f"'{self.name}' 행의 우편번호가 비었거나 잘못됨: {self.zipcode!r}")
        zip_str = zip_digits.zfill(5)   # 서울 등 앞자리 0 보존 (06234)

        qty_digits = "".join(ch for ch in str(self.qty) if ch.isdigit())
        qty = int(qty_digits) if qty_digits else 1

        # 배송타입 = payTypeCd. 엑셀 값(A/B)을 그대로 사용.
        # 비어있으면 수량으로 결정(2 이상 B) — 안전장치.
        pay_type = str(self.ship_type).strip().upper()
        if not pay_type:
            pay_type = "B" if qty >= 2 else "A"

        row = {
            "rcvrNm": self.name,
            "rcvrTelNum": self.tel,
            "rcvrZip": zip_str,          # 5자리 문자열 (성공 payload가 문자열로 보냄)
            "rcvrAddr": self.addr,
            "rcvrDtlAddr": self.dtl_addr,
            "godNm": qty,                # 수량 숫자 (이 양식은 품목명 자리에 수량)
            "godKndCd": "GENERAL",       # 화물종류 고정
            "payTypeCd": pay_type,       # 배송타입 A/B (이 양식은 payTypeCd가 배송타입)
            "pkid": idx,           # 0-based
            "otptSn": idx + 1,     # 1-based
        }
        if self.memo:
            row["memo1"] = self.memo
        return row


# ───────────────────────── 인증 ─────────────────────────

def _headers(token: str | None = None) -> dict:
    h = {
        "accept": "application/json, text/plain, */*",
        "accept-language": "ko-KR,ko;q=0.9,en;q=0.8",
        "content-type": "application/json",
        "origin": AUTH_HOST,
        "referer": f"{AUTH_HOST}/",
        "privacylogflag": "SEARCH",
        "user-agent": UA,
    }
    h["jwt"] = token if token else "undefined"
    return h


def jwt_exp(token: str) -> int:
    p = token.split(".")[1]
    p += "=" * (-len(p) % 4)
    return int(json.loads(base64.urlsafe_b64decode(p)).get("exp", 0))


def login(s: requests.Session) -> str:
    uid, pw = os.getenv("HANJIN_ID"), os.getenv("HANJIN_PW")
    if not (uid and pw):
        raise RuntimeError(".env 에 HANJIN_ID / HANJIN_PW 를 설정하세요")

    r = s.post(
        f"{AUTH_HOST}/ccmn/v1/auth/login",
        headers=_headers(),
        json={"userid": uid, "password": pw, "usrEmad": "", "cstType": ""},
        timeout=20,
    )
    r.raise_for_status()
    body = r.json()

    if body.get("status") not in (None, "OK"):
        raise RuntimeError(f"로그인 실패: {body.get('message')} / {json.dumps(body)[:300]}")

    data = body.get("data") or {}
    token = (
        data.get("jwt")            # ← n-Focus 실제 경로
        or data.get("token")
        or body.get("jwt")
        or r.headers.get("jwt")
    )
    if not token:
        raise RuntimeError(f"응답에서 JWT를 못 찾음: {json.dumps(body)[:500]}")
    return token


def get_token(s: requests.Session) -> str:
    if TOKEN_CACHE.exists():
        c = json.loads(TOKEN_CACHE.read_text())
        if c.get("exp", 0) > time.time() + 120:
            return c["token"]
    t = login(s)
    TOKEN_CACHE.write_text(json.dumps({"token": t, "exp": jwt_exp(t)}))
    TOKEN_CACHE.chmod(0o600)
    return t


# ───────────────────────── 등록 ─────────────────────────

def error_check(s: requests.Session, token: str, orders: list[Order]) -> dict:
    """1단계: 검증 + 임시저장. 응답에 otptId가 담겨 온다."""
    payload = {
        "add2Yn": "0",
        "cstNum": CST_NUM,
        "frmsCstNum": CST_NUM,
        "usrId": CST_NUM,
        "cstPgmClSn": CST_PGM_CL_SN,
        "pgmClCd": PGM_CL_CD,
        "jobNum": PGM_CL_CD,
        "rgtGbn": "I",
        "otptId": "",
        "rowCnt": str(len(orders)),
        **SENDER,
        "printDataList": [o.to_row(i) for i, o in enumerate(orders)],
    }
    r = s.post(
        f"{API_HOST}/cprt/v1/frwmng/print-data/error-check2",
        headers=_headers(token),
        json=payload,
        timeout=60,
    )
    r.raise_for_status()
    return r.json()


def extract_otpt_id(resp: dict) -> str | None:
    """
    otptId 추출. 성공 케이스는 data.resultOtptId 를 multi 요청에 그대로 넘긴다.
    (각 행에도 otptId가 있지만, 확정에 쓰는 건 resultOtptId)
    """
    data = resp.get("data") or {}
    if data.get("resultOtptId"):
        return str(data["resultOtptId"])

    # fallback: 응답 트리 어디든 otptId 탐색
    stack = [resp]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            if node.get("otptId"):
                return str(node["otptId"])
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    return None


def commit(s: requests.Session, token: str, otpt_id: str) -> dict:
    """2단계: 확정 저장. 운송장 발번."""
    r = s.post(
        f"{API_HOST}/cprt/v1/frwmng/print-data/multi",
        headers=_headers(token),
        json={
            "add2Yn": "0",
            "cstNum": CST_NUM,
            "otptId": otpt_id,
            "ipAddr": "",
            "usrId": CST_NUM,
        },
        timeout=60,
    )
    r.raise_for_status()
    return r.json()


def fetch_tracking(
    session: requests.Session,
    token: str,
    sender: str,
    start: str,
    end: str,
) -> list[dict]:
    """
    운송장 조회. 보내는분(sender) 기준으로 접수/배송 건을 가져온다.
    start/end: 'YYYYMMDD'. 응답의 수취인 이름·전화는 마스킹돼 있음(권은*).
    반환: data.content 리스트.
    """
    r = session.get(
        f"{API_HOST}/cprt/v1/trcmng/wholedelivery/retrievetrcmng/{CST_NUM}/list",
        headers={**_headers(token), "referer": f"{AUTH_HOST}/"},
        params={
            "sndrNm": sender,
            "godKndCd": "ALL",
            "stCd": "1",
            "retCndt": "0",
            "clCd": "1",
            "sort": "wblNum",
            "cstGrp": CST_NUM,
            "strtDt": start,
            "endDt": end,
            "page": 0,
            "size": 1000000,
        },
        timeout=60,
    )
    r.raise_for_status()
    data = r.json()
    d = data.get("data") or {}
    return d.get("content") or []


# ───────────────────────── 입력 ─────────────────────────

def read_orders(xlsx: Path) -> list[Order]:
    """
    엑셀에서 주문 읽기. 컬럼 순서 고정:
        이름 / 전화번호 / 우편번호 / 주소 / 수량 / 배송타입 / 메모

    헤더 행이 있으면 자동으로 건너뛴다 (첫 줄 3번째 칸이 우편번호 숫자가
    아니면 헤더로 간주).
    """
    from openpyxl import load_workbook

    wb = load_workbook(xlsx, data_only=True)
    ws = wb.active
    rows = [r for r in ws.iter_rows(values_only=True) if r and any(r)]

    def s(v) -> str:
        return str(v).strip() if v is not None else ""

    # 첫 줄이 헤더인지 판별: 우편번호 자리(index 2)에 숫자가 없으면 헤더
    if rows:
        third = s(rows[0][2]) if len(rows[0]) > 2 else ""
        looks_like_header = not any(ch.isdigit() for ch in third)
        if looks_like_header:
            print(f"[info] 헤더 행 감지, 건너뜀: {[s(c) for c in rows[0]]}")
            rows = rows[1:]

    print(f"[info] 데이터 행: {len(rows)}")

    orders = []
    skipped = 0
    for row in rows:
        row = list(row) + [""] * (7 - len(row))  # 짧은 행 패딩
        name, tel, zipcode, addr, qty, ship_type, memo = (s(row[i]) for i in range(7))

        if not (name or tel or addr):
            skipped += 1
            continue

        orders.append(
            Order(
                name=name,
                tel=tel,
                zipcode=zipcode,
                addr=addr,
                qty=qty or "1",
                ship_type=ship_type or "A",
                memo=memo,
            )
        )
    if skipped:
        print(f"[info] 빈 행 {skipped}개 건너뜀")
    return orders


def notify(msg: str) -> None:
    tok = os.getenv("TELEGRAM_TOKEN")
    chat_raw = os.getenv("TELEGRAM_CHAT_ID", "")
    if not (tok and chat_raw):
        return
    # 쉼표로 여러 명 지정 가능: TELEGRAM_CHAT_ID=111,222
    chat_ids = [c.strip() for c in chat_raw.split(",") if c.strip()]
    for chat in chat_ids:
        try:
            requests.post(
                f"https://api.telegram.org/bot{tok}/sendMessage",
                data={"chat_id": chat, "text": msg},
                timeout=10,
            )
        except requests.RequestException:
            pass


# ───────────────────────── main ─────────────────────────

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx", type=Path)
    ap.add_argument("--dry-run", action="store_true", help="검증만 하고 확정하지 않음")
    ap.add_argument("--no-check", action="store_true",
                    help="접수 후 시트 접수완료 체크를 하지 않음")
    args = ap.parse_args()

    s = requests.Session()
    try:
        orders = read_orders(args.xlsx)
        if not orders:
            print("주문이 없습니다.")
            return 0
        print(f"[info] 주문 {len(orders)}건")

        token = get_token(s)

        resp = error_check(s, token, orders)
        print("[error-check2 응답]")
        print(json.dumps(resp, indent=2, ensure_ascii=False)[:2000])

        otpt_id = extract_otpt_id(resp)
        if not otpt_id:
            raise RuntimeError("otptId를 못 받았습니다. 검증 오류일 가능성이 높습니다.")
        print(f"[info] otptId = {otpt_id}")

        if args.dry_run:
            print("[info] --dry-run: 확정 저장 생략")
            return 0

        result = commit(s, token, otpt_id)
        print("[multi 응답]")
        print(json.dumps(result, indent=2, ensure_ascii=False)[:2000])

        # 성공 신호는 otptIdList (발번된 관리번호). resultMsg의 "0건"은 이 API가
        # 항상 뱉는 문구라 실제 성공/실패와 무관 — 판정에 쓰지 않는다.
        rdata = result.get("data") or {}
        id_list = rdata.get("otptIdList") or []

        if not id_list:
            raise RuntimeError(
                f"확정 실패 — otptIdList 비어있음.\n"
                f"서버 메시지: {rdata.get('resultMsg', '')}"
            )

        print(f"[info] 접수 완료 — {len(id_list)}건 (출력관리 등록됨)")
        print(f"[info] 관리번호: {id_list}")
        notify(f"🍑 한진 접수 완료 — {len(id_list)}건\n출력관리에서 라벨 출력하세요.")

        # 접수 성공 → 시트에 접수완료 체크 (엑셀에 남은 사람만 대조)
        if not args.no_check:
            try:
                import export_orders as eo
                ws = eo.open_sheet()
                header = ws.row_values(1)
                eo.check_from_excel(ws, args.xlsx, header)
            except Exception as e:  # noqa: BLE001
                print(f"[warn] 시트 접수완료 체크 실패 (접수는 성공): {e}", file=sys.stderr)
                print("       수동 체크: python export_orders.py --check-excel " + str(args.xlsx))

        return 0

    except requests.HTTPError as e:
        body = e.response.text[:800] if e.response is not None else ""
        msg = f"❌ 한진 HTTP {e.response.status_code if e.response else '?'}: {body}"
        print(msg, file=sys.stderr)
        notify(msg)
        return 1
    except Exception as e:  # noqa: BLE001
        msg = f"❌ 한진 실패: {type(e).__name__}: {e}"
        print(msg, file=sys.stderr)
        notify(msg)
        return 1


if __name__ == "__main__":
    sys.exit(main())