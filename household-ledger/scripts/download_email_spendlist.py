import imaplib
import re
import email
from email.policy import default
from email.header import decode_header
import os
from datetime import datetime
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

# ── 설정 ──────────────────────────────────────────────────────
username = os.environ["HOUSEHOLD_EMAIL_USERNAME"]
password = os.environ["HOUSEHOLD_EMAIL_APP_PASSWORD"]
imap_server = 'imap.gmail.com'

HTML_ROOT = '/Users/hakyungkim/Documents/가계부/html'
BUBOO_ROOT = '/Users/hakyungkim/Documents/가계부'

now = datetime.now()
month = f'{now.month}월'
since_date = datetime(now.year, now.month, 10).strftime('%d-%b-%Y')  # 이번달 10일


def get_prev_month_info(year, month_num):
    """전달 year, month 반환"""
    if month_num == 1:
        return year - 1, 12
    return year, month_num - 1


def decode_str(s):
    if s is None:
        return ''
    parts = decode_header(s)
    result = ''
    for part, enc in parts:
        if isinstance(part, bytes):
            result += part.decode(enc or 'utf-8', errors='replace')
        else:
            result += part
    return result


def get_body_text(msg):
    """메일 본문 텍스트 추출"""
    body = ''
    if msg.is_multipart():
        for part in msg.walk():
            ct = part.get_content_type()
            if ct in ('text/plain', 'text/html'):
                try:
                    charset = part.get_content_charset() or 'utf-8'
                    body += part.get_payload(decode=True).decode(charset, errors='replace')
                except:
                    pass
    else:
        try:
            charset = msg.get_content_charset() or 'utf-8'
            body = msg.get_payload(decode=True).decode(charset, errors='replace')
        except:
            pass
    return body


def connect():
    mail = imaplib.IMAP4_SSL(imap_server)
    mail.login(username, password)
    mail.select('inbox')
    return mail


# ══════════════════════════════════════════════════════════════
# ── 1. 명세서 메일 수신 및 저장 ───────────────────────────────
# ══════════════════════════════════════════════════════════════
print(f'\n[명세서] 검색 기간: {since_date} ~ 오늘 / 월 폴더: {month}')

def search_statements(mail, since, label):
    """SINCE 날짜로 명세서 메일 검색"""
    status, all_uids = mail.search(None, f'SINCE "{since}"')
    all_uids = all_uids[0].split() if status == 'OK' else []
    result = []
    for uid in all_uids:
        res, msg_data = mail.fetch(uid, '(RFC822)')
        if res != 'OK':
            continue
        msg = email.message_from_bytes(msg_data[0][1], policy=default)
        subject = decode_str(msg['subject'])
        if '명세서' in subject:
            result.append(msg)
    print(f'명세서 검색 결과 ({label}): {len(result)}건')
    return result

mail = connect()
filtered = search_statements(mail, since_date, f'{month} 기준')

# 결과 0건이면 전달로 재검색
if not filtered:
    prev_year, prev_month_num = get_prev_month_info(now.year, now.month)
    prev_since_date = datetime(prev_year, prev_month_num, 10).strftime('%d-%b-%Y')
    prev_month = f'{prev_month_num}월'
    print(f'이번달 명세서 없음 → 전달({prev_month})로 재검색: {prev_since_date}')
    mail = connect()
    filtered = search_statements(mail, prev_since_date, f'{prev_month} 기준')
    if filtered:
        month = prev_month
        print(f'월 폴더 변경: {prev_month}')

# 작년 같은 달 자료가 남아 있으면 섞이거나 덮어써지므로 중단 (연말 정리: MONTHLY_RUNBOOK.md 8장)
def _stale_files(folder, days=200):
    if not os.path.isdir(folder):
        return []
    cutoff = datetime.now().timestamp() - days * 86400
    return [os.path.join(r, f) for r, _, fs in os.walk(folder) for f in fs
            if not f.startswith('.') and os.path.getmtime(os.path.join(r, f)) < cutoff]

_stale = _stale_files(os.path.join(HTML_ROOT, month)) + _stale_files(os.path.join(BUBOO_ROOT, month))
if _stale:
    print(f'\n❌ {month} 폴더에 200일 넘은 파일이 있습니다 (작년 {month} 자료로 보임). 예: {_stale[0]}')
    print('   연말 정리(지난해 폴더를 가계부/{연도}/ 로 옮기기)를 먼저 하세요. MONTHLY_RUNBOOK.md 8장 참고.')
    mail.logout()
    raise SystemExit(1)

