# 월간 가계부 실행 안내

이 문서는 매달 **카드 명세서·BuBoo 통합 → 쿠팡/네이버 구매내역 매칭 → 카테고리 자동입력 → 사람 검토 → 요약**을 같은 순서로 실행하기 위한 안내다. 비밀번호와 `.env` 값은 문서·터미널 출력·Git에 적지 않는다.

## 0. 한 번만 준비

실행 위치는 운영 폴더다. Git 저장소의 변경을 반영할 때는 승인된 파일만 복사하고, 운영 폴더의 `.env`는 절대 덮어쓰지 않는다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m playwright install chromium   # 명세서 복호화용 브라우저 (새 가상환경이면 필수)
.venv/bin/python -m compileall run_step1.py run_step2.py scripts tools
```

아래 명령에서 `PY=.venv/bin/python`으로 둔다. 이미 같은 가상환경이 있으면 다시 만들지 않는다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
```

## 1. 카드 명세서와 BuBoo 통합

`run_step1.py`가 Gmail 받은편지함의 명세서와 최신 BuBoo 첨부를 저장하고, 카드 이용내역과 BuBoo를 통합한다. 메일 삭제·이동·읽음 처리는 하지 않는다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
$PY run_step1.py
```

- 입력: Gmail 받은편지함의 명세서와 제목에 `buboo`가 있는 최신 메일 1건.
- 출력:
  - `~/Documents/가계부/html/{월}/kima/카드이용내역통합_{월}.xlsx`
  - `~/Documents/가계부/html/{월}/mung/카드이용내역통합_{월}.xlsx`
  - `~/Documents/가계부/{월}/카드_BuBoo_통합_{월}.xlsx`
- 할부 카테고리 자동입력: 통합 파일을 만들 때 전월 폴더의 `카드_BuBoo_통합_{전월}*.xlsx` 중 카테고리가 들어간 할부가 가장 많은 파일(원본·`_구매매칭_자동분류.xlsx` 등)을 골라, 이번 달 할부 중 같은 가맹점(공백 무시)이면서 금액이 같거나 1,000원 미만 차이인 행에 전월 카테고리를 넣는다. 출력의 `전월 후보`, `할부 카테고리 N건 입력`과 `금액 차이 … 건너뜀` 줄을 확인한다. 새로 시작한 할부는 사람이 넣는다.
- 확인: 끝의 `처리하지 못한 카드`가 없어야 한다. 카드별 건수·합계를 명세서 청구 합계와 대조한다. 취소 건은 [MAIL_READING.md](MAIL_READING.md) 3장의 설명처럼 차이가 날 수 있다.
- 사람 작업: Gmail 앱 비밀번호가 든 `.env`를 준비하고, 카드사 추가인증 또는 보안문서가 뜨면 직접 처리한다.

> 10일 이후 실행 시 전달분 명세서를 놓칠 수 있으므로, 자세한 검색 규칙과 카드별 확인 방법은 [MAIL_READING.md](MAIL_READING.md)를 따른다.

## 2. 쿠팡·네이버 구매내역 수집

Chrome에서 두 사이트에 먼저 로그인한다. 수집은 북마크바의 실제 북마클릿을 누른다. 원본 코드는 `bookmarklets/`에 보관한다.

### 2-0. 저장소의 JS로 Chrome 북마클릿 다시 만들기

각 파일의 맨 위 설명 주석을 제외한 실행 코드를 한 줄 `javascript:` URL로 만든다. 아래 명령은 URL을 **한 줄로 URL 인코딩**해 출력한다. 출력의 `javascript:` 접두어는 그대로 유지하고, URL 전체를 Chrome 북마크의 URL 칸에 붙여 넣는다.

```bash
cd /Users/hakyungkim/Documents/Dev/jamongene/household-ledger
python3 - <<'PY'
from pathlib import Path
from urllib.parse import quote

for bookmark_name, filename in [
    ('쿠팡결제내역다운로드', 'bookmarklets/coupang_orders.js'),
    ('네이버결제내역다운로드', 'bookmarklets/naverpay_orders.js'),
]:
    source = Path(filename).read_text(encoding='utf-8')
    code = source[source.index('*/') + 2:].strip()
    print(bookmark_name)
    print('javascript:' + quote(code, safe="()!*'._-"))
