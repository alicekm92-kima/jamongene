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
import base64

warnings.filterwarnings('ignore', category=UserWarning, module='openpyxl')


# ══════════════════════════════════════════════════════════════
# ── 설정 ──────────────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════
month = f'{datetime.now().month}월'   # 이번달 자동 설정 (fallback)
#month='2월'

# download_email_spendlist.py에서 저장한 월 파일이 있으면 우선 사용
_month_file = os.path.join(os.environ.get('HOUSEHOLD_LEDGER_ROOT', '/Users/hakyungkim/Documents/가계부'), '.current_month')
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
# 정산 연도: 1월에 12월분을 돌리면 작년 (연도 없는 MM/DD 날짜에 붙일 연도)
BASE_YEAR = datetime.now().year - 1 if int(month.replace('월', '')) > datetime.now().month else datetime.now().year
BASE_MONTH = int(month.replace('월', ''))

users = ['kima', 'mung']

PASSWORD_KIMA = '920915'   # kima 비밀번호
PASSWORD_MUNG = '901229'   # mung 비밀번호

ROOT = os.environ.get('HOUSEHOLD_LEDGER_ROOT', '/Users/hakyungkim/Documents/가계부')
HEADLESS = os.environ.get('HOUSEHOLD_HEADLESS', '0') == '1'
CHROMIUM_PATH = os.environ.get('HOUSEHOLD_CHROMIUM_PATH') or None


def find_file(folder, pattern, label):
    """명세서 파일 찾기. 없으면 경고 후 None (그 카드만 건너뜀)"""
    found = sorted(glob.glob(os.path.join(folder, pattern)))
    if not found:
        print(f'⚠️  {label}: {pattern} 파일 없음 → 건너뜀')
        return None
    return found[0]


def launch(p):
    return p.chromium.launch(headless=HEADLESS, executable_path=CHROMIUM_PATH)
HTML_ROOT = os.path.join(ROOT, 'html', month)

# kima: 하나/현대/삼성/국민  →  html/2월/
# mung: 신한/국민            →  html/2월/mung/
KIMA_PATH = os.path.join(HTML_ROOT, 'kima')
MUNG_PATH = os.path.join(HTML_ROOT, 'mung')

_buboo_files = sorted(glob.glob(os.path.join(ROOT, month, 'BuBoo*.csv')))
BUBOO_PATH = _buboo_files[0] if _buboo_files else None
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
# ── 공통: 카드 파싱 헬퍼 ──────────────────────────────────────
# ══════════════════════════════════════════════════════════════
SKIPPED = []   # 처리하지 못한 카드 (마지막에 요약 출력)


def to_int(val):
    try:
        return int(float(str(val).replace(',', '').replace('원', '').strip()))
    except (TypeError, ValueError):
        return 0


def nospace(text):
    return re.sub(r'\s+', '', text or '')


def read_kb_xlsx(xlsx_path):
    """국민카드 이용내역 xlsx → 통합 행 (kima/mung 공통 형식)"""
    rows = []
    df = pd.read_excel(xlsx_path, sheet_name=0, header=None)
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
        amount = to_int(row[9]) if pay_type == '할부' and pd.notna(row[9]) else to_int(row[6])
        if amount <= 0: continue
        rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                     '금액(원)': amount, '구분': pay_type,
                     '할부기간': installment, '사용카드': f'국민카드 {card_name}'})
    return rows


def download_kb_xlsx(html_path, password, save_dir, use_js):
    """국민카드 보안메일(HTML 첨부) 복호화 후 이용내역 엑셀 다운로드
    ※ 2026년부터 국민카드 개인 명세서는 HTML 첨부 대신 '전자문서명세서'(edoc.kbcard.com 링크)로
      오므로 HTML 첨부가 없으면 이 단계는 건너뛴다."""
    with sync_playwright() as p:
        browser = launch(p)
        context = browser.new_context(accept_downloads=True, ignore_https_errors=True)
        page = context.new_page()
        page.goto(f'file://{html_path}')
        page.wait_for_timeout(2000)
        page.fill('#password', password)
        page.wait_for_timeout(500)
        page.click('#confirm')
        page.wait_for_timeout(3000)
        page.click('text=이용내역')
        page.wait_for_timeout(2000)
        with page.expect_download() as dl:
            if use_js:
                page.evaluate("save2Xls_new('usage')")
            else:
                page.click('img[alt="엑셀파일저장"]')
        download = dl.value
        xlsx = os.path.join(save_dir, download.suggested_filename or '국민카드_이용내역.xlsx')
        download.save_as(xlsx)
        browser.close()
    return xlsx


