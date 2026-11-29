from bs4 import BeautifulSoup
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from playwright.sync_api import sync_playwright
from datetime import datetime
import pandas as pd
import re
import os
import glob
import warnings

warnings.filterwarnings('ignore', category=UserWarning, module='openpyxl')


# ══════════════════════════════════════════════════════════════
# ── 설정 ──────────────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════
month = f'{datetime.now().month}월'   # 이번달 자동 설정 (fallback)
#month='2월'

# download_email_spendlist.py에서 저장한 월 파일이 있으면 우선 사용
_month_file = os.path.join('/Users/hakyungkim/Documents/가계부', '.current_month')
if os.path.exists(_month_file):
    with open(_month_file, 'r') as _f:
        _saved_month = _f.read().strip()
    if _saved_month:
        month = _saved_month
        print(f'[설정] 월 파일에서 읽어옴: {month}')
    else:
        print(f'[설정] 월 파일 비어있음 → 이번달 사용: {month}')
else:
    print(f'[설정] 월 파일 없음 → 이번달 사용: {month}')
BASE_YEAR = datetime.now().year
BASE_MONTH = int(month.replace('월', ''))

users = ['kima', 'mung']

PASSWORD_KIMA = '920915'   # kima 비밀번호
PASSWORD_MUNG = '901229'   # mung 비밀번호

ROOT = '/Users/hakyungkim/Documents/가계부'
HTML_ROOT = os.path.join(ROOT, 'html', month)

# kima: 하나/현대/삼성/국민  →  html/2월/
# mung: 신한/국민            →  html/2월/mung/
KIMA_PATH = os.path.join(HTML_ROOT, 'kima')
MUNG_PATH = os.path.join(HTML_ROOT, 'mung')

BUBOO_PATH = glob.glob(os.path.join(ROOT,month,'BuBoo*.csv'))[0]
OUTPUT_PATH = os.path.join(ROOT, month, f'카드_BuBoo_통합_{month}.xlsx')
os.makedirs(os.path.join(ROOT, month), exist_ok=True)
# ══════════════════════════════════════════════════════════════
# ── 공통: 날짜 정규화 ─────────────────────────────────────────
# ══════════════════════════════════════════════════════════════
def normalize_date(date_str):
    s = str(date_str).strip()
    try:
        if len(s) == 10 and s[4] == '-' and s[7] == '-':  # 2026-01-13 (이미 정규화됨)
            return s
        if len(s) == 8 and s[2] == '.' and s[5] == '.':   # 26.01.14, 25.10.26
            year = '20' + s[:2]
            return f'{year}-{s[3:5]}-{s[6:8]}'
        if len(s) == 8 and s.isdigit():                    # 20211029, 20260114
            return f'{s[:4]}-{s[4:6]}-{s[6:8]}'
        if len(s) == 5 and s[2] == '/':                    # 01/10, 12/21
            mm = int(s[:2])
            year = BASE_YEAR - 1 if mm > BASE_MONTH else BASE_YEAR
            return f'{year}-{s[:2]}-{s[3:5]}'
        if '년' in s:                                       # 2026년 01월 13일
            return s.replace('년 ', '-').replace('월 ', '-').replace('일', '').strip()
    except:
        pass
    return None

#═══════════════════════════════════════
# ── 공통: 엑셀 스타일 헬퍼 ────────────────────────────────────
# ══════════════════════════════════════════════════════════════
def make_border():
    thin = Side(style='thin', color='CCCCCC')
    return Border(left=thin, right=thin, top=thin, bottom=thin)


def save_simple_xlsx(rows, headers, path, header_color, col_widths, amount_cols=None):
    """단순 이용내역 엑셀 저장 헬퍼"""
    wb = Workbook()
    ws = wb.active
    border = make_border()
    hfill = PatternFill('solid', start_color=header_color, end_color=header_color)
    hfont = Font(bold=True, color='FFFFFF', name='Arial')

    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.fill = hfill
        cell.font = hfont
        cell.alignment = Alignment(horizontal='center', vertical='center')
        cell.border = border

    for row_idx, row in enumerate(rows, 2):
        rfill = PatternFill('solid', start_color='F5F9FC', end_color='F5F9FC') if row_idx % 2 == 0 else None
        for col, val in enumerate(row, 1):
            cell = ws.cell(row=row_idx, column=col, value=val)
            cell.font = Font(name='Arial')
            cell.border = border
            cell.alignment = Alignment(vertical='center')
            if rfill:
                cell.fill = rfill
            if amount_cols and col in amount_cols:
                try:
                    cell.value = int(str(val).replace(',', ''))
                    cell.number_format = '#,##0'
                    cell.alignment = Alignment(horizontal='right', vertical='center')
                except:
                    pass

    for col, w in enumerate(col_widths, 1):
        ws.column_dimensions[ws.cell(row=1, column=col).column_letter].width = w
    ws.row_dimensions[1].height = 25
    wb.save(path)


# ══════════════════════════════════════════════════════════════
# ── KIMA: 하나카드 HTML 파싱 ──────────────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 하나카드 파싱 중...')
hana_path = glob.glob(os.path.join(KIMA_PATH, 'hana*.html'))[0]

