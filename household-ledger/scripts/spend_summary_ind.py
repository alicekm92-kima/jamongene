import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
import os
from datetime import datetime

# ── 설정 ──────────────────────────────────────────────────────
ROOT = '/Users/hakyungkim/Documents/가계부'

# download_email_spendlist.py에서 저장한 월 파일이 있으면 우선 사용
_month_file = os.path.join(ROOT, '.current_month')
if os.path.exists(_month_file):
    with open(_month_file, 'r') as _f:
        month = _f.read().strip() or f'{datetime.now().month}월'
else:
    month = f'{datetime.now().month}월'
#month = '2월'
print(f'[설정] 사용 월: {month}')
INPUT_PATH = os.path.join(ROOT, month, f'카드_BuBoo_통합_{month}.xlsx')


# ── 스타일 헬퍼 ───────────────────────────────────────────────
def make_border():
    thin = Side(style='thin', color='CCCCCC')
    return Border(left=thin, right=thin, top=thin, bottom=thin)

def style_header(cell, border, color='2C3E50'):
    cell.fill = PatternFill('solid', start_color=color, end_color=color)
    cell.font = Font(bold=True, color='FFFFFF', name='Arial', size=10)
    cell.alignment = Alignment(horizontal='center', vertical='center')
    cell.border = border

def style_cell(cell, border, bold=False, align='left', number_fmt=None, bg=None):
    cell.font = Font(bold=bold, name='Arial', size=10)
    cell.alignment = Alignment(horizontal=align, vertical='center')
    cell.border = border
    if number_fmt:
        cell.number_format = number_fmt
    if bg:
        cell.fill = PatternFill('solid', start_color=bg, end_color=bg)


# ── 내역 테이블 출력 헬퍼 ─────────────────────────────────────
def write_table(ws, row, data_df, border, alt, is_income=False):
    headers = ['이용일자', '가맹점/내역', '금액', '구분', '사용카드/메모', '매칭상태']
    header_color = '1A7A44' if is_income else '117A65'

    for ci, h in enumerate(headers, 1):
        c = ws.cell(row=row, column=ci, value=h)
        style_header(c, border, header_color)
    row += 1

    total = 0
    for i, (_, r) in enumerate(data_df.iterrows()):
        bg = alt[i % 2]
        amount = r.get('금액', 0)
        if pd.isna(amount):
            amount = 0

        merchant = r.get('가맹점', '')
        if pd.isna(merchant) or str(merchant).strip() == '':
            merchant = r.get('BuBoo메모', '')

        card = r.get('사용카드', '')
        memo = r.get('BuBoo메모', '')
        card_memo = card if pd.notna(card) and str(card).strip() != '' else memo

        vals = [
            str(r.get('이용일자', ''))[:10],
            str(merchant) if pd.notna(merchant) else '',
            float(amount),
            str(r.get('구분', '')) if pd.notna(r.get('구분')) else '',
            str(card_memo) if pd.notna(card_memo) else '',
            str(r.get('매칭상태', '')) if pd.notna(r.get('매칭상태')) else '',
        ]

        for ci, val in enumerate(vals, 1):
            cell = ws.cell(row=row, column=ci, value=val)
            style_cell(cell, border, bg=bg)
            if ci == 3:
                cell.number_format = '#,##0'
                cell.alignment = Alignment(horizontal='right', vertical='center')
                if is_income:
                    cell.font = Font(color='1A7A44', name='Arial', size=10)

        total += float(amount)
        row += 1

    # 합계 행
    for ci in range(1, 7):
        cell = ws.cell(row=row, column=ci)
        style_cell(cell, border, bold=True, bg='D5D8DC')
    ws.cell(row=row, column=2, value='합계')
    c = ws.cell(row=row, column=3, value=total)
    c.number_format = '#,##0'
    c.alignment = Alignment(horizontal='right', vertical='center')
    if is_income:
        c.font = Font(bold=True, color='1A7A44', name='Arial', size=10)
    row += 1

    return row, total