def run_card(label, func, *args):
    """카드 하나 처리. 파일이 없거나 실패하면 경고만 남기고 다음 카드로 진행"""
    print(f'\n{label} 처리 중...')
    try:
        rows = func(*args)
    except Exception as e:
        print(f'❌ {label} 실패: {type(e).__name__}: {str(e)[:300]}')
        SKIPPED.append(f'{label} (오류: {type(e).__name__})')
        return []
    if rows is None:
        SKIPPED.append(f'{label} (명세서 파일 없음)')
        return []
    print(f'{label}: {len(rows)}건')
    return rows


# ══════════════════════════════════════════════════════════════
# ── KIMA: 하나카드 HTML 파싱 (암호 없음) ─────────────────────
# ══════════════════════════════════════════════════════════════
def parse_hana():
    hana_path = find_file(KIMA_PATH, 'hana*.html', '하나카드')
    if not hana_path:
        return None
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
        if not (txt_left and txt_right):
            continue
        spans = txt_left.find_all('li')
        merchant = spans[0].get_text(strip=True) if spans else ''
        date_spans = spans[1].find_all('span') if len(spans) > 1 else []
        date = date_spans[0].get_text(strip=True) if date_spans else ''
        pay_type = date_spans[1].get_text(strip=True) if len(date_spans) > 1 else ''
        # 이용내역 목록 외 영역(할부수수료 안내, 취소/캐시백 등)은 구분이 없거나 다름 → 제외
        # (할부수수료 안내에 같은 할부 건이 전체금액으로 한 번 더 나와 중복되던 문제)
        if pay_type not in ('일시불', '할부'):
            continue
        amount_tag = txt_right.find('em')
        amount = to_int(amount_tag.get_text(strip=True).replace(' ', '')) if amount_tag else 0

        installment = ''
        # 목록에 '온누리사용' 표시가 있거나 팝업 할인구분/이용혜택이 온누리면 제외
        is_onuri = '온누리' in txt_right.get_text()
        a_tag = li.find('a', class_='btn_pop')
        if a_tag:
            popup = soup.find('section', {'id': a_tag.get('href', '').replace('#', '')})
            if popup:
                for popup_li in popup.find_all('li', class_='li'):
                    t = popup_li.find('div', class_='t')
                    c = popup_li.find('div', class_='c')
                    if not (t and c):
                        continue
                    t_text = t.get_text()
                    if '청구회차/할부개월' in t_text:
                        installment = c.get_text(strip=True).replace(' ', '')
                    if ('이용혜택' in t_text or '할인구분' in t_text) and '온누리' in c.get_text():
                        is_onuri = True
                    if '청구원금' in t_text:
                        c_em = c.find('em')
                        parsed = to_int(c_em.get_text(strip=True) if c_em else c.get_text(strip=True))
                        if parsed > 0:
                            amount = parsed   # 할인/할부 반영된 이번 달 청구원금
        if is_onuri:
            continue  # 온누리 항목 제외
        hana_items.append([current_card, merchant, date, pay_type, installment, amount])

    save_simple_xlsx(
        hana_items,
        ['카드', '가맹점', '날짜', '구분', '할부기간', '금액(원)'],
        os.path.join(KIMA_PATH, f'하나카드_이용내역_{month}.xlsx'),
        '007AC3', [45, 35, 10, 10, 15, 15], amount_cols=[6]
    )

    rows = []
    for card_info, merchant, date, pay_type, installment, amount in hana_items:
        if amount <= 0: continue
        m = re.search(r'([\w\s]+하나카드[\w\s]*)', card_info)
        card_name = m.group(1).strip() if m else '하나카드'
        rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                     '금액(원)': amount, '구분': pay_type,
                     '할부기간': installment, '사용카드': card_name})
    return rows


