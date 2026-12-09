import argparse
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.base import MIMEBase
from email.mime.text import MIMEText
from email import encoders
from datetime import datetime
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
import os

# ── 설정 ──────────────────────────────────────────────────────
# 정산 메일 받는 사람. 바꾸려면 이 줄을 고치거나, 한 번만 다르게 보낼 땐 --to 주소
RECIPIENT = 'beenholic@gmail.com'

_ap = argparse.ArgumentParser(description='월간 가계부 정산 메일 발송')
_ap.add_argument('--to', default=RECIPIENT, help=f'받는 사람 (기본 {RECIPIENT})')
to_email = _ap.parse_args().to

username = os.environ["HOUSEHOLD_EMAIL_USERNAME"]
password = os.environ["HOUSEHOLD_EMAIL_APP_PASSWORD"]

ROOT = '/Users/hakyungkim/Documents/가계부'

_month_file = os.path.join(ROOT, '.current_month')
if os.path.exists(_month_file):
    with open(_month_file, 'r') as _f:
        month = _f.read().strip() or f'{datetime.now().month}월'
else:
    month = f'{datetime.now().month}월'
subject = f'가계부정산 ({month})'

attachments = [
    '/Users/hakyungkim/Documents/가계부/가계부_요약.xlsx',
    '/Users/hakyungkim/Documents/가계부/용돈사용액_mung.xlsx',
]

# ── 메일 작성 ─────────────────────────────────────────────────
msg = MIMEMultipart()
msg['From'] = username
msg['To'] = to_email
msg['Subject'] = subject
msg.attach(MIMEText(f'{month} 가계부 정산 파일 첨부합니다.', 'plain', 'utf-8'))

for path in attachments:
    if not os.path.exists(path):
        print(f'파일 없음 (건너뜀): {path}')
        continue
    with open(path, 'rb') as f:
        part = MIMEBase('application', 'octet-stream')
        part.set_payload(f.read())
    encoders.encode_base64(part)
    filename = os.path.basename(path)
    # 수정
    part.add_header('Content-Disposition', 'attachment',
                filename=('utf-8', '', filename))
    msg.attach(part)
    print(f'첨부: {filename}')

# ── 발송 ──────────────────────────────────────────────────────
with smtplib.SMTP_SSL('smtp.gmail.com', 465) as smtp:
    smtp.login(username, password)
    smtp.sendmail(username, to_email, msg.as_string())

print(f'✅ 발송 완료: {subject} → {to_email}')