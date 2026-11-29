#!/usr/bin/env python3
"""
솔라피 SMS 발송 모듈. 자몽농장 운송장 알림용.

사업자 없이 개인 발신번호로 문자만 발송한다 (알림톡X).
fetch_waybills.py 에서 import 해서 씀.

사전 준비 (kima가 콘솔에서):
  1. solapi.com 가입
  2. API Key / Secret 발급
  3. 발신번호 등록 (본인 명의 번호. 자몽농장 대표번호)
  4. 캐시 충전 (SMS 건당 약 9원)

.env 에 추가:
    SOLAPI_API_KEY=...
    SOLAPI_API_SECRET=...
    SOLAPI_SENDER=01012345678     # 등록한 발신번호 (하이픈 없이)

설치:
    pip install solapi
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

API_KEY = os.getenv("SOLAPI_API_KEY", "")
API_SECRET = os.getenv("SOLAPI_API_SECRET", "")
SENDER = os.getenv("SOLAPI_SENDER", "")


@dataclass
class SendResult:
    to: str
    ok: bool
    detail: str


def normalize_phone(phone: str) -> str:
    """'010-1234-5678' -> '01012345678'. 솔라피는 하이픈 없는 형식."""
    return "".join(ch for ch in str(phone) if ch.isdigit())


def build_message(waybill: str) -> str:
    """
    운송장 알림 문자 문구. SMS 90byte 안에 들어오게 유지.
    (현재 약 55byte -> SMS. 문구 늘리면 LMS로 요금 오르니 주의)
    """
    return f"[자몽농장] 상품이 발송되었습니다.\n한진택배 {waybill}"


def euckr_bytes(s: str) -> int:
    """EUC-KR 기준 byte 수. 90 이하면 SMS, 초과면 LMS."""
    return sum(2 if ord(c) > 0x7F else 1 for c in s)


def _service():
    if not (API_KEY and API_SECRET):
        raise RuntimeError(".env 에 SOLAPI_API_KEY / SOLAPI_API_SECRET 설정 필요")
    from solapi import SolapiMessageService
    return SolapiMessageService(api_key=API_KEY, api_secret=API_SECRET)


def send_waybill_sms(phone: str, waybill: str) -> SendResult:
    """운송장 알림 문자 1건 발송."""
    to = normalize_phone(phone)
    if len(to) < 10:
        return SendResult(to, False, f"전화번호 형식 오류: {phone!r}")
    if not SENDER:
        return SendResult(to, False, "SOLAPI_SENDER(발신번호) 미설정")

    text = build_message(waybill)

    from solapi.model import RequestMessage
    msg = RequestMessage(from_=SENDER, to=to, text=text)

    try:
        svc = _service()
        svc.send(msg)
        kind = "SMS" if euckr_bytes(text) <= 90 else "LMS"
        return SendResult(to, True, f"{kind} 발송접수")
    except Exception as e:  # noqa: BLE001
        return SendResult(to, False, f"{type(e).__name__}: {e}")


def send_plain_sms(phone: str, text: str) -> SendResult:
    """임의 문구 문자 발송 (테스트용)."""
    to = normalize_phone(phone)
    if not SENDER:
        return SendResult(to, False, "SOLAPI_SENDER 미설정")
    from solapi.model import RequestMessage
    msg = RequestMessage(from_=SENDER, to=to, text=text)
    try:
        svc = _service()
        svc.send(msg)
        return SendResult(to, True, "발송접수")
    except Exception as e:  # noqa: BLE001
        return SendResult(to, False, f"{type(e).__name__}: {e}")


if __name__ == "__main__":
    # 테스트: python solapi_send.py 01012345678
    #         python solapi_send.py 01012345678 --waybill 462787547283
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("phone")
    ap.add_argument("--waybill", help="운송장번호로 실제 문구 테스트")
    ap.add_argument("--text", default="[자몽농장] 발송 테스트입니다.")
    args = ap.parse_args()

    if args.waybill:
        preview = build_message(args.waybill)
        print(f"문구 ({euckr_bytes(preview)}byte):\n{preview}\n")
        r = send_waybill_sms(args.phone, args.waybill)
    else:
        r = send_plain_sms(args.phone, args.text)
    print(f"{'OK' if r.ok else 'FAIL'} {r.to} - {r.detail}")