# ══════════════════════════════════════════════════════════════
# ── 현대카드 HTML 복호화 + 파싱 (kima·mung 공통) ─────────────
# ══════════════════════════════════════════════════════════════
def parse_hyundai(folder, password):
    hyundai_path = find_file(folder, 'hyundai*.html', '현대카드')
    if not hyundai_path:
        return None
    with sync_playwright() as p:
        browser = launch(p)
        context = browser.new_context(ignore_https_errors=True)
        page = context.new_page()
        page.goto(f'file://{hyundai_path}')
        page.wait_for_timeout(2000)
        page.evaluate(f'document.getElementById("password").value = "{password}"')
        page.click('input[type="image"]')
        page.wait_for_timeout(3000)
        html_content = page.content()
        browser.close()

    soup = BeautifulSoup(html_content, 'html.parser')
    # 이용내역 표: 헤더 행이 '이용일 | 이용카드 | 이용가맹점 | 이용금액 ...'인 가장 안쪽 표.
    # (헤더가 '결제 원금'처럼 띄어 쓰여 있어 예전 '결제원금' 문자열 검색은
    #  해외이용 표를 잘못 골라 0건이 됐다)
    target_table = None
    for tr in soup.find_all('tr'):
        heads = [nospace(c.get_text()) for c in tr.find_all(['td', 'th'], recursive=False)]
        if heads[:4] == ['이용일', '이용카드', '이용가맹점', '이용금액'] and '결제원금' in heads:
            target_table = tr.find_parent('table')
            break
        # 2026-12 김영서 현대카드('개인카드명세서 상세내역', hcs.com): 빈 칸이 사이사이 끼어 있고
        # 할부·회차가 따로, 금액 열 이름이 '결제금액'
        filled = [h for h in heads if h]
        if filled[:4] == ['이용일', '이용카드', '이용가맹점', '이용금액'] and '결제금액' in filled:
            return parse_hyundai_detail(tr.find_parent('table'), folder)
    if target_table is None:
        raise ValueError('현대카드 이용내역 표를 찾지 못함')

    hyundai_headers = ['이용일', '이용카드', '이용가맹점', '이용금액', '할부/회차',
                       '적립/할인율(%)', '예상적립/할인', '결제원금', '결제후잔액', '수수료(이자)']
    hyundai_items = []
    for row in target_table.find_all('tr'):
        cells = [td.get_text(strip=True).replace('\xa0', ' ') for td in row.find_all(['td', 'th'], recursive=False)]
        if len(cells) != 10:
            continue
        if re.fullmatch(r'\d{2}/\d{2}', cells[0]):
            hyundai_items.append(cells)

    save_simple_xlsx(
        hyundai_items, hyundai_headers,
        os.path.join(folder, f'현대카드_이용내역_{month}.xlsx'),
        '1C1C1C', [10, 20, 30, 12, 10, 14, 14, 12, 12, 12], amount_cols=[4, 7, 8, 9, 10]
    )

    rows = []
    for cells in hyundai_items:
        amount = to_int(cells[7])          # 결제원금
        if amount <= 0 and '연회비' in cells[2]:
            amount = to_int(cells[9])      # 연회비는 원금 0, 수수료 칸에 금액
        if amount <= 0: continue
        installment_raw = cells[4]
        pay_type = '일시불' if installment_raw == '0/0' else '할부'
        installment = f'{installment_raw}회차' if installment_raw and installment_raw != '0/0' else ''
        rows.append({'이용일자': normalize_date(cells[0]), '가맹점': cells[2],
                     '금액(원)': amount, '구분': pay_type,
                     '할부기간': installment, '사용카드': f'현대카드 {cells[1]}'})
    return rows


def parse_hyundai_detail(table, folder):
    """현대카드 '상세내역' 형식: 빈 칸을 빼면
    이용일 | 이용카드 | 가맹점 | 이용금액 | 할부 | 회차 | 적립률 | 예상적립 | 결제금액 | 결제후잔액 | 수수료"""
    headers = ['이용일', '이용카드', '이용가맹점', '이용금액', '할부', '회차',
               '적립/할인율(%)', '예상적립/할인', '결제금액', '결제후잔액', '수수료(이자)']
    items = []
    for tr in table.find_all('tr'):
        cells = [c.get_text(strip=True).replace('\xa0', ' ') for c in tr.find_all(['td', 'th'], recursive=False)]
        if not cells or not re.fullmatch(r'\d{2}\.\d{2}', cells[0]):
            continue                      # 헤더·소계·합계 줄
        vals = cells[0::2]                # 사이사이 빈 칸 제거
        if len(vals) < 11:
            continue
        items.append(vals[:11])

    save_simple_xlsx(
        items, headers, os.path.join(folder, f'현대카드_이용내역_{month}.xlsx'),
        '1C1C1C', [10, 20, 30, 12, 8, 8, 14, 14, 12, 12, 12], amount_cols=[4, 9, 10, 11]
    )

    rows = []
    for v in items:
        amount = to_int(v[8])             # 결제금액(이번 달 청구분)
        if amount <= 0 and '연회비' in v[2]:
            amount = to_int(v[10])        # 연회비는 수수료 칸에 금액
        if amount <= 0:
            continue
        months, turn = to_int(v[4]), to_int(v[5])
        pay_type = '할부' if months > 0 else '일시불'
        installment = f'{turn}회차/{months}개월' if months > 0 else ''
        card = re.sub(r'^(본인|가족)\s*', '', v[1])
        rows.append({'이용일자': normalize_date(v[0].replace('.', '/')), '가맹점': v[2],
                     '금액(원)': amount, '구분': pay_type, '할부기간': installment,
                     '사용카드': card if card.startswith('현대카드') else f'현대카드 {card}'})
    return rows