PY
```

1. Chrome 북마크바에서 북마크를 새로 만든다.
2. 이름은 각각 **`쿠팡결제내역다운로드`**, **`네이버결제내역다운로드`**로 지정한다.
3. 위 출력에서 해당 이름 다음 줄의 URL을 붙여 넣고 저장한다.
4. 2-1의 해당 주문내역 페이지에서 북마크를 눌러 정상 팝업이 뜨는지 1페이지로 시험한다.

주석을 포함한 `.js` 파일 전체를 URL 칸에 붙여 넣으면 안 된다. Chrome에 붙여 넣는 값은 위 명령이 만든 한 줄뿐이다.

### 2-1. 수집 시작

1. 쿠팡 주문목록을 연다: `https://mc.coupang.com/ssr/desktop/order/list`
2. 북마크바에서 **`쿠팡결제내역다운로드`**를 누른다.
3. 팝업에 필요한 시작일보다 이전 주문까지 닿을 페이지 수를 입력한다. 예: 20페이지.
4. 네이버페이 결제내역 1페이지를 연다: `https://pay.naver.com/pc/history?page=1`
5. 북마크바에서 **`네이버결제내역다운로드`**를 누른다.
6. 팝업에 해당 연도, 시작 페이지(`1`), 끝 페이지(예: `20`)를 입력한다.

> **연도가 바뀌는 달(1월 실행) 주의:** 네이버 수집기는 화면에 연도가 없는 결제에 팝업에 입력한 연도를 붙인다. 12월과 1월 결제가 섞이는 기간이면 한 번에 받지 말고, 12월분은 전년도(예: `2026`)로, 1월분은 올해(예: `2027`)로 나눠 받은 뒤 2-2에서 각각 필터링한다. 받은 CSV의 `결제일시`와 `일시 원문`을 비교해 연도가 맞는지 확인한다.

로그인이나 추가인증은 사람이 직접 처리한다. 수집 중에는 페이지를 이동하거나 탭을 닫지 않는다.

- 다운로드 위치: Chrome 기본 다운로드 폴더(`~/Downloads`).
- 원본 파일명: `쿠팡주문_{페이지수}페이지_{timestamp}.csv`, `네이버결제_{연도}_{시작}-{끝}페이지.csv`.
- 원본 열:
  - 쿠팡: `주문일`, `상품명`, `표시금액`, `수집 페이지 순서`
  - 네이버: `결제일시`, `결제처·상품명`, `금액`, `상태`, `일시 원문`, `페이지`
- 확인: 다운로드가 끝나고 CSV가 열리는지, 날짜 범위가 최신 주문부터 요청한 시작일까지 포함되는지 확인한다. 수집기는 날짜 필터가 아니라 **페이지 수**로 동작한다.

### 2-2. 월간 기간으로 필터링하고 표준 폴더에 저장

수집 CSV에는 앞뒤 날짜가 섞일 수 있으므로, 매칭 전에 정확한 기간으로 필터링한다. 아래 예시는 `2026-10-10`부터 `2026-11-20`까지이며, 경로와 날짜만 바꿔 실행한다. 이 단계가 끝나면 `match_spendlist.py` 기본 입력 폴더에 CSV가 있다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
MONTH=11월   # 대상 월. 수집 CSV는 월별 하위폴더에 둔다(지난달 CSV가 매칭 후보에 섞이지 않게)
mkdir -p ~/Documents/coupang_orders/$MONTH ~/Documents/naverpay_orders/$MONTH

SRC='~/Downloads/쿠팡주문_*페이지_*.csv' OUT=~/Documents/coupang_orders/$MONTH/쿠팡주문_2026-10-10_2026-11-20.csv START=2026-10-10 END=2026-11-20 $PY - <<'PY'
import glob, os, pandas as pd
src = max(glob.glob(os.path.expanduser(os.environ['SRC'])), key=os.path.getmtime)
df = pd.read_csv(src, encoding='utf-8-sig')
date = pd.to_datetime(df['주문일'], errors='coerce').dt.date
df.loc[(date >= pd.Timestamp(os.environ['START']).date()) & (date <= pd.Timestamp(os.environ['END']).date())].to_csv(os.path.expanduser(os.environ['OUT']), index=False, encoding='utf-8-sig')
PY