# ── 용돈 상세 시트 생성 함수 ──────────────────────────────────
def make_user_yongdon(df, user, month, output_path):
    border = make_border()
    alt = ['FFFFFF', 'F2F3F4']

    user_df = df[(df['이용자'] == user) & (df['카테고리'] == '용돈')].copy()
    user_df = user_df.sort_values('이용일자').reset_index(drop=True)

    # 입금/출금 분리
    if '입금/출금' in user_df.columns:
        user_out = user_df[user_df['입금/출금'] != '입금'].copy()
        user_in  = user_df[user_df['입금/출금'] == '입금'].copy()
    else:
        user_out = user_df.copy()
        user_in  = pd.DataFrame()

    # 파일 열기 or 새로 만들기
    if os.path.exists(output_path):
        wb = load_workbook(output_path)
        if month in wb.sheetnames:
            del wb[month]
    else:
        wb = Workbook()
        if 'Sheet' in wb.sheetnames:
            del wb['Sheet']

    ws = wb.create_sheet(title=month)
    row = 1

    # 제목
    ws.cell(row=row, column=1, value=f'💰 {user} 용돈 사용내역 ({month})').font = Font(bold=True, name='Arial', size=13)
    row += 2

    # ── 지출 섹션 ─────────────────────────────────────────────
    ws.cell(row=row, column=1, value='💸 지출').font = Font(bold=True, name='Arial', size=11)
    row += 1
    row, out_total = write_table(ws, row, user_out, border, alt, is_income=False)
    row += 2

    # ── 입금 섹션 (있을 때만) ─────────────────────────────────
    in_total = 0
    if not user_in.empty:
        ws.cell(row=row, column=1, value='💰 입금').font = Font(bold=True, name='Arial', size=11)
        row += 1
        row, in_total = write_table(ws, row, user_in, border, alt, is_income=True)
        row += 2

    # ── 순 지출 요약 ──────────────────────────────────────────
    ws.cell(row=row, column=1, value='📊 요약').font = Font(bold=True, name='Arial', size=11)
    row += 1

    summary_data = [
        ('지출 합계', out_total, False),
        ('입금 합계', in_total, True),
        ('순 지출',   out_total - in_total, False),
    ]
    for label, val, green in summary_data:
        style_cell(ws.cell(row=row, column=1), border, bold=True, bg='EBF5FB')
        ws.cell(row=row, column=1, value=label)
        c = ws.cell(row=row, column=2, value=val)
        style_cell(c, border, bold=True, align='right', number_fmt='#,##0', bg='EBF5FB')
        if green:
            c.font = Font(bold=True, color='1A7A44', name='Arial', size=10)
        row += 1

    # 열 너비
    col_widths = [14, 35, 14, 10, 30, 10]
    for ci, w in enumerate(col_widths, 1):
        ws.column_dimensions[ws.cell(row=1, column=ci).column_letter].width = w
    ws.row_dimensions[1].height = 22

    wb.save(output_path)
    print(f'✅ {user} 저장 완료: {output_path} (시트: {month})')
    print(f'   지출: {out_total:,.0f}원 / 입금: {in_total:,.0f}원 / 순지출: {out_total - in_total:,.0f}원')


# ── 실행 ──────────────────────────────────────────────────────
df = pd.read_excel(INPUT_PATH, sheet_name=0, header=0)

# 금액 컬럼 계산
df['금액'] = pd.to_numeric(df['카드금액'], errors='coerce').combine_first(
             pd.to_numeric(df['BuBoo금액'], errors='coerce')).fillna(0)

# 이용자 채우기 (주체 우선, 불일치시 주체 기준, 주체 매핑 없으면 입력자 기준)
subject_to_user = {'남편': 'mung', '아내': 'kima'}
buboo_to_user = {'멍뭉': 'mung', '기마': 'kima'}

def resolve_user(row):
    if pd.notna(row.get('이용자')) and row.get('이용자') != '':
        return row['이용자']
    입력자 = row.get('입력자', '')
    주체 = row.get('주체', '')
    입력자_user = buboo_to_user.get(입력자, '')
    주체_user = subject_to_user.get(주체, '')
    if 입력자_user and 주체_user:
        if 입력자_user == 주체_user:
            return 입력자_user
        else:
            return 주체_user
    return 입력자_user or 주체_user or ''

df['이용자'] = df.apply(resolve_user, axis=1)
df['카테고리'] = df['카테고리'].fillna('미분류')

for user in ['kima', 'mung']:
    output_path = os.path.join(ROOT, f'용돈사용액_{user}.xlsx')
    make_user_yongdon(df, user, month, output_path)