# ══════════════════════════════════════════════════════════════
# ── KIMA: 삼성카드 엑셀 다운로드 ─────────────────────────────
# ※ 삼성카드 보안메일은 복호화할 때 bill.samsungcard.com 접속이 필요하다
# ══════════════════════════════════════════════════════════════
def parse_samsung():
    samsung_path = find_file(KIMA_PATH, 'samsung*.html', '삼성카드')
    if not samsung_path:
        return None
    with sync_playwright() as p:
        browser = launch(p)
        context = browser.new_context(accept_downloads=True, ignore_https_errors=True)
        # 엑셀 버튼은 새 창(팝업)을 띄우고 그 창에서 다운로드된다 → 모든 창의 다운로드를 받는다
        downloads = []
        context.on('page', lambda pg: pg.on('download', lambda d: downloads.append(d)))
        page = context.new_page()
        page.goto(f'file://{samsung_path}')
        page.wait_for_timeout(2000)
        page.fill('#password', PASSWORD_KIMA)
        page.wait_for_timeout(500)
        page.click('#confirm')
        page.wait_for_selector('button[_id="excelBtn"]', timeout=30000)
        page.wait_for_timeout(2000)
        page.click('button[_id="excelBtn"]')
        for _ in range(60):
            if downloads:
                break
            page.wait_for_timeout(500)
        if not downloads:
            raise TimeoutError('삼성카드 엑셀 다운로드가 시작되지 않음')
        download = downloads[0]
        samsung_xlsx = os.path.join(KIMA_PATH, download.suggested_filename or '삼성카드_이용내역.xlsx')
        download.save_as(samsung_xlsx)
        browser.close()
    print(f'삼성카드 다운로드 완료: {samsung_xlsx}')

    rows = []
    for sheet in ['일시불', '할부']:
        try:
            df = pd.read_excel(samsung_xlsx, sheet_name=sheet, header=None)
        except ValueError:
            print(f'  삼성카드 {sheet} 시트 없음 → 건너뜀')
            continue
        for _, row in df.iloc[3:].iterrows():
            date = str(row[0]).strip() if pd.notna(row[0]) else ''
            if not date or date == 'nan' or date == '이용일': continue
            amount = to_int(row[9])
            if amount <= 0: continue
            installment = ''
            if sheet == '할부':
                mth = to_int(row[7]) if pd.notna(row[7]) else 0
                turn = to_int(row[8]) if pd.notna(row[8]) else 0
                installment = f'{turn}회차/{mth}개월' if turn and mth else ''
            rows.append({'이용일자': normalize_date(date), '가맹점': str(row[2]).strip(),
                         '금액(원)': amount, '구분': sheet,
                         '할부기간': installment, '사용카드': f'삼성카드 {str(row[1]).strip()}'})
    return rows


# ══════════════════════════════════════════════════════════════
# ── 국민카드 (kima / mung) ────────────────────────────────────
# ══════════════════════════════════════════════════════════════
def read_url_file(folder, pattern):
    """download_email_spendlist.py가 저장한 명세서 링크(.url 텍스트 파일) 읽기"""
    found = sorted(glob.glob(os.path.join(folder, pattern)))
    if not found:
        return None
    with open(found[0], 'r', encoding='utf-8') as f:
        return f.read().strip() or None