SRC='~/Downloads/네이버결제_*페이지*.csv' OUT=~/Documents/naverpay_orders/$MONTH/네이버결제_2026-10-10_2026-11-20.csv START=2026-10-10 END=2026-11-20 $PY - <<'PY'
import glob, os, pandas as pd
src = max(glob.glob(os.path.expanduser(os.environ['SRC'])), key=os.path.getmtime)
df = pd.read_csv(src, encoding='utf-8-sig')
date = pd.to_datetime(df['결제일시'], errors='coerce').dt.date
df.loc[(date >= pd.Timestamp(os.environ['START']).date()) & (date <= pd.Timestamp(os.environ['END']).date())].to_csv(os.path.expanduser(os.environ['OUT']), index=False, encoding='utf-8-sig')
PY
```

- 표준 입력 폴더: `~/Documents/coupang_orders/{월}/`, `~/Documents/naverpay_orders/{월}/`. 상위 폴더에 CSV를 직접 두지 않는다.
- 두 블록 모두 `~/Downloads`에서 가장 최근에 받은 파일을 쓴다. 다운로드 직후 실행하거나 `SRC`를 실제 파일명으로 지정한다.
- 확인: 각 CSV의 행 수와 최소·최대 날짜가 요청 기간 안인지 확인한다. 빈 파일이면 수집 페이지 수 또는 로그인 상태를 먼저 확인한다.
- 사람 작업: 필터 날짜, 다운로드 파일명, 페이지 수를 해당 월에 맞게 바꾼다. 연도가 바뀌는 달은 네이버를 연도별로 나눠 받는다(2-1 참고).

## 3. 구매내역 매칭

`--inplace`는 요약 단계가 읽는 원본 통합 파일을 갱신하고 `.bak`를 만든다. 결과를 별도 파일로 남기고 싶으면 `--inplace` 대신 `--out`을 사용하되, `run_step2.py` 전에 검토본을 원본 통합 파일로 반영해야 한다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
MONTH=11월
INPUT=~/Documents/가계부/$MONTH/카드_BuBoo_통합_$MONTH.xlsx
$PY tools/match_spendlist.py "$INPUT" --inplace \
  --coupang ~/Documents/coupang_orders/$MONTH/'*.csv' \
  --naver ~/Documents/naverpay_orders/$MONTH/'*.csv'
```

- 입력: `카드_BuBoo_통합_{월}.xlsx`, `~/Documents/coupang_orders/{월}/*.csv`, `~/Documents/naverpay_orders/{월}/*.csv` (경로를 명시해 지난달 CSV를 제외).
- 출력: 원본 통합 파일 갱신, 백업 `*.xlsx.bak`, 리포트 `카드_BuBoo_통합_{월}_리포트.csv`, 필요 시 `검토_네이버포인트`·`삭제_네이버취소` 시트.
- 확인: 실행 출력의 대상 카드 행·매칭·미매칭 수를 기록한다. 리포트에서 `미매칭`, `추정`, 사용되지 않은 구매내역, 네이버 취소를 확인한다. 추정 매칭은 상품합계가 카드금액의 70~130%인 경우이므로 사람이 확인한다. 네이버는 목록 금액에 배송비가 빠져 있어, 남은 카드 행에 3,000/3,500/4,000원을 더해 같은 날 맞는 결제가 하나뿐이면 `(배송비 +3,000) 상품명`으로 메모한다. 리포트의 `배송비 추정`은 확인하고, `배송비 후보 모호`는 네이버 결제 상세에서 배송비를 보고 직접 채운다. 금액을 바꾸려면 `--ship-fees 2500,3000`, 끄려면 `--ship-fees ''`.

