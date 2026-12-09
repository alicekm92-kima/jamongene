"""
전월 통합 파일에서 할부 건의 카테고리를 이번 달로 끌어옵니다.

할부는 매달 같은 가맹점·비슷한 금액으로 다시 청구되므로, 전월에 사람이 넣어 둔 카테고리를
그대로 이어 씁니다. merge_spendlist.py(run_step1)가 통합 파일을 만들 때 자동으로 호출하며,
이미 만든 통합 파일에 따로 실행할 수도 있습니다.

규칙
  - 대상: 이번 달 `구분`이 '할부'이고 `카테고리`가 비어 있는 행 (이미 있는 카테고리는 건드리지 않음)
  - 1차: 가맹점(공백 무시) + 카드금액 일치
  - 2차: 가맹점 일치 + 금액 차이 1,000원 미만 (마지막 회차 원단위 차이 등)
  - 전월 파일 찾기: {전월} 폴더의 `카드_BuBoo_통합_{전월}*.xlsx` 중 카테고리가 들어간 할부 행이
    가장 많은 파일 (원본, `_구매매칭_자동분류.xlsx` 등 별도 저장본 모두 후보, .bak 제외)

사용법
  python3 carry_installment_category.py ~/Documents/가계부/12월/카드_BuBoo_통합_12월.xlsx --inplace
  python3 carry_installment_category.py 통합_12월.xlsx --prev 통합_11월_구매매칭_자동분류.xlsx --out 결과.xlsx
"""
import argparse
import glob
import os
import re
import shutil
import sys

import pandas as pd

TOLERANCE = 1000
SHEET = '통합매칭'


def _key(name):
    return re.sub(r'\s+', '', str(name or '')).lower()


def _blank(v):
    return v is None or (isinstance(v, float) and pd.isna(v)) or str(v).strip() in ('', 'nan')


def _num(v):
    try:
        return float(str(v).replace(',', ''))
    except (TypeError, ValueError):
        return None


def read_table(path):
    xl = pd.ExcelFile(path)
    sheet = SHEET if SHEET in xl.sheet_names else xl.sheet_names[0]
    df = pd.read_excel(xl, sheet_name=sheet, header=0)
    if '금액(원)' in df.columns and '카드금액' not in df.columns:
        df = df.rename(columns={'금액(원)': '카드금액'})
    return df


def installment_categories(df):
    """전월 표 → [(가맹점키, 금액, 카테고리)] (할부 + 카테고리 있는 행만)"""
    need = {'가맹점', '카드금액', '구분', '카테고리'}
    if not need.issubset(df.columns):
        return []
    out, seen = [], set()
    for _, r in df.iterrows():
        if str(r['구분']).strip() != '할부' or _blank(r['카테고리']):
            continue
        k = (_key(r['가맹점']), _num(r['카드금액']))
        if k in seen:
            continue
        seen.add(k)
        out.append((k[0], k[1], str(r['카테고리']).strip()))
    return out


def find_prev_file(folder, month_str):
    """카테고리가 들어간 할부 행이 가장 많은 전월 통합 파일 (없으면 None)"""
    pattern = os.path.join(folder, f'카드_BuBoo_통합_{month_str}*.xlsx')
    best, best_n = None, -1
    for path in sorted(glob.glob(pattern), key=os.path.getmtime, reverse=True):
        if os.path.basename(path).startswith('~$'):
            continue
        try:
            n = len(installment_categories(read_table(path)))
        except Exception as e:
            print(f'  전월 후보 읽기 실패, 건너뜀: {path} ({e})')
            continue
        print(f'  전월 후보: {os.path.basename(path)} (카테고리 있는 할부 {n}건)')
        if n > best_n:
            best, best_n = path, n
    return best