def download_kb_edoc_pdf(url, password, save_dir):
    """국민카드 전자문서명세서(edoc.kbcard.com): 생년월일 입력 → PDF 받기
    (PDF 자체도 생년월일로 암호가 걸려 있음)"""
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_context(ignore_https_errors=True, locale='ko-KR').new_page()
        page.goto(url)
        page.wait_for_timeout(2000)
        page.fill('#passwd', password)
        with page.expect_navigation(timeout=30000):
            page.click('button.doc-spec__btn')
        page.wait_for_timeout(2000)
        b64, name = page.evaluate("""async () => {
            const r = await fetch(CONFIG.pdfUrl + '&stage=GET');
            const buf = new Uint8Array(await r.arrayBuffer());
            let s = ''; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
            return [btoa(s), CONFIG.pdfName];
        }""")
        browser.close()
    data = base64.b64decode(b64)
    if not data.startswith(b'%PDF'):
        raise ValueError('국민카드 전자문서 PDF를 받지 못함 (생년월일/링크 만료 확인)')
    pdf_path = os.path.join(save_dir, f'KB_{name or "이용대금명세서.pdf"}')
    with open(pdf_path, 'wb') as f:
        f.write(data)
    return pdf_path


# 국민카드 PDF '카드 이용내역' 숫자 칸의 오른쪽 끝 x좌표(pt). 숫자는 오른쪽 정렬이라
# 텍스트만으로는 수수료/포인트가 구분되지 않아 위치로 칸을 정한다.
KB_PDF_COLS = {'이용금액': 320, '할부': 354, '원금': 406, '수수료': 461, '잔액': 533, '포인트': 575}


def read_kb_pdf(pdf_path, password):
    """국민카드 전자문서 PDF → 통합 행 (예전 엑셀 방식과 같은 규칙: 할부=원금, 그 외=이용금액)"""
    import pdfplumber
    rows = []
    with pdfplumber.open(pdf_path, password=password) as pdf:
        for pg in pdf.pages:
            words = sorted(pg.extract_words(), key=lambda w: (w['top'], w['x0']))
            lines, cur = [], []
            for w in words:   # 같은 줄(세로 3pt 이내)끼리 묶기
                if cur and abs(w['top'] - cur[0]['top']) > 3:
                    lines.append(cur); cur = []
                cur.append(w)
            if cur:
                lines.append(cur)
            for line in lines:
                line.sort(key=lambda w: w['x0'])
                if not (line[0]['x0'] < 30 and re.fullmatch(r'\d{2}\.\d{2}\.\d{2}', line[0]['text'])):
                    continue
                if len(line) < 4:
                    continue
                date, card, pay_type = line[0]['text'], line[1]['text'], line[2]['text']
                merchant = ' '.join(w['text'] for w in line[3:] if w['x1'] < 285)
                cols = {}
                for w in line[3:]:
                    if w['x1'] < 285:
                        continue
                    col = min(KB_PDF_COLS, key=lambda k: abs(KB_PDF_COLS[k] - w['x1']))
                    cols[col] = w['text']
                installment = ''
                m = re.fullmatch(r'(\d+)/(\d+)', cols.get('할부', ''))
                if m:
                    installment = f'{m.group(1)}회차/{m.group(2)}개월'
                amount = to_int(cols.get('원금')) if pay_type == '할부' else to_int(cols.get('이용금액'))
                if amount <= 0:
                    continue
                rows.append({'이용일자': normalize_date(date), '가맹점': merchant,
                             '금액(원)': amount, '구분': pay_type,
                             '할부기간': installment, '사용카드': f'국민카드 {card}'})
    return rows


def parse_kb(folder, password, use_js, label):
    # 1) 예전 방식: 보안메일 HTML 첨부
    kb_path = sorted(glob.glob(os.path.join(folder, 'KB*.html')))
    if kb_path:
        xlsx = download_kb_xlsx(kb_path[0], password, folder, use_js)
        print(f'{label} 다운로드 완료: {xlsx}')
        return read_kb_xlsx(xlsx)
    # 2) 현재 방식: 전자문서명세서 링크 (download_email_spendlist.py가 KB_edoc.url로 저장)
    url = read_url_file(folder, 'KB_edoc*.url')
    if not url:
        print(f'⚠️  {label}: KB*.html / KB_edoc.url 둘 다 없음 → 건너뜀')
        return None
    pdf_path = download_kb_edoc_pdf(url, password, folder)
    print(f'{label} 전자문서 PDF 저장: {pdf_path}')
    return read_kb_pdf(pdf_path, password)


