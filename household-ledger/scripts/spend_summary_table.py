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
OUTPUT_PATH = os.path.join(ROOT, '가계부_요약.xlsx')

# ── 용돈 설정 ─────────────────────────────────────────────────
MONTHLY_ALLOWANCE = 300000        # 매달 받는 용돈 (kima/mung 공통)
MEAL_ALLOWANCE_PER_DAY = 8500     # 멍뭉 식비 일당
WORK_DAYS = int(input('이번달 근무일수 입력: '))

# ── 전월 잔액: 요약 파일 전월 시트에서 자동으로 읽어오기 ───────
prev_month_num = int(month.replace('월', '')) - 1
prev_month_str = f'{prev_month_num}월' if prev_month_num > 0 else '12월'

PREV_BALANCE = {'kima': 0, 'mung': 0}

# 1월이면 전월(12월) 시트를 작년 요약에서 찾음: 연말 정리 전엔 가계부_요약.xlsx, 정리 후엔 {작년}/가계부_요약.xlsx
PREV_PATH = OUTPUT_PATH
if prev_month_num <= 0:
    _now = datetime.now()
    _settle_year = _now.year - 1 if int(month.replace('월', '')) > _now.month else _now.year
    _archived = os.path.join(ROOT, str(_settle_year - 1), '가계부_요약.xlsx')
    _has_prev = False
    if os.path.exists(OUTPUT_PATH):
        _wb = load_workbook(OUTPUT_PATH, read_only=True)
        _has_prev = prev_month_str in _wb.sheetnames
        _wb.close()
    if not _has_prev and os.path.exists(_archived):
        PREV_PATH = _archived
        print(f'전월 잔액: 작년 요약 파일에서 읽음 → {_archived}')

if os.path.exists(PREV_PATH):
    try:
        wb_prev = load_workbook(PREV_PATH, read_only=True)
        if prev_month_str in wb_prev.sheetnames:
            ws_prev = wb_prev[prev_month_str]
            # yd_headers = ['이용자','전월잔액','용돈지급','식비정산','입금정산','용돈지출','잔액']
            # 잔액은 7번째 컬럼 (index 6)
            for row_vals in ws_prev.iter_rows(values_only=True):
                if row_vals and row_vals[0] in ('kima', 'mung'):
                    try:
                        PREV_BALANCE[row_vals[0]] = int(row_vals[6])
                    except (TypeError, ValueError):
                        pass
            wb_prev.close()
            print(f'전월({prev_month_str}) 잔액 자동 불러옴: kima={PREV_BALANCE["kima"]:,} / mung={PREV_BALANCE["mung"]:,}')
        else:
            wb_prev.close()
            print(f'전월 시트({prev_month_str}) 없음 → 수동 입력')
            PREV_BALANCE['kima'] = int(input('kima 전월 잔액 입력: '))
            PREV_BALANCE['mung'] = int(input('mung 전월 잔액 입력: '))
    except Exception as e:
        print(f'전월 잔액 읽기 실패: {e} → 수동 입력')
        PREV_BALANCE['kima'] = int(input('kima 전월 잔액 입력: '))
        PREV_BALANCE['mung'] = int(input('mung 전월 잔액 입력: '))
else:
    print('요약 파일 없음 → 수동 입력')
    PREV_BALANCE['kima'] = int(input('kima 전월 잔액 입력: '))
    PREV_BALANCE['mung'] = int(input('mung 전월 잔액 입력: '))