def lookup(prev, merchant, amount):
    """→ (카테고리, 메시지) 또는 (None, 메시지)"""
    mk, amt = _key(merchant), _num(amount)
    same = [p for p in prev if p[0] == mk]
    if not same:
        return None, None
    for _, pamt, cat in same:
        if amt is not None and pamt is not None and pamt == amt:
            return cat, f'할부 카테고리 자동 매핑: {merchant} → {cat}'
    close = [p for p in same if amt is not None and p[1] is not None and abs(p[1] - amt) < TOLERANCE]
    if close:
        _, pamt, cat = min(close, key=lambda p: abs(p[1] - amt))
        return cat, f'할부 카테고리 자동 매핑(금액 차이): {merchant} 전월={pamt:,.0f} / 이번달={amt:,.0f} → {cat}'
    return None, f'할부 가맹점은 있으나 금액 차이 {TOLERANCE:,}원 이상 → 건너뜀: {merchant} 이번달={amount}'


def apply_to_dataframe(df, prev_path):
    """merge_spendlist.py 용: df의 할부 빈 카테고리를 채우고 채운 건수를 돌려줌"""
    prev = installment_categories(read_table(prev_path))
    filled = 0
    for idx, row in df.iterrows():
        if str(row.get('구분', '')).strip() != '할부' or not _blank(row.get('카테고리')):
            continue
        cat, msg = lookup(prev, row.get('가맹점'), row.get('카드금액'))
        if msg:
            print('  ' + msg)
        if cat:
            df.at[idx, '카테고리'] = cat
            filled += 1
    return filled


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('spendlist', help='이번 달 통합 파일 (xlsx)')
    ap.add_argument('--prev', help='전월 파일 (생략하면 전월 폴더에서 자동 선택)')
    ap.add_argument('--inplace', action='store_true', help='원본을 덮어씀 (.bak 백업 생성)')
    ap.add_argument('--out', help='결과 파일 경로')
    ap.add_argument('--dry-run', action='store_true', help='저장하지 않고 결과만 출력')
    a = ap.parse_args()

    src = os.path.expanduser(a.spendlist)
    prev_path = a.prev and os.path.expanduser(a.prev)
    if not prev_path:
        m = re.search(r'(\d{1,2})월', os.path.basename(src))
        if not m:
            sys.exit('파일명에서 월을 찾지 못했습니다. --prev 로 전월 파일을 지정하세요.')
        pm = int(m.group(1)) - 1 or 12
        root = os.path.dirname(os.path.dirname(os.path.abspath(src)))
        folder = os.path.join(root, f'{pm}월')
        prev_path = find_prev_file(folder, f'{pm}월')
        if not prev_path and pm == 12:  # 연말 정리 후엔 가계부/{작년}/12월
            years = sorted(glob.glob(os.path.join(root, '[0-9][0-9][0-9][0-9]', '12월')))
            if years:
                folder = years[-1]
                prev_path = find_prev_file(folder, '12월')
        if not prev_path:
            sys.exit(f'전월 통합 파일이 없습니다: {folder}')
    print(f'전월 파일: {prev_path}')

    # 서식을 유지하려고 openpyxl로 카테고리 칸만 고침
    from openpyxl import load_workbook
    wb = load_workbook(src)
    ws = wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]
    head = {str(c.value).strip(): c.column for c in ws[1] if c.value is not None}
    amt_col = head.get('카드금액') or head.get('금액(원)')
    if not all(k in head for k in ('가맹점', '구분', '카테고리')) or not amt_col:
        sys.exit(f'필요한 열(가맹점·카드금액·구분·카테고리)이 없습니다: {list(head)}')

    prev = installment_categories(read_table(prev_path))
    filled = skipped = 0
    for r in range(2, ws.max_row + 1):
        if str(ws.cell(r, head['구분']).value or '').strip() != '할부':
            continue
        cell = ws.cell(r, head['카테고리'])
        if not _blank(cell.value):
            continue
        cat, msg = lookup(prev, ws.cell(r, head['가맹점']).value, ws.cell(r, amt_col).value)
        if msg:
            print('  ' + msg)
        if cat:
            cell.value = cat
            filled += 1
        else:
            skipped += 1
    print(f'할부 카테고리 입력 {filled}건, 못 찾음 {skipped}건')

    if a.dry_run:
        return
    if a.inplace:
        shutil.copy2(src, src + '.bak')
        out = src
    else:
        out = os.path.expanduser(a.out) if a.out else src[:-5] + '_할부카테고리.xlsx'
    wb.save(out)
    print(f'저장: {out}')


if __name__ == '__main__':
    main()