with open(hana_path, 'r', encoding='utf-8') as f:
    soup = BeautifulSoup(f, 'html.parser')

tc1 = soup.find('div', {'id': 'tc1'})
hana_items = []
current_card = ''

for li in tc1.find_all('li', class_='li'):
    if li.find_parent('ul', class_='list_view_info'):
        s1 = li.find('li', class_='s1')
        if s1:
            current_card = re.sub(r'\s+', ' ', s1.get_text(strip=True))
        continue
    txt_left = li.find('ul', class_='txt_left')
    txt_right = li.find('ul', class_='txt_right')
    if txt_left and txt_right:
        spans = txt_left.find_all('li')
        merchant = spans[0].get_text(strip=True) if spans else ''
        date_spans = spans[1].find_all('span') if len(spans) > 1 else []
        date = date_spans[0].get_text(strip=True) if date_spans else ''
        pay_type = date_spans[1].get_text(strip=True) if len(date_spans) > 1 else ''
        amount_tag = txt_right.find('em')
        amount_str = amount_tag.get_text(strip=True).replace(' ', '').replace(',', '') if amount_tag else '0'
        try:
            amount = int(amount_str)
        except:
            amount = 0

        installment = ''
        is_onuri = False
        a_tag = li.find('a', class_='btn_pop')
        if a_tag:
            popup_id = a_tag.get('href', '').replace('#', '')
            popup = soup.find('section', {'id': popup_id})
            if popup:
                for popup_li in popup.find_all('li', class_='li'):
                    t = popup_li.find('div', class_='t')
                    c = popup_li.find('div', class_='c')
                    if t and c:
                        if '청구회차/할부개월' in t.get_text():
                            installment = c.get_text(strip=True).replace(' ', '')
                        if '이용혜택' in t.get_text() and '온누리' in c.get_text():
                            is_onuri = True
                        if '청구원금' in t.get_text():
                            c_em = c.find('em')
                            raw = c_em.get_text(strip=True) if c_em else c.get_text(strip=True)
                            raw = raw.replace(',', '').replace('원', '').strip()
                            try:
                                parsed = int(raw)
                                if parsed > 0:
                                    amount = parsed
                            except:
                                pass
        if is_onuri:
            continue  # 온누리 항목 제외

        hana_items.append([current_card, merchant, date, pay_type, installment, amount])

save_simple_xlsx(
    hana_items,
    ['카드', '가맹점', '날짜', '구분', '할부기간', '금액(원)'],
    os.path.join(KIMA_PATH, f'하나카드_이용내역_{month}.xlsx'),
    '007AC3', [45, 35, 10, 10, 15, 15], amount_cols=[6]
)
print(f'하나카드: {len(hana_items)}건 저장 완료')