# ══════════════════════════════════════════════════════════════
# ── MUNG: 롯데카드 웹 명세서 (lottecard.co.kr, 생년월일 인증) ──
# ══════════════════════════════════════════════════════════════
def parse_lotte(folder, password):
    url = read_url_file(folder, 'lotte*.url')
    if not url:
        print('⚠️  [MUNG] 롯데카드: lotte.url 없음 → 건너뜀')
        return None
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_context(ignore_https_errors=True, locale='ko-KR',
                                   viewport={'width': 1280, 'height': 900}).new_page()
        page.on('dialog', lambda d: d.accept())
        page.goto(url, wait_until='domcontentloaded', timeout=60000)
        page.wait_for_timeout(4000)
        # 확인 버튼은 keyup으로 6자리가 입력돼야 활성화된다 → 실제 키 입력
        page.click('input[name="birth"]')
        page.keyboard.type(password, delay=60)
        page.wait_for_timeout(500)
        page.click('#confirmBtn')
        page.wait_for_load_state('domcontentloaded')
        page.wait_for_timeout(8000)
        page.click('text=상세내역')
        page.wait_for_timeout(5000)
        html_content = page.content()
        browser.close()
    with open(os.path.join(folder, f'롯데카드_상세내역_{month}.html'), 'w', encoding='utf-8') as f:
        f.write(html_content)

    soup = BeautifulSoup(html_content, 'html.parser')
    rows = []
    for li in soup.select('#usePaymentList ul.useCardList > li'):
        merchant_tag = li.find('strong', recursive=False)
        info = li.find('div', class_='info', recursive=False)
        if not (merchant_tag and info):
            continue
        parts = [sp.get_text(strip=True) for sp in info.find_all('span', recursive=False)]
        date = next((x for x in parts if re.fullmatch(r'\d{4}\.\d{2}\.\d{2}', x)), '')
        if not date:
            continue
        pay_type = '할부' if '할부' in parts else '일시불'
        card = parts[-1] if parts else ''
        amount = 0
        bil = li.find(id='specbilprn')           # 청구원금
        if bil:
            amount = to_int(bil.get_text(strip=True))
        if amount <= 0:
            em = li.find('em', recursive=False)
            amount = to_int(em.get_text(strip=True)) if em else 0
        if amount <= 0:
            continue
        installment = ''
        intmt = li.find(id='specintmt')          # 할부회차 (예: 2/3)
        m = re.search(r'(\d+)\s*/\s*(\d+)', intmt.get_text(strip=True)) if intmt else None
        if m:
            installment = f'{m.group(1)}회차/{m.group(2)}개월'
            pay_type = '할부'
        rows.append({'이용일자': date.replace('.', '-'), '가맹점': merchant_tag.get_text(strip=True),
                     '금액(원)': amount, '구분': pay_type,
                     '할부기간': installment, '사용카드': f'롯데카드 {card}'.strip()})
    return rows


# ══════════════════════════════════════════════════════════════
# ── 통합 xlsx 저장 ────────────────────────────────────────────
# ══════════════════════════════════════════════════════════════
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


# ══════════════════════════════════════════════════════════════
# ── 신한카드 HTML 파싱 (kima·mung 공통, 암호 입력란이 있을 때만 입력) ─
# ══════════════════════════════════════════════════════════════
def parse_shinhan(folder, password):
    files = sorted(glob.glob(os.path.join(folder, 'shcard*.html')))
    if not files:
        print('⚠️  신한카드: shcard*.html 파일 없음 → 건너뜀')
        return None
    rows = []
    for shinhan_path in files:
        rows += parse_shinhan_file(shinhan_path, password)
    return rows