# ── 집계 함수 ─────────────────────────────────────────────────
def make_summary(input_path, output_path, month, prev_balance, monthly_allowance, meal_per_day, work_days):
    df = pd.read_excel(input_path, sheet_name=0, header=0)

    # 금액: 카드금액 우선, 없으면 BuBoo금액
    df['금액'] = pd.to_numeric(df['카드금액'], errors='coerce').combine_first(
                 pd.to_numeric(df['BuBoo금액'], errors='coerce')).fillna(0)

    df['카테고리'] = df['카테고리'].fillna('미분류')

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
                return 주체_user  # 불일치 → 주체 기준
        return 입력자_user or 주체_user or ''

    df['이용자'] = df.apply(resolve_user, axis=1)

    total = df['금액'].sum()
    cat_summary = df.groupby('카테고리')['금액'].sum().sort_values(ascending=False).reset_index()
    yongdon_df = df[df['카테고리'] == '용돈']
    yongdon_out = yongdon_df[yongdon_df['입금/출금'] != '입금'] if '입금/출금' in yongdon_df.columns else yongdon_df
    yongdon_summary = yongdon_out.groupby('이용자')['금액'].sum().reset_index()
    yongdon_summary.columns = ['이용자', '용돈금액']

    # ── 스타일 헬퍼 ───────────────────────────────────────────
    thin = Side(style='thin', color='CCCCCC')
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    def style_header(cell, color='2C3E50'):
        cell.fill = PatternFill('solid', start_color=color, end_color=color)
        cell.font = Font(bold=True, color='FFFFFF', name='Arial', size=10)
        cell.alignment = Alignment(horizontal='center', vertical='center')
        cell.border = border

    def style_cell(cell, bold=False, align='left', number_fmt=None, bg=None):
        cell.font = Font(bold=bold, name='Arial', size=10)
        cell.alignment = Alignment(horizontal=align, vertical='center')
        cell.border = border
        if number_fmt:
            cell.number_format = number_fmt
        if bg:
            cell.fill = PatternFill('solid', start_color=bg, end_color=bg)

    # ── 파일 열기 or 새로 만들기 ──────────────────────────────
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
    alt = ['FFFFFF', 'F2F3F4']

    # ── 1. 총액 ───────────────────────────────────────────────
    ws.cell(row=row, column=1, value=f'📊 {month} 지출 요약').font = Font(bold=True, name='Arial', size=13)
    row += 2

    style_header(ws.cell(row=row, column=1), '2C3E50')
    ws.cell(row=row, column=1, value='구분')
    style_header(ws.cell(row=row, column=2), '2C3E50')
    ws.cell(row=row, column=2, value='금액')
    row += 1

    style_cell(ws.cell(row=row, column=1), bold=True, bg='EBF5FB')
    ws.cell(row=row, column=1, value='총 지출')
    style_cell(ws.cell(row=row, column=2), bold=True, align='right', number_fmt='#,##0', bg='EBF5FB')
    ws.cell(row=row, column=2, value=total)
    row += 2

    # ── 2. 카테고리별 총액 ────────────────────────────────────
    ws.cell(row=row, column=1, value='📂 카테고리별 지출').font = Font(bold=True, name='Arial', size=11)
    row += 1

    style_header(ws.cell(row=row, column=1), '1A5276')
    ws.cell(row=row, column=1, value='카테고리')
    style_header(ws.cell(row=row, column=2), '1A5276')
    ws.cell(row=row, column=2, value='금액')
    row += 1

    for i, (_, r) in enumerate(cat_summary.iterrows()):
        bg = alt[i % 2]
        style_cell(ws.cell(row=row, column=1), bg=bg)
        ws.cell(row=row, column=1, value=r['카테고리'])
        style_cell(ws.cell(row=row, column=2), align='right', number_fmt='#,##0', bg=bg)
        ws.cell(row=row, column=2, value=r['금액'])
        row += 1

    style_cell(ws.cell(row=row, column=1), bold=True, bg='D5D8DC')
    ws.cell(row=row, column=1, value='합계')
    style_cell(ws.cell(row=row, column=2), bold=True, align='right', number_fmt='#,##0', bg='D5D8DC')
    ws.cell(row=row, column=2, value=cat_summary['금액'].sum())
    row += 2

    # ── 3. 이용자별 용돈 총액 + 잔액 ────────────────────────
    meal_allowance = meal_per_day * work_days

    # 입금 + 카테고리=용돈인 경우 용돈 정산액에 추가
    if '입금/출금' in df.columns:
        income_yongdon = df[(df['입금/출금'] == '입금') & (df['카테고리'] == '용돈')]
        income_by_user = income_yongdon.groupby('이용자')['금액'].sum().to_dict()
    else:
        income_by_user = {}

    yongdon_rows = []
    for user in ['kima', 'mung']:
        spent = yongdon_summary[yongdon_summary['이용자'] == user]['용돈금액'].sum()
        prev = prev_balance.get(user, 0)
        allowance = monthly_allowance
        meal = meal_allowance if user == 'mung' else 0
        income = income_by_user.get(user, 0)
        balance = prev + allowance + meal + income - spent
        yongdon_rows.append({
            '이용자': user, '전월잔액': prev, '용돈지급': allowance,
            '식비정산': meal, '입금정산': income, '용돈지출': spent, '잔액': balance,
        })

    ws.cell(row=row, column=1, value='💰 이용자별 용돈').font = Font(bold=True, name='Arial', size=11)
    row += 1

    yd_headers = ['이용자', '전월잔액', '용돈지급', '식비정산', '입금정산', '용돈지출', '잔액']
    for ci, h in enumerate(yd_headers, 1):
        style_header(ws.cell(row=row, column=ci), '117A65')
        ws.cell(row=row, column=ci, value=h)
    row += 1

    for i, r in enumerate(yongdon_rows):
        bg = alt[i % 2]
        for ci, key in enumerate(yd_headers, 1):
            val = r[key]
            cell = ws.cell(row=row, column=ci, value=val)
            if ci == 1:
                style_cell(cell, bg=bg)
            else:
                style_cell(cell, align='right', number_fmt='#,##0', bg=bg)
                if key == '잔액' and val < 0:
                    cell.font = Font(bold=True, color='C0392B', name='Arial', size=10)
        row += 1

    totals = {
        '이용자': '합계',
        '전월잔액': sum(r['전월잔액'] for r in yongdon_rows),
        '용돈지급': sum(r['용돈지급'] for r in yongdon_rows),
        '식비정산': sum(r['식비정산'] for r in yongdon_rows),
        '입금정산': sum(r['입금정산'] for r in yongdon_rows),
        '용돈지출': sum(r['용돈지출'] for r in yongdon_rows),
        '잔액':    sum(r['잔액'] for r in yongdon_rows),
    }
    for ci, key in enumerate(yd_headers, 1):
        cell = ws.cell(row=row, column=ci, value=totals[key])
        style_cell(cell, bold=True,
                   align='left' if ci == 1 else 'right',
                   number_fmt=None if ci == 1 else '#,##0',
                   bg='D5D8DC')
    row += 2

    note = ws.cell(row=row, column=1,
                   value=f'※ 멍뭉 식비정산: {meal_per_day:,}원 × {work_days}일 = {meal_allowance:,}원')
    note.font = Font(name='Arial', size=9, color='7F8C8D', italic=True)
    row += 1

    # ── 4. 미분류 항목 상세 ───────────────────────────────────
    misclass_df = df[df['카테고리'] == '미분류'][['이용일자', '이용자', '가맹점', '금액']].copy()
    if not misclass_df.empty:
        row += 2
        ws.cell(row=row, column=1, value='❓ 미분류 항목').font = Font(bold=True, name='Arial', size=11)
        row += 1
        for h, col in [('이용일자', 1), ('이용자', 2), ('가맹점', 3), ('금액', 4)]:
            style_header(ws.cell(row=row, column=col), '922B21')
            ws.cell(row=row, column=col, value=h)
        row += 1
        for i, (_, r) in enumerate(misclass_df.iterrows()):
            bg = alt[i % 2]
            style_cell(ws.cell(row=row, column=1), bg=bg)
            ws.cell(row=row, column=1, value=str(r['이용일자'])[:10])
            style_cell(ws.cell(row=row, column=2), bg=bg)
            ws.cell(row=row, column=2, value=r['이용자'])
            style_cell(ws.cell(row=row, column=3), bg=bg)
            ws.cell(row=row, column=3, value=r['가맹점'])
            style_cell(ws.cell(row=row, column=4), align='right', number_fmt='#,##0', bg=bg)
            ws.cell(row=row, column=4, value=r['금액'])
            row += 1
        ws.column_dimensions['C'].width = 30
        ws.column_dimensions['D'].width = 16

    # 열 너비
    ws.column_dimensions['A'].width = 20
    ws.column_dimensions['B'].width = 16
    for ci in range(3, 8):
        ws.column_dimensions[ws.cell(row=1, column=ci).column_letter].width = 14
    ws.row_dimensions[1].height = 22

    wb.save(output_path)
    print(f'✅ 저장 완료: {output_path} (시트: {month})')
    print(f'총액: {total:,.0f}원')
    for r in yongdon_rows:
        print(f'{r["이용자"]} 용돈 잔액: {r["잔액"]:,.0f}원')


make_summary(INPUT_PATH, OUTPUT_PATH, month, PREV_BALANCE, MONTHLY_ALLOWANCE, MEAL_ALLOWANCE_PER_DAY, WORK_DAYS)