# ══════════════════════════════════════════════════════════════
# ── KIMA: 현대카드 HTML 복호화 + 파싱 ────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 현대카드 처리 중...')
hyundai_path = glob.glob(os.path.join(KIMA_PATH, 'hyundai*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{hyundai_path}')
    page.wait_for_timeout(2000)
    page.evaluate(f'document.getElementById("password").value = "{PASSWORD_KIMA}"')
    page.click('input[type="image"]')
    page.wait_for_timeout(3000)
    html_content = page.content()
    browser.close()

soup = BeautifulSoup(html_content, 'html.parser')
target_table = None
for tbl in soup.find_all('table'):
    if '이용가맹점' in tbl.get_text() and '결제원금' in tbl.get_text():
        target_table = tbl
        break

hyundai_headers = ['이용일', '이용카드', '이용가맹점', '이용금액', '할부/회차',
                   '적립/할인율(%)', '예상적립/할인', '결제원금', '결제후잔액', '수수료(이자)']
hyundai_items = []
skip_keywords = ['소계', '합계', '이용일']

if target_table:
    for row in target_table.find_all('tr'):
        cells = [td.get_text(strip=True).replace('\xa0', ' ') for td in row.find_all(['td', 'th'])]
        if len(cells) < 10:
            continue
        if any(kw in cells[1] for kw in skip_keywords) or cells[0] == '이용일':
            continue
        if '/' in cells[0] and len(cells[0]) == 5:
            hyundai_items.append(cells[:10])

save_simple_xlsx(
    hyundai_items, hyundai_headers,
    os.path.join(KIMA_PATH, f'현대카드_이용내역_{month}.xlsx'),
    '1C1C1C', [10, 20, 30, 12, 10, 14, 14, 12, 12, 12], amount_cols=[4, 7, 8, 9, 10]
)
print(f'현대카드: {len(hyundai_items)}건 저장 완료')


# ══════════════════════════════════════════════════════════════
# ── KIMA: 삼성카드 엑셀 다운로드 ─────────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 삼성카드 처리 중...')
samsung_path = glob.glob(os.path.join(KIMA_PATH, 'samsung*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(accept_downloads=True, ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{samsung_path}')
    page.wait_for_timeout(2000)
    page.fill('#password', PASSWORD_KIMA)
    page.wait_for_timeout(500)
    page.click('#confirm')
    page.wait_for_timeout(3000)
    with page.expect_download() as dl:
        page.click('button[_id="excelBtn"]')
    download = dl.value
    samsung_xlsx = os.path.join(KIMA_PATH, download.suggested_filename or '삼성카드_이용내역.xlsx')
    download.save_as(samsung_xlsx)
    browser.close()

print(f'삼성카드 다운로드 완료: {samsung_xlsx}')


# ══════════════════════════════════════════════════════════════
# ── KIMA: 국민카드 엑셀 다운로드 ─────────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 국민카드 처리 중...')
gookmin_kima_path = glob.glob(os.path.join(KIMA_PATH, 'KB*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(accept_downloads=True, ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{gookmin_kima_path}')
    page.wait_for_timeout(2000)
    page.fill('#password', PASSWORD_KIMA)
    page.wait_for_timeout(500)
    page.click('#confirm')
    page.wait_for_timeout(3000)
    page.click('text=이용내역')
    page.wait_for_timeout(2000)
    with page.expect_download() as dl:
        page.click('img[alt="엑셀파일저장"]')
    download = dl.value
    kb_kima_xlsx = os.path.join(KIMA_PATH, download.suggested_filename or '국민카드_이용내역.xlsx')
    download.save_as(kb_kima_xlsx)
    browser.close()

print(f'국민카드(kima) 다운로드 완료: {kb_kima_xlsx}')


# ══════════════════════════════════════════════════════════════
# ── KIMA: 카드이용내역 통합 xlsx 저장 ────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 카드이용내역 통합 중...')

kima_rows = []

# 하나카드
hana_xlsx = os.path.join(KIMA_PATH, f'하나카드_이용내역_{month}.xlsx')
df = pd.read_excel(hana_xlsx, sheet_name=0, header=0)
for _, row in df.iterrows():
    date = str(row['날짜']).strip() if pd.notna(row['날짜']) else ''
    if not date or date == '합계': continue
    try: amount = int(float(str(row['금액(원)']).replace(',', '')))
    except: amount = 0
    if amount <= 0: continue
    card_info = str(row['카드']).strip() if pd.notna(row['카드']) else ''
    m = re.search(r'([\w\s]+하나카드[\w\s]*)', card_info)
    card_name = m.group(1).strip() if m else '하나카드'
    installment = str(row['할부기간']).strip() if pd.notna(row['할부기간']) else ''
    if installment == 'nan': installment = ''
    kima_rows.append({'이용일자': normalize_date(date), '가맹점': str(row['가맹점']).strip(),
                      '금액(원)': amount, '구분': str(row['구분']).strip(),
                      '할부기간': installment, '사용카드': card_name})

# 현대카드
hyundai_xlsx = os.path.join(KIMA_PATH, f'현대카드_이용내역_{month}.xlsx')
df = pd.read_excel(hyundai_xlsx, sheet_name=0, header=0)
for _, row in df.iterrows():
    date = str(row['이용일']).strip() if pd.notna(row['이용일']) else ''
    if not date or date == '합계': continue
    try: amount = int(float(str(row['결제원금']).replace(',', '')))
    except: amount = 0
    if amount <= 0: continue
    installment_raw = str(row['할부/회차']).strip() if pd.notna(row['할부/회차']) else ''
    pay_type = '일시불' if installment_raw == '0/0' else '할부'
    installment = f'{installment_raw}회차' if installment_raw and installment_raw != '0/0' else ''
    kima_rows.append({'이용일자': normalize_date(date), '가맹점': str(row['이용가맹점']).strip(),
                      '금액(원)': amount, '구분': pay_type,
                      '할부기간': installment, '사용카드': f'현대카드 {str(row["이용카드"]).strip()}'})

# 삼성카드 - 일시불
df = pd.read_excel(samsung_xlsx, sheet_name='일시불', header=None)
for _, row in df.iloc[3:].iterrows():
    date = str(row[0]).strip() if pd.notna(row[0]) else ''
    if not date or date == 'nan' or date == '이용일': continue
    try: amount = int(float(str(row[9]).replace(',', '')))
    except: amount = 0
    if amount <= 0: continue
    kima_rows.append({'이용일자': normalize_date(date), '가맹점': str(row[2]).strip(),
                      '금액(원)': amount, '구분': '일시불',
                      '할부기간': '', '사용카드': f'삼성카드 {str(row[1]).strip()}'})

# 삼성카드 - 할부
df = pd.read_excel(samsung_xlsx, sheet_name='할부', header=None)
for _, row in df.iloc[3:].iterrows():
    date = str(row[0]).strip() if pd.notna(row[0]) else ''
    if not date or date == 'nan' or date == '이용일': continue
    try: amount = int(float(str(row[9]).replace(',', '')))
    except: amount = 0
    if amount <= 0: continue
    mth = str(row[7]).strip() if pd.notna(row[7]) else ''
    turn = str(row[8]).strip() if pd.notna(row[8]) else ''
    installment = f'{turn}회차/{mth}개월' if turn != 'nan' and mth != 'nan' else ''
    kima_rows.append({'이용일자': normalize_date(date), '가맹점': str(row[2]).strip(),
                      '금액(원)': amount, '구분': '할부',
                      '할부기간': installment, '사용카드': f'삼성카드 {str(row[1]).strip()}'})

# 국민카드
df = pd.read_excel(kb_kima_xlsx, sheet_name=0, header=None)
for _, row in df.iloc[3:].iterrows():
    date = str(row[1]).strip() if pd.notna(row[1]) else ''
    if not date or date == 'nan' or date == '이용일자': continue
    merchant = str(row[4]).strip() if pd.notna(row[4]) else ''
    pay_type = str(row[3]).strip() if pd.notna(row[3]) else ''
    card_name = str(row[2]).strip() if pd.notna(row[2]) else ''
    installment_month = str(row[7]).strip() if pd.notna(row[7]) else ''
    installment_turn = str(row[8]).strip() if pd.notna(row[8]) else ''
    installment = ''
    if installment_turn and installment_turn != 'nan' and installment_month and installment_month != 'nan':
        installment = f'{installment_turn}회차/{installment_month}개월'
    # 할부면 row[9]=원금(월 청구분), 일시불이면 row[6]=이용금액
    if pay_type == '할부' and pd.notna(row[9]):
        try: amount = int(float(str(row[9]).replace(',', '')))
        except: amount = 0
    else:
        try: amount = int(float(str(row[6]).replace(',', '')))
        except: amount = 0
    if amount <= 0: continue
    kima_rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                      '금액(원)': amount, '구분': pay_type,
                      '할부기간': installment, '사용카드': f'국민카드 {card_name}'})

# 저장
def save_통합(rows, path, card_colors):
    wb = Workbook()
    ws = wb.active
    ws.title = '통합이용내역'
    headers = ['이용일자', '가맹점', '금액(원)', '구분', '할부기간', '사용카드']
    border = make_border()
    hfill = PatternFill('solid', start_color='2C3E50', end_color='2C3E50')
    hfont = Font(bold=True, color='FFFFFF', name='Arial', size=10)
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.fill = hfill; cell.font = hfont
        cell.alignment = Alignment(horizontal='center', vertical='center')
        cell.border = border
    for row_idx, item in enumerate(rows, 2):
        row_color = 'FFFFFF'
        for key, color in card_colors.items():
            if key in item['사용카드']:
                row_color = color; break
        rfill = PatternFill('solid', start_color=row_color, end_color=row_color)
        for col, key in enumerate(headers, 1):
            val = item[key]
            cell = ws.cell(row=row_idx, column=col, value=val)
            cell.font = Font(name='Arial', size=10)
            cell.border = border
            cell.alignment = Alignment(vertical='center')
            cell.fill = rfill
            if key == '금액(원)':
                try:
                    cell.value = int(val)
                    cell.number_format = '#,##0'
                    cell.alignment = Alignment(horizontal='right', vertical='center')
                except: pass
    for col, w in enumerate([14, 35, 14, 10, 16, 30], 1):
        ws.column_dimensions[ws.cell(row=1, column=col).column_letter].width = w
    ws.row_dimensions[1].height = 25
    wb.save(path)

save_통합(kima_rows,
          os.path.join(KIMA_PATH, f'카드이용내역통합_{month}.xlsx'),
          {'하나': 'D4EDDA', '현대': 'D1ECF1', '삼성': 'F8D7DA', '국민': 'FFF3CD'})
print(f'[KIMA] 통합 완료: {len(kima_rows)}건')


# ══════════════════════════════════════════════════════════════
# ── MUNG: 신한카드 HTML 복호화 + 파싱 ────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[MUNG] 신한카드 처리 중...')
shinhan_path = glob.glob(os.path.join(MUNG_PATH, 'shcard*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{shinhan_path}')
    page.wait_for_timeout(2000)
    pw_input = page.query_selector('input[type="password"]')
    if pw_input:
        page.fill('input[type="password"]', PASSWORD_MUNG)
        page.click('input[type="submit"], button[type="submit"]')
        page.wait_for_timeout(2000)
    html_content = page.content()
    browser.close()

soup = BeautifulSoup(html_content, 'html.parser')
tables = soup.find_all('table')
tbl = tables[7]
mung_rows = []
skip_keywords = ['이용일자', '원금', '총합계', '합계']

for row in tbl.find_all('tr'):
    cells = [td.get_text(strip=True).replace('\u3000', '').replace('\xa0', '')
             for td in row.find_all(['td', 'th'])]
    if len(cells) < 3: continue
    if any(kw in cells[0] for kw in skip_keywords): continue
    if not (len(cells[0]) == 8 and cells[0].count('.') == 2): continue
    date = cells[0]
    card_info = cells[1]
    merchant = cells[2]
    amount_str = cells[5].replace(',', '') if len(cells) > 5 else '0'
    installment = cells[4] if len(cells) > 4 else ''
    pay_type = '할부' if installment and installment.strip() else '일시불'
    try: amount = int(amount_str)
    except: amount = 0
    if amount <= 0: continue
    mung_rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                      '금액(원)': amount, '구분': pay_type,
                      '할부기간': installment, '사용카드': f'신한카드 {card_info}'})

