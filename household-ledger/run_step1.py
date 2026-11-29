"""
run_step1.py
가계부 Step 0 + Step 1 자동 실행

실행:
    cd /hakyungkim/문서/Dev/spendlist
    python run_step1.py

완료 후:
    카드_BuBoo_통합_{월}.xlsx 열어서 카테고리 직접 입력 후 저장
    → python run_step2.py 실행
"""

import subprocess
import sys
import os
from datetime import datetime

SCRIPTS_DIR = os.path.join(os.path.dirname(__file__), 'scripts')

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

def main():
    month = f'{datetime.now().month}월'

    print('\n' + '='*50)
    print(f'  가계부 정산 Step 1 시작 ({month})')
    print('='*50)

    # Step 0: 메일 다운로드
    run('download_email_spendlist.py', 'Step 0. 카드 명세서 + BuBoo 메일 다운로드')

    # Step 1: 카드 + BuBoo 통합
    run('merge_spendlist.py', 'Step 1. 카드 + BuBoo 통합')

    # 완료 안내
    root = os.path.expanduser('~/Documents/가계부')
    output_file = os.path.join(root, month, f'카드_BuBoo_통합_{month}.xlsx')

    print(f"""
{'='*50}
  Step 1 완료!
{'='*50}

📂 다음 파일을 열어 카테고리를 직접 입력해주세요:
   {output_file}

✏️  컨펌 작업 순서:
   1. 파일 열기
   2. '카테고리' 컬럼 직접 입력 (미분류 항목 전부 처리)
   3. 노란색(카드만) / 하늘색(BuBoo만) 항목 확인 및 정리
   4. 파일 저장 후 닫기

완료되면 아래 명령어를 실행하세요:
   python run_step2.py
""")

if __name__ == '__main__':
    main()