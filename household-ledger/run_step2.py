"""
run_step2.py
가계부 Step 2 + Step 3 + Step 4 자동 실행

실행 전 확인:
    카드_BuBoo_통합_{월}.xlsx 에 카테고리 입력 및 저장 완료 여부

실행:
    cd /hakyungkim/문서/Dev/spendlist
    python run_step2.py
"""

import subprocess
import sys
import os
from datetime import datetime

SCRIPTS_DIR = os.path.join(os.path.dirname(__file__), 'scripts')
ROOT = os.path.expanduser('~/Documents/가계부')

def get_month():
    month_file = os.path.join(ROOT, '.current_month')
    if os.path.exists(month_file):
        with open(month_file, 'r') as f:
            saved = f.read().strip()
        if saved:
            print(f'[설정] .current_month에서 읽어옴: {saved}')
            return saved
    month = f'{datetime.now().month}월'
    print(f'[설정] .current_month 없음 → 이번달 사용: {month}')
    return month

def run(script_name, label):
    script_path = os.path.join(SCRIPTS_DIR, script_name)
    print(f'\n{"="*50}')
    print(f'▶ {label}')
    print(f'{"="*50}')
    result = subprocess.run([sys.executable, script_path])
    if result.returncode != 0:
        print(f'\n❌ {label} 실패 (종료코드 {result.returncode})')
        print('오류를 확인하고 다시 실행해주세요.')
        sys.exit(1)
    print(f'✅ {label} 완료')

def confirm_ready():
    month = get_month()
    root = ROOT
    output_file = os.path.join(root, month, f'카드_BuBoo_통합_{month}.xlsx')

    print('\n' + '='*50)
    print(f'  가계부 정산 Step 2 시작 ({month})')
    print('='*50)
    print(f'\n확인 파일: {output_file}')
    print('\n⚠️  카테고리 입력 및 파일 저장이 완료되었나요?')
    print('   완료되지 않으면 집계 결과가 올바르지 않습니다.\n')

    while True:
        answer = input('계속 진행하시겠습니까? (y/n): ').strip().lower()
        if answer == 'y':
            break
        elif answer == 'n':
            print('\n중단합니다. 파일 확인 후 다시 실행해주세요.')
            sys.exit(0)
        else:
            print('y 또는 n 을 입력해주세요.')

def main():
    month = get_month()

    # 시작 전 수동 컨펌 확인
    confirm_ready()

    # Step 2: 지출 요약 테이블 (근무일수/전월잔액 입력 포함 — 스크립트 내에서 input)
    run('spend_summary_table.py', 'Step 2. 지출 요약 테이블 생성')

    # Step 3: 개인별 용돈 상세
    run('spend_summary_ind.py', 'Step 3. 개인별 용돈 상세 생성')

    # Step 4: 메일 발송
    run('send_email.py', 'Step 4. 메일 발송')

    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env'))
    except ImportError:
        pass
    recipient = os.environ.get('HOUSEHOLD_REPORT_RECIPIENT', '(.env 확인)')

    print(f"""
{'='*50}
  가계부 정산 완료! 🎉 ({month})
{'='*50}

📧 메일 발송 완료: {recipient}
""")

if __name__ == '__main__':
    main()