print(f'신한카드: {len(mung_rows)}건')


# ══════════════════════════════════════════════════════════════
# ── MUNG: 국민카드 엑셀 다운로드 + 파싱 ──────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[MUNG] 국민카드 처리 중...')
gookmin_mung_path = glob.glob(os.path.join(MUNG_PATH, 'KB*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(accept_downloads=True, ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{gookmin_mung_path}')
    page.wait_for_timeout(2000)
    page.fill('#password', PASSWORD_MUNG)
    page.wait_for_timeout(500)
    page.click('#confirm')
    page.wait_for_timeout(3000)
    page.click('text=이용내역')
    page.wait_for_timeout(2000)
    with page.expect_download() as dl:
        page.evaluate("save2Xls_new('usage')")
    download = dl.value
    kb_mung_xlsx = os.path.join(MUNG_PATH, download.suggested_filename or '국민카드_이용내역.xlsx')
    download.save_as(kb_mung_xlsx)
    browser.close()

mung_before = len(mung_rows)
df = pd.read_excel(kb_mung_xlsx, sheet_name=0, header=None)
for _, row in df.iloc[3:].iterrows():
    date = str(row[1]).strip() if pd.notna(row[1]) else ''
    if not date or date == 'nan' or date == '이용일자': continue
    merchant = str(row[4]).strip() if pd.notna(row[4]) else ''
    pay_type = str(row[3]).strip() if pd.notna(row[3]) else ''
    card_name = str(row[2]).strip() if pd.notna(row[2]) else ''
    installment_month = str(row[7]).strip() if pd.notna(row[7]) else ''
    installment_turn = str(row[8]).strip() if pd.notna(row[8]) else ''
    installment = ''
    if installment_turn and installment_turn != 'nan' and installment_month and installment_month != 'nan':
        installment = f'{installment_turn}회차/{installment_month}개월'
    # 할부면 row[9]=원금(월 청구분), 일시불이면 row[6]=이용금액
    if pay_type == '할부' and pd.notna(row[9]):
        try: amount = int(float(str(row[9]).replace(',', '')))
        except: amount = 0
    else:
        try: amount = int(float(str(row[6]).replace(',', '')))
        except: amount = 0
    if amount <= 0: continue
    mung_rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                      '금액(원)': amount, '구분': pay_type,
                      '할부기간': installment, '사용카드': f'국민카드 {card_name}'})