def parse_shinhan_file(shinhan_path, password):
    """신한 명세서 첨부는 암호 없이 내역이 HTML에 그대로 들어 있다(euc-kr).
    브라우저를 거치지 않고 파일을 직접 읽는다. 암호 입력란이 있는 형식일 때만 브라우저로 연다."""
    raw = open(shinhan_path, 'rb').read()
    soup = BeautifulSoup(raw, 'html.parser', from_encoding='euc-kr')
    if soup.find('input', {'type': 'password'}):
        with sync_playwright() as p:
            browser = launch(p)
            page = browser.new_context(ignore_https_errors=True).new_page()
            page.goto(f'file://{shinhan_path}')
            page.wait_for_timeout(2000)
            page.fill('input[type="password"]', password)
            page.click('input[type="submit"], button[type="submit"]')
            page.wait_for_timeout(2000)
            soup = BeautifulSoup(page.content(), 'html.parser')
            browser.close()

    tables = soup.find_all('table')
    # '카드이용내역' 표 (이용일자 + 이용가맹점 헤더, 안쪽 표 없음). 못 찾으면 예전 위치(8번째)
    candidates = [t for t in tables
                  if '이용일자' in nospace(t.get_text()) and '이용가맹점' in nospace(t.get_text())
                  and not t.find('table')]
    tbl = candidates[0] if candidates else (tables[7] if len(tables) > 7 else None)
    rows = []
    if tbl is not None:
        skip_keywords = ['이용일자', '원금', '총합계', '합계']
        for row in tbl.find_all('tr'):
            cells = [re.sub(r'\s+', '', td.get_text(strip=True))
                     for td in row.find_all(['td', 'th'])]
            if len(cells) < 3: continue
            if any(kw in cells[0] for kw in skip_keywords): continue
            if not re.fullmatch(r'\d{2}\.\d{2}\.\d{2}', cells[0]): continue
            installment = cells[4] if len(cells) > 4 else ''
            pay_type = '할부' if installment else '일시불'
            amount = to_int(cells[5]) if len(cells) > 5 else 0   # 이번달 내실금액
            if amount <= 0: continue
            rows.append({'이용일자': normalize_date(cells[0]), '가맹점': cells[2],
                         '금액(원)': amount, '구분': pay_type,
                         '할부기간': installment, '사용카드': f'신한카드 {cells[1]}'})
    print(f'  {os.path.basename(shinhan_path)}: {len(rows)}건 (표 {len(tables)}개, 이용내역 표 후보 {len(candidates)}개)')
    if not rows:
        # 진단용: 0건이면 원인을 볼 수 있게 표 내용 일부를 출력
        title = soup.title.get_text(strip=True) if soup.title else ''
        print(f'  ⚠️ 신한 0건 진단: 제목="{title}", 크기={len(raw)}바이트')
        if tbl is not None:
            for row in tbl.find_all('tr')[:6]:
                print('    ', [td.get_text(strip=True)[:15] for td in row.find_all(['td', 'th'])][:7])
    return rows


# ══════════════════════════════════════════════════════════════
# ── MUNG: 우리카드 HTML 복호화 + 파싱 ────────────────────────
# ══════════════════════════════════════════════════════════════
def parse_woori():
    woori_path = find_file(MUNG_PATH, 'WooriCard*.html', '우리카드')
    if not woori_path:
        return None
    with sync_playwright() as p:
        browser = launch(p)
        context = browser.new_context(ignore_https_errors=True)
        page = context.new_page()
        page.goto(f'file://{woori_path}')
        page.wait_for_timeout(2000)
        pw_input = page.query_selector('input[type="password"]')
        if pw_input:
            page.fill('input[type="password"]', PASSWORD_MUNG)
            page.click('input[type="submit"], button[type="submit"], #confirm')
            page.wait_for_timeout(3000)
        page.click('a.pcTabLink:has-text("카드이용내역")')
        page.wait_for_timeout(2000)
        html_content = page.content()
        browser.close()

    soup = BeautifulSoup(html_content, 'html.parser')
    tab_area = soup.find('div', {'id': 'email02'}) or soup.find('div', {'id': 'pcTab02'}) or soup

    rows = []
    card_name = ''
    # 이용일자: MM/DD (현재 형식) 또는 YY.MM.DD / YYYY.MM.DD
    date_re = re.compile(r'\d{2}/\d{2}|\d{2}\.\d{2}\.\d{2}|\d{4}\.\d{2}\.\d{2}')
    for row in tab_area.find_all('tr'):
        cells = row.find_all(['td', 'th'])
        texts = [c.get_text(strip=True).replace('\xa0', '').replace('　', '') for c in cells]
        if len(cells) == 1 and 'txtImport' in (cells[0].get('class') or []):
            card_name = texts[0]          # 예: (V567)카드의정석2 SHOPPING+
            continue
        if len(cells) < 4 or not date_re.fullmatch(texts[0]):
            continue
        merchant_td = row.find('td', class_='tdleft')
        merchant = merchant_td.get_text(strip=True) if merchant_td else texts[1]

        # 금액: '납부하실 금액' 칸(txt-primary). 예전 방식(첫 양수 칸)은 이용금액 전체를 잡았다
        pay_td = row.find('td', class_='txt-primary')
        if pay_td:
            amount = to_int(pay_td.get_text(strip=True))
        else:
            amount = 0
            for td in row.find_all('td'):
                if 'tdleft' in (td.get('class') or []): continue
                val = to_int(td.get_text(strip=True))
                if val > 0:
                    amount = val; break
        if amount <= 0:
            continue

        installment_month = texts[3] if len(texts) > 3 else ''
        installment_turn = texts[4] if len(texts) > 4 else ''
        if installment_month.isdigit() and installment_turn.isdigit():
            pay_type = '할부'
            installment = f'{installment_turn}회차/{installment_month}개월'
        else:
            pay_type = '일시불'
            installment = ''
        rows.append({'이용일자': normalize_date(texts[0]), '가맹점': merchant,
                     '금액(원)': amount, '구분': pay_type,
                     '할부기간': installment,
                     '사용카드': f'우리카드 {card_name}'.strip()})
    return rows