# 폴더 생성
month_dir = os.path.join(HTML_ROOT, month)
kima_dir = os.path.join(month_dir, 'kima')
mung_dir = os.path.join(month_dir, 'mung')
for d in [month_dir, kima_dir, mung_dir]:
    os.makedirs(d, exist_ok=True)
    print(f'폴더 확인: {d}')

for msg in filtered:
    subject = decode_str(msg['subject'])
    body = get_body_text(msg)
    print(f'\n  제목: {subject}')

    # 본문 + 제목에서 이름 확인
    text = body + subject
    if '김영서' in text or '김*서' in text:
        save_dir = mung_dir
        owner = 'mung (김영서)'
    elif '김하경' in text or '김*경' in text:
        save_dir = kima_dir
        owner = 'kima (김하경)'
    else:
        save_dir = month_dir
        owner = '판단불가 → 월폴더'
    print(f'  수신자: {owner}')

    saved = 0
    for part in msg.walk():
        # Content-Disposition이 attachment이거나 filename이 있는 파트
        disposition = part.get('Content-Disposition', '')
        filename = decode_str(part.get_filename())
        if not filename:
            continue
        if part.get_content_type() in ('text/plain', 'text/html') and 'attachment' not in disposition:
            continue
        payload = part.get_payload(decode=True)
        if not payload:
            continue
        save_path = os.path.join(save_dir, filename)
        with open(save_path, 'wb') as f:
            f.write(payload)
        print(f'  저장: {save_path}')
        saved += 1
    if saved == 0:
        # 첨부 대신 링크로 오는 명세서: 링크를 .url 텍스트로 저장 → merge_spendlist.py가 열어서 읽음
        #  - KB국민카드 전자문서명세서: https://edoc.kbcard.com/eDoc/...
        #  - 롯데카드: 추적 링크 안의 https://www.lottecard.co.kr/app/LPMCDBA_V000.lc?p=...
        link = None
        m = re.search(r'https://edoc\.kbcard\.com/eDoc/[A-Za-z0-9/]+', body)
        if m:
            link, link_name = m.group(0), 'KB_edoc.url'
        else:
            m = re.search(r'https://www\.lottecard\.co\.kr/app/LPMCDBA_V000\.lc\?p=[0-9A-Fa-f]+', body)
            if m:
                link, link_name = m.group(0), 'lotte.url'
        if link:
            save_path = os.path.join(save_dir, link_name)
            with open(save_path, 'w', encoding='utf-8') as f:
                f.write(link)
            print(f'  첨부 없음 → 명세서 링크 저장: {save_path}')
        else:
            print(f'  첨부파일·명세서 링크 없음')



# ══════════════════════════════════════════════════════════════
# ── 2. BuBoo 메일 첨부파일 저장 ──────────────────────────────
# ══════════════════════════════════════════════════════════════
print(f'\n[BuBoo] 최신 메일 1건 첨부파일 저장')

buboo_month_dir = os.path.join(BUBOO_ROOT, month)
os.makedirs(buboo_month_dir, exist_ok=True)
print(f'폴더 확인: {buboo_month_dir}')

mail = connect()

status, uids = mail.search(None, 'SUBJECT "buboo"')
uids = uids[0].split() if status == 'OK' else []

if not uids:
    print('BuBoo 메일 없음')
else:
    uid = uids[-1]  # 가장 최신 1건
    res, msg_data = mail.fetch(uid, '(RFC822)')
    if res == 'OK':
        msg = email.message_from_bytes(msg_data[0][1], policy=default)
        subject = decode_str(msg['subject'])
        print(f'제목: {subject}')
        print(f'날짜: {msg["date"]}')

        saved = 0
        for part in msg.iter_attachments():
            filename = decode_str(part.get_filename())
            if not filename:
                continue
            payload = part.get_payload(decode=True)
            if not payload:
                continue
            save_path = os.path.join(buboo_month_dir, filename)
            with open(save_path, 'wb') as f:
                f.write(payload)
            print(f'저장: {save_path}')
            saved += 1

        if saved == 0:
            print('첨부파일 없음')

mail.logout()

# 사용된 month를 파일로 저장 (merge_spendlist.py에서 참조)
month_file = os.path.join(BUBOO_ROOT, '.current_month')
with open(month_file, 'w') as f:
    f.write(month)
print(f'\n✅ 완료! 사용 월: {month} → {month_file} 저장됨')
print('\n✅ 완료!')