print(f'국민카드(mung): {len(mung_rows) - mung_before}건')

# ══════════════════════════════════════════════════════════════
# ── MUNG: 우리카드 HTML 복호화 + 파싱 ────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[MUNG] 우리카드 처리 중...')
woori_path = glob.glob(os.path.join(MUNG_PATH, 'WooriCard*.html'))[0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    context = browser.new_context(ignore_https_errors=True)
    page = context.new_page()
    page.goto(f'file://{woori_path}')
    page.wait_for_timeout(2000)
    pw_input = page.query_selector('input[type="password"]')
    if pw_input:
        page.fill('input[type="password"]', PASSWORD_MUNG)
        page.click('input[type="submit"], button[type="submit"], #confirm')
        page.wait_for_timeout(3000)
    # 카드이용내역 탭 클릭
    page.click('a.pcTabLink:has-text("카드이용내역")')
    page.wait_for_timeout(2000)
    html_content = page.content()
    browser.close()

soup = BeautifulSoup(html_content, 'html.parser')

# 카드이용내역 탭 영역 찾기
tab_area = soup.find('div', {'id': 'email02'}) or soup.find('div', {'id': 'pcTab02'})
if not tab_area:
    # 탭 id를 못 찾으면 전체에서 이용일자 테이블 탐색
    tab_area = soup

woori_before = len(mung_rows)
skip_keywords = ['이용일자', '합계', '소계', '납부하실']

for row in tab_area.find_all('tr'):
    cells = row.find_all(['td', 'th'])
    if len(cells) < 4:
        continue
    texts = [c.get_text(strip=True).replace('\xa0', '').replace('\u3000', '') for c in cells]

    # 날짜 패턴: YYYY.MM.DD 또는 YY.MM.DD
    date_raw = texts[0]
    if any(kw in date_raw for kw in skip_keywords):
        continue
    # 날짜 형식 확인 (예: 2026.01.13 또는 26.01.13)
    if not (('.' in date_raw) and len(date_raw) in [8, 10]):
        continue

    try:
        merchant_td = row.find('td', class_='tdleft')
        merchant = merchant_td.get_text(strip=True) if merchant_td else texts[1]

        # 금액: "납부하실 금액" 컬럼 — tdleft 제외한 숫자 td 탐색
        amount_str = '0'
        for td in row.find_all('td'):
            if 'tdleft' in td.get('class', []):
                continue
            val = td.get_text(strip=True).replace(',', '').replace('원', '')
            if val.isdigit() and int(val) > 0:
                amount_str = val
                break

        amount = int(amount_str)
        if amount <= 0:
            continue

        # 할부 정보: 기간/회차 컬럼
        installment_month = texts[3] if len(texts) > 3 else ''
        installment_turn  = texts[4] if len(texts) > 4 else ''
        if installment_month and installment_month.isdigit() and installment_turn and installment_turn.isdigit():
            pay_type    = '할부'
            installment = f'{installment_turn}회차/{installment_month}개월'
        else:
            pay_type    = '일시불'
            installment = ''

        mung_rows.append({
            '이용일자': normalize_date(date_raw),
            '가맹점':   merchant,
            '금액(원)': amount,
            '구분':     pay_type,
            '할부기간': installment,
            '사용카드': '우리카드',
        })
    except Exception as e:
        print(f'  우리카드 파싱 오류: {e} / {texts}')
        continue

print(f'우리카드: {len(mung_rows) - woori_before}건')

save_통합(mung_rows,
          os.path.join(MUNG_PATH, f'카드이용내역통합_{month}.xlsx'),
          {'신한': 'FFE8E8', '국민': 'FFF3CD', '우리': 'E8F4FD'})
print(f'[MUNG] 통합 완료: {len(mung_rows)}건')


# ══════════════════════════════════════════════════════════════
# ── BuBoo 매칭 ────────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[매칭] BuBoo 매칭 시작...')

# kima/mung 카드 통합 불러오기
card_rows = []
for user, path in [('kima', KIMA_PATH), ('mung', MUNG_PATH)]:
    xlsx = os.path.join(path, f'카드이용내역통합_{month}.xlsx')
    df = pd.read_excel(xlsx, sheet_name=0, header=0)
    df['이용자'] = user
    card_rows.append(df)
    print(f'{user}: {len(df)}건')

card_df = pd.concat(card_rows, ignore_index=True)
# 이용일자가 정규화 안 된 형식일 수 있으므로 normalize_date 한번 더 적용
card_df['날짜_정규화'] = pd.to_datetime(card_df['이용일자'].apply(normalize_date), errors='coerce')
card_df = card_df[card_df['날짜_정규화'].notna()].copy()
card_df['이용일자'] = card_df['날짜_정규화'].dt.strftime('%Y-%m-%d')
card_df['금액(원)'] = card_df['금액(원)'].astype(int)
card_df = card_df.rename(columns={'금액(원)': '카드금액'})

# user별 날짜 범위 계산 (카드 명세서의 최솟값~최댓값)
user_date_ranges = {}
for user in users:
    u_df = card_df[card_df["이용자"] == user]
    if u_df.empty:
        continue
    date_min_u = u_df["날짜_정규화"].min()
    date_max_u = u_df["날짜_정규화"].max()
    user_date_ranges[user] = (date_min_u, date_max_u)
    print(f"{user} 날짜 범위: {date_min_u.date()} ~ {date_max_u.date()}")

# BuBoo 불러오기
buboo_df = pd.read_csv(BUBOO_PATH, encoding='utf-8-sig', on_bad_lines='skip')
buboo_df['날짜_정규화'] = pd.to_datetime(buboo_df['날짜'].apply(normalize_date), errors='coerce')

# BuBoo 입력자 → user 매핑 (실제 입력자 이름에 맞게 수정)
buboo_user_map = {'멍뭉': 'mung', '기마': 'kima'}  # BuBoo 입력자 → user 매핑

filtered_parts = []
for buboo_name, user in buboo_user_map.items():
    if user not in user_date_ranges:
        continue
    date_min_u, date_max_u = user_date_ranges[user]
    part = buboo_df[
        (buboo_df['입력자'] == buboo_name) &
        (buboo_df['날짜_정규화'] >= date_min_u) &
        (buboo_df['날짜_정규화'] <= date_max_u)
    ].copy()
    print(f'BuBoo {buboo_name}({user}): {len(part)}건 ({date_min_u.date()} ~ {date_max_u.date()})')
    filtered_parts.append(part)

buboo_df = pd.concat(filtered_parts, ignore_index=True) if filtered_parts else buboo_df.iloc[0:0]
print(f'BuBoo (날짜 필터 후): {len(buboo_df)}건')

# 매칭 키
# 카드 이용자 → buboo 입력자 매핑 (역방향)
user_to_buboo = {'mung': '멍뭉', 'kima': '기마'}
card_df['_입력자키'] = card_df['이용자'].map(user_to_buboo).fillna(card_df['이용자'])
card_df['_match_key'] = card_df['날짜_정규화'].dt.strftime('%Y-%m-%d') + '_' + card_df['카드금액'].astype(str) + '_' + card_df['_입력자키']
buboo_df['_match_key'] = buboo_df['날짜_정규화'].dt.strftime('%Y-%m-%d') + '_' + buboo_df['금액'].astype(int).astype(str) + '_' + buboo_df['입력자'].astype(str)

card_key_counts = card_df['_match_key'].value_counts()
buboo_key_counts = buboo_df['_match_key'].value_counts()

merged = pd.merge(card_df.reset_index(drop=True), buboo_df.reset_index(drop=True),
                  on='_match_key', how='outer', suffixes=('_카드', '_BuBoo'))

def is_duplicate(key):
    if pd.isna(key): return ''
    c = card_key_counts.get(key, 0)
    b = buboo_key_counts.get(key, 0)
    return f'중복(카드:{c}/BuBoo:{b})' if c > 1 or b > 1 else ''

def match_status(row):
    has_card = pd.notna(row.get('이용일자'))
    has_buboo = pd.notna(row.get('메모'))
    if has_card and has_buboo: return '매칭'
    elif has_card: return '카드만'
    else: return 'BuBoo만'

merged['중복여부'] = merged['_match_key'].apply(is_duplicate)
merged['매칭상태'] = merged.apply(match_status, axis=1)

#이용자 비어있을 경우
subject_to_user = {'남편': 'mung', '아내': 'kima'}
buboo_to_user = {'멍뭉': 'mung', '기마': 'kima'}

def resolve_user(row):
    if pd.notna(row.get('이용자')):
        return row['이용자']
    입력자 = row.get('입력자', '')
    주체 = row.get('주체', '')
    입력자_user = buboo_to_user.get(입력자, '')
    주체_user = subject_to_user.get(주체, '')
    # 둘 다 있고 일치하면 그대로
    if 입력자_user and 주체_user:
        if 입력자_user == 주체_user:
            return 입력자_user
        else:
            return 주체_user  # 불일치 → 주체 기준
    # 주체가 우리 등 매핑 안되면 입력자 기준
    return 입력자_user or 주체_user or ''

merged['이용자'] = merged.apply(resolve_user, axis=1)

# ── 쿠팡 건 별도 재매칭 (날짜 + 금액만, 이용자 무관) ──────────
coupang_keywords = ['쿠팡', '로켓']

card_unmatched_idx = merged[
    (merged['매칭상태'] == '카드만') &
    merged['가맹점'].str.contains('|'.join(coupang_keywords), na=False)
].index

buboo_unmatched_idx = merged[
    (merged['매칭상태'] == 'BuBoo만') &
    merged['메모'].str.contains('|'.join(coupang_keywords), na=False)
].index

if len(card_unmatched_idx) > 0 and len(buboo_unmatched_idx) > 0:
    card_cp = merged.loc[card_unmatched_idx].copy()
    buboo_cp = merged.loc[buboo_unmatched_idx].copy()

    card_cp['_match_key2'] = pd.to_datetime(card_cp['날짜_정규화_카드'], errors='coerce').dt.strftime('%Y-%m-%d') + '_' + card_cp['카드금액'].astype(str)
    buboo_cp['_match_key2'] = pd.to_datetime(buboo_cp['날짜_정규화_BuBoo'], errors='coerce').dt.strftime('%Y-%m-%d') + '_' + buboo_cp['금액'].astype(int).astype(str)

    # 키가 겹치는 것만 재매칭
    common_keys = set(card_cp['_match_key2']) & set(buboo_cp['_match_key2'])

    drop_idx = []
    new_rows = []
    for key in common_keys:
        c_rows = card_cp[card_cp['_match_key2'] == key]
        b_rows = buboo_cp[buboo_cp['_match_key2'] == key]
        for (ci, crow), (bi, brow) in zip(c_rows.iterrows(), b_rows.iterrows()):
            merged_row = crow.copy()
            # BuBoo 정보 덮어쓰기
            for col in ['메모', '금액', '카테고리', '입력자', '주체', '입금/출금', '날짜_정규화_BuBoo']:
                if col in brow.index and pd.notna(brow[col]):
                    merged_row[col] = brow[col]
            merged_row['이용자'] = buboo_to_user.get(brow.get('입력자', ''), brow.get('입력자', ''))
            merged_row['매칭상태'] = '매칭'
            merged_row['중복여부'] = ''
            new_rows.append(merged_row)
            drop_idx += [ci, bi]

    if new_rows:
        merged = merged.drop(index=drop_idx)
        merged = pd.concat([merged, pd.DataFrame(new_rows)], ignore_index=True)
        print(f'쿠팡 재매칭: {len(new_rows)}건')

if '날짜_정규화_BuBoo' in merged.columns:
    merged['BuBoo날짜'] = pd.to_datetime(merged['날짜_정규화_BuBoo'], errors='coerce').dt.strftime('%Y-%m-%d')
else:
    merged['BuBoo날짜'] = ''

print(f'매칭: {len(merged[merged["매칭상태"]=="매칭"])}건')
print(f'카드만: {len(merged[merged["매칭상태"]=="카드만"])}건')
print(f'BuBoo만: {len(merged[merged["매칭상태"]=="BuBoo만"])}건')

# ── BuBoo날짜 처리 후, 엑셀 저장 전에 추가 ───────────────────
# 전월 파일에서 할부 카테고리 자동 매핑
prev_month_num = BASE_MONTH - 1 if BASE_MONTH > 1 else 12
prev_year = BASE_YEAR if BASE_MONTH > 1 else BASE_YEAR - 1
prev_month_str = f'{prev_month_num}월'
prev_file = os.path.join(ROOT, prev_month_str, f'카드_BuBoo_통합_{prev_month_str}.xlsx')

if os.path.exists(prev_file):
    prev_df = pd.read_excel(prev_file, sheet_name=0, header=0)
    # 전월 파일이 구버전(금액(원))일 수 있으므로 rename
    if '금액(원)' in prev_df.columns and '카드금액' not in prev_df.columns:
        prev_df = prev_df.rename(columns={'금액(원)': '카드금액'})
    # 필수 컬럼 없으면 건너뜀
    if '카테고리' not in prev_df.columns or '카드금액' not in prev_df.columns:
        print(f'전월 파일 컬럼 부족, 할부 매핑 건너뜀: {prev_df.columns.tolist()}')
        prev_installment = pd.DataFrame(columns=['가맹점', '카드금액', '카테고리'])
    else:
        # 할부 + 카테고리 있는 것만
        prev_installment = prev_df[
            (prev_df['구분'] == '할부') &
            prev_df['카테고리'].notna()
        ][['가맹점', '카드금액', '카테고리']].drop_duplicates(subset=['가맹점', '카드금액'])

    # 현재 파일에서 할부 + 카테고리 없는 행에 매핑
    for idx, row in merged.iterrows():
        if row.get('구분') != '할부':
            continue
        if pd.notna(row.get('카테고리')):
            continue
        # 1차: 가맹점 + 금액 정확 매칭
        match = prev_installment[
            (prev_installment['가맹점'] == row.get('가맹점')) &
            (prev_installment['카드금액'] == row.get('카드금액'))
        ]
        # 2차: 가맹점명 일치 + 금액 차이 1000원 미만인 경우 매칭 (할부 원단위 차이 대응)
        if match.empty:
            name_match = prev_installment[
                prev_installment['가맹점'] == row.get('가맹점')
            ]
            if not name_match.empty:
                this_amt = row.get('카드금액', 0) or 0
                prev_amt = name_match.iloc[0]['카드금액'] or 0
                if abs(float(this_amt) - float(prev_amt)) < 1000:
                    match = name_match
                    print(f'할부 카테고리 가맹점명 매칭 (금액 불일치): {row.get("가맹점")} 전월={prev_amt} / 이번달={this_amt}')
                else:
                    print(f'할부 가맹점명 있으나 금액 차이 1000원 이상 → 매칭 건너뜀: {row.get("가맹점")} 전월={prev_amt} / 이번달={this_amt}')
        if not match.empty:
            merged.at[idx, '카테고리'] = match.iloc[0]['카테고리']
            print(f'할부 카테고리 자동 매핑: {row.get("가맹점")} → {match.iloc[0]["카테고리"]}')

    print(f'전월 파일 참조 완료: {prev_file}')
else:
    print(f'전월 파일 없음 (건너뜀): {prev_file}')



# 최종 엑셀 저장
wb = Workbook()
ws = wb.active
ws.title = '통합매칭'

out_cols = [
    ('이용일자',   '이용일자'),
    ('이용자',     '이용자'),
    ('가맹점',     '가맹점'),
    ('카드금액',   '카드금액'),
    ('구분',       '구분'),
    ('할부기간',   '할부기간'),
    ('사용카드',   '사용카드'),
    ('BuBoo날짜', 'BuBoo날짜'),
    ('메모',       'BuBoo메모'),
    ('금액',       'BuBoo금액'),
    ('입금/출금',  '입금/출금'),
    ('카테고리',   '카테고리'),
    ('입력자',     '입력자'),
    ('주체',       '주체'),
    ('매칭상태',   '매칭상태'),
    ('중복여부',   '중복여부'),
]

headers = [h for _, h in out_cols]
border = make_border()
hfill = PatternFill('solid', start_color='2C3E50', end_color='2C3E50')
hfont = Font(bold=True, color='FFFFFF', name='Arial', size=10)

for col, h in enumerate(headers, 1):
    cell = ws.cell(row=1, column=col, value=h)
    cell.fill = hfill; cell.font = hfont
    cell.alignment = Alignment(horizontal='center', vertical='center')
    cell.border = border

status_colors = {'매칭': 'FFFFFF', '카드만': 'FFF3CD', 'BuBoo만': 'D1ECF1'}
dup_fill = PatternFill('solid', start_color='F8D7DA', end_color='F8D7DA')

for row_idx, (_, mrow) in enumerate(merged.iterrows(), 2):
    status = mrow.get('매칭상태', '')
    dup = mrow.get('중복여부', '')
    base_fill = PatternFill('solid', start_color=status_colors.get(status, 'FFFFFF'),
                            end_color=status_colors.get(status, 'FFFFFF'))
    for col, (src_col, _) in enumerate(out_cols, 1):
        val = mrow.get(src_col, '')
        if pd.isna(val): val = ''
        cell = ws.cell(row=row_idx, column=col, value=val)
        cell.font = Font(name='Arial', size=10)
        cell.border = border
        cell.alignment = Alignment(vertical='center')
        cell.fill = dup_fill if dup else base_fill
        if src_col in ['카드금액', '금액']:
            try:
                cell.value = int(float(val)) if val != '' else ''
                cell.number_format = '#,##0'
                cell.alignment = Alignment(horizontal='right', vertical='center')
            except: pass

for col, w in enumerate([14, 8, 30, 12, 8, 12, 25, 14, 25, 12, 12, 8, 8, 10, 20], 1):
    ws.column_dimensions[ws.cell(row=1, column=col).column_letter].width = w
ws.row_dimensions[1].height = 25

wb.save(OUTPUT_PATH)
print(f'\n✅ 전체 완료! 저장: {OUTPUT_PATH}')