## 4. 카테고리 자동입력

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
MONTH=11월
INPUT=~/Documents/가계부/$MONTH/카드_BuBoo_통합_$MONTH.xlsx
$PY tools/categorize_spendlist.py "$INPUT" --inplace
```

- 입력·출력: 3단계의 같은 통합 파일(원본을 갱신하고 `.bak` 생성).
- 확인: `카테고리 입력 N건`, `규칙 없음 N건`, `기존 카테고리 유지 N건`을 기록한다. `규칙 없는 가맹점` 목록은 다음 달 RULES 후보로만 검토한다.
- 사람 작업: 기존 카테고리, 추정 매칭, 미매칭, 네이버 포인트 검토 시트, 카드만/BuBoo만 항목을 검토한다. 자동입력되지 않은 항목만 사람이 채운다.

### 4-1. (필요할 때만) 이미 만든 통합 파일에 할부 카테고리 다시 넣기

1단계에서 전월 파일이 없었거나 전월 카테고리를 나중에 채웠다면 따로 실행한다. 비어 있는 할부 카테고리만 채우고, 사람이 넣은 카테고리는 바꾸지 않는다.

```bash
$PY tools/carry_installment_category.py "$INPUT" --inplace            # 전월 파일 자동 선택
$PY tools/carry_installment_category.py "$INPUT" --inplace --prev ~/Documents/가계부/10월/카드_BuBoo_통합_10월.xlsx
```

## 5. 사람 검토 후 요약·메일 발송

통합 파일을 저장한 후에만 실행한다. 실행 중 전월 잔액과 근무일수 등을 묻는다. 메일 발송이 포함되어 있으므로 내용 확인 후 실행한다.

### 5-0. 사람이 수동분류한 파일 반영

사람이 카테고리를 손본 파일을 따로 보내거나 다른 이름으로 저장했다면, 요약 전에 원본 이름으로 반영한다. 요약 스크립트와 다음 달 할부 카테고리·전월 참조는 원본 이름 `카드_BuBoo_통합_{월}.xlsx`를 읽기 때문이다.

1. 가장 최근의 수동분류본을 고른다(Gmail 첨부면 수신 시각, 폴더면 수정 시각). 어느 파일인지 애매하면 사람에게 묻는다.
2. `~/Documents/가계부/{월}/카드_BuBoo_통합_{월}_수동분류완.xlsx`로 저장한다.
3. 원본을 `카드_BuBoo_통합_{월}_자동분류전.xlsx`로 백업한다(이미 있으면 덮어쓰지 않는다).
4. 수동분류본을 원본 이름 `카드_BuBoo_통합_{월}.xlsx`로 복사한다. 스크립트는 고치지 않는다.
5. `~/Documents/가계부/.current_month`가 대상 월(예: `11월`)인지 확인한다. 다음 달에 실행하면 기본값이 그 달로 잡힌다.

### 5-1. 요약 확인 후 발송

`run_step2.py`는 요약 직후 확인 없이 메일을 보낸다. 사람이 숫자를 먼저 보려면 `scripts/spend_summary_table.py`, `scripts/spend_summary_ind.py`를 차례로 실행해 결과를 보고하고, 사람이 "보내"라고 하면 `scripts/send_email.py`만 실행한다.

- 근무일수: 휴직 등으로 0일 수 있다. 사람에게 받은 값을 넣는다(멍뭉 식비정산 = 8,500 × 근무일수).
- 전월 잔액: `가계부_요약.xlsx`의 전월 시트에서 자동으로 읽는다. 사람이 합의해 조정한 값이 있으면 그 값을 쓴다(예: 2026-11 멍뭉 전월잔액 −790,000).
- 받는 사람: `scripts/send_email.py` 맨 위 `RECIPIENT`(기본 beenholic@gmail.com). 이번만 다른 주소로 보내려면 `scripts/send_email.py --to 주소`(또는 `run_step2.py --to 주소`). `.env`의 `HOUSEHOLD_REPORT_RECIPIENT`는 더 이상 쓰지 않는다.

```bash
cd /Users/hakyungkim/Documents/Dev/spendlist
PY=.venv/bin/python
$PY run_step2.py
```

- 입력: `~/Documents/가계부/{월}/카드_BuBoo_통합_{월}.xlsx`.
- 출력: 지출 요약·개인별 용돈 상세·보고 메일. 정확한 파일명은 실행 출력에서 확인한다.
- 확인: 카테고리 합계와 용돈 잔액을 검토 전 통합 파일과 대조한다.

## 6. 2026년 11월 실제 실행과 표준 절차의 차이

실제 실행은 `run_step1.py` 전체가 아니라 `scripts/download_email_spendlist.py`와 `scripts/merge_spendlist.py`를 각각 실행했다. 구매 CSV는 기본 폴더가 아닌 `~/Documents/가계부/쿠팡네이버지출/`에 저장하고, 매칭 명령에 두 파일을 `--coupang`/`--naver`로 명시했다. 결과도 원본을 덮어쓰지 않고 `_구매매칭.xlsx`, `_구매매칭_자동분류.xlsx`로 별도 생성했다. 따라서 `run_step2.py`는 이번에 실행하지 않았다.

> **11월분으로 `run_step2.py`를 돌리려면:** 원본 `카드_BuBoo_통합_11월.xlsx`에는 매칭·카테고리가 없다. 검토를 마친 `_구매매칭_자동분류.xlsx`를 원본 파일명으로 반영(원본은 백업)한 뒤 실행한다.

이번 수집에서는 제가 북마클릿을 누르지 않고 로그인된 Chrome 탭에서 기간 필터를 적용하는 임시 수집으로 끝냈다. 이는 표준 절차가 아니며, 다음 달에는 2-1의 실제 북마클릿을 사용한다.

## 7. 지난 실행의 수동 처리와 RULES 제안

### 실제로 사람이 하거나 스크립트 밖에서 처리한 것

1. 사람이 쿠팡·네이버 로그인 상태를 준비했다.
2. 이번에만 제가 북마클릿 대신 로그인된 Chrome 탭에서 임시로 날짜 범위를 필터링해 CSV를 만들었다. 파일명·열은 바꾸지 않았다.
3. 3단계 전 기존에 입력돼 있던 카테고리 6건은 자동도구가 덮어쓰지 않았다.
   - `(주)우아한형제들-주식회사우아한형제들` → `용돈`
   - `파리바게뜨 분당건영점` → `용돈`
   - `스마트로_세외수입(오프)-성남시청` → `교통`
   - `멘노아지` → `식비`
   - `KT통신요금자동납부` → `공과금`
   - `전주식당 P` → `용돈`
4. 이번 실행에서는 사람이 파일명·열을 고치거나, 매칭 결과를 손으로 맞추거나, 새 카테고리를 직접 입력하지 않았다. `run_step2.py`도 실행하지 않았다.

### `categorize_spendlist.py` RULES 결정 (2026-12 반영)

- 반영: `KT통신요금`(포함) → `공과금` (처음엔 `KT통신요금자동납부`, 신한카드엔 `11월**27-9947KT통신요금`으로 찍혀 2027-01에 넓힘)
- 변경: `우아한형제들`(포함) → `식비` (카드 표기 `(주)우아한형제들-주식회사우아한형제들`도 잡히도록 '일치'에서 '포함'으로)
- 변경: `파리바게뜨 분당건영점` → `생필품` (BuBoo메모가 있어도 적용)
- 반영: `(주)보나비` → 5,000원 미만 `용돈`, 5,000원 이상 `생필품` (규칙에 금액 조건 `(하한, 상한)`을 쓸 수 있음)
- 새 카테고리: `교육`(튼튼영어, 짐보리), `여행`(진에어, 마이리얼트립, 에어비앤비, 부킹닷컴 — 영문 표기 포함)
- 미반영(사람 결정): `스마트로_세외수입`(교통), `멘노아지`(식비)는 규칙으로 넣지 않는다.
- 사람이 이미 입력한 카테고리(예: 우아한형제들·파리바게뜨를 `용돈`으로 쓴 행)는 의도된 것이므로 자동분류가 바꾸지 않는다. `--overwrite`는 쓰지 않는다.

`전주식당 P`는 가맹점만으로 용도 판단이 어려워 규칙 후보에서 제외한다. 네이버페이·쿠팡(쿠페이) 같은 결제대행 표시는 구매 상세 매칭 대상이므로 카테고리 RULES로 추가하지 않는다.

## 8. 연말 정리 (매년 1월, 12월 정산 메일 발송 후)

폴더·파일·시트 이름에 연도가 없어서(`가계부/1월/`, `가계부_요약.xlsx`의 `1월` 시트 등) 그대로 두면 다음 해 같은 달 자료가 섞이거나 덮어써진다. 12월 정산 메일까지 보낸 뒤, 1월 정산(2월 초)을 시작하기 전에 지난해 자료를 연도 폴더로 옮긴다.

1. 12월 정산이 끝났는지 확인한다: `가계부_요약.xlsx`에 `12월` 시트가 있고 메일을 보냈다.
2. `~/Documents/가계부/{지난해}/`(예: `2026/`)를 만들고 아래를 옮긴다. 복사가 아니라 이동이며, 지우지 않는다.
   - `~/Documents/가계부/1월` ~ `12월` 폴더
   - `~/Documents/가계부/html/1월` ~ `12월` 폴더 → `~/Documents/가계부/{지난해}/html/`
   - `가계부_요약.xlsx`, `용돈사용액_kima.xlsx`, `용돈사용액_mung.xlsx`
3. `~/Documents/가계부/` 바로 아래에 `.env`·`.current_month`·쿠팡네이버지출 등 월 폴더가 아닌 것은 그대로 둔다. `~/Documents/coupang_orders/{월}`, `~/Documents/naverpay_orders/{월}`도 `{지난해}` 하위폴더로 옮긴다.
4. 옮긴 뒤 `~/Documents/가계부/`에 월 폴더와 요약·용돈 파일이 없어야 한다. 새 해 파일은 1월 정산 때 새로 만들어진다.

옮긴 뒤 자동으로 처리되는 것:
- 1월 정산의 할부 카테고리는 `가계부/12월`이 없으면 `가계부/{지난해}/12월`에서 가져온다.
- 1월 정산의 전월 잔액은 `가계부_요약.xlsx`에 `12월` 시트가 없으면 `가계부/{지난해}/가계부_요약.xlsx`의 `12월` 시트에서 읽는다.
- 1월에 12월분을 정산하면 연도 없는 명세서 날짜(`12/21` 등)에 지난해를 붙인다.

안전장치: `run_step1.py`(명세서 받기)는 이번 달 폴더에 200일 넘은 파일이 있으면 작년 자료로 보고 멈춘다. 이 메시지가 나오면 위 정리를 먼저 한다.