# ══════════════════════════════════════════════════════════════
# ── 실행: 카드별 파싱 → 사람별 통합 ───────────────────────────
# ══════════════════════════════════════════════════════════════
print('\n[KIMA] 카드 처리')
kima_rows = []
kima_rows += run_card('[KIMA] 하나카드', parse_hana)
kima_rows += run_card('[KIMA] 현대카드', parse_hyundai, KIMA_PATH, PASSWORD_KIMA)
kima_rows += run_card('[KIMA] 삼성카드', parse_samsung)
kima_rows += run_card('[KIMA] 국민카드', parse_kb, KIMA_PATH, PASSWORD_KIMA, False, '[KIMA] 국민카드')
kima_rows += run_card('[KIMA] 신한카드', parse_shinhan, KIMA_PATH, PASSWORD_KIMA)   # 2026-12 추가
save_통합(kima_rows,
          os.path.join(KIMA_PATH, f'카드이용내역통합_{month}.xlsx'),
          {'하나': 'D4EDDA', '현대': 'D1ECF1', '삼성': 'F8D7DA', '국민': 'FFF3CD', '신한': 'FFE8E8'})
print(f'[KIMA] 통합 완료: {len(kima_rows)}건')

print('\n[MUNG] 카드 처리')
mung_rows = []
mung_rows += run_card('[MUNG] 신한카드', parse_shinhan, MUNG_PATH, PASSWORD_MUNG)
mung_rows += run_card('[MUNG] 국민카드', parse_kb, MUNG_PATH, PASSWORD_MUNG, True, '[MUNG] 국민카드')
mung_rows += run_card('[MUNG] 우리카드', parse_woori)
mung_rows += run_card('[MUNG] 롯데카드', parse_lotte, MUNG_PATH, PASSWORD_MUNG)
mung_rows += run_card('[MUNG] 현대카드', parse_hyundai, MUNG_PATH, PASSWORD_MUNG)   # 2026-12 추가
save_통합(mung_rows,
          os.path.join(MUNG_PATH, f'카드이용내역통합_{month}.xlsx'),
          {'신한': 'FFE8E8', '국민': 'FFF3CD', '우리': 'E8F4FD', '롯데': 'F3E5F5', '현대': 'D1ECF1'})
print(f'[MUNG] 통합 완료: {len(mung_rows)}건')

if SKIPPED:
    print('\n⚠️  처리하지 못한 카드 (수동 확인 필요):')
    for s in SKIPPED:
        print(f'   - {s}')

if not BUBOO_PATH:
    print(f'\n⚠️  BuBoo CSV 없음 ({os.path.join(ROOT, month)}) → 카드 통합까지만 하고 종료')
    raise SystemExit(0)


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
# 전월 파일에서 할부 카테고리 자동 매핑 (규칙: tools/carry_installment_category.py)
import sys as _sys
_sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
from carry_installment_category import find_prev_file, apply_to_dataframe

prev_month_str = f'{BASE_MONTH - 1 if BASE_MONTH > 1 else 12}월'
prev_file = None
# 1월이면 작년 12월: 연말 정리 전엔 가계부/12월, 정리 후엔 가계부/{작년}/12월
_prev_folders = [os.path.join(ROOT, prev_month_str)]
if BASE_MONTH == 1:
    _prev_folders.append(os.path.join(ROOT, str(BASE_YEAR - 1), prev_month_str))
for prev_folder in _prev_folders:
    print(f'전월 할부 카테고리 찾기: {prev_folder}')
    prev_file = find_prev_file(prev_folder, prev_month_str)
    if prev_file:
        break
if prev_file:
    n = apply_to_dataframe(merged, prev_file)
    print(f'할부 카테고리 {n}건 입력 (전월 파일: {prev_file})')
else:
    print(f'전월 통합 파일 없음 (할부 카테고리 건너뜀): {_prev_folders}')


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