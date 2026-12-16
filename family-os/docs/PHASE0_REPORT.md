# Family OS · Phase 0 분석 보고서

작성일: 2026-12-16 · 범위: 맥미니(`~/Documents/Dev`, `~/.openclaw`, LaunchAgents), Home Assistant(192.168.0.37, 읽기 전용 API 조회), 키즈노트 참고 코드(`kidsnote-mdDown/tools/kidsnote_fetch/fetch.py`).
이 분석 중 **기존 시스템은 아무것도 변경하지 않았다.** (HA는 GET만, OpenClaw DB는 `-readonly`로 조회)

---

## 0. 한눈에 보기

| 영역 | 현재 상태 | 결론 |
|---|---|---|
| 서버 | 맥미니(Mac16,10), Node 26 / Python 3.15, launchd 운영, Cloudflare Named Tunnel + Access, GitHub self-hosted runner 자동 배포 | 같은 운영 방식 그대로 신규 서비스 1개 추가 |
| 기존 대시보드 | `jamongene/dashboard` — Node 24+, **의존성 0개**, `node:sqlite`, 바닐라 JS PWA, `home.jamongene.fyi` | 진솔 대시보드는 손대지 않고, 같은 기술·배포 패턴을 복제 |
| ESL | HA 커스텀 통합 `ble_esl`(자체 개발, 5개 프로토콜). `write_guarded`(중복·디바운스·재시도), `dry_run`, 미리보기 image 엔티티 지원. **4.2" 400×300 프리셋 이미 존재** | ESL 전송·렌더링은 100% 재사용. Family OS는 payload(JSON)만 만든다 |
| 구매내역 | 크롬 확장+브리지(`naver-pay-collector`, 127.0.0.1:8765) / 북마클릿 / Playwright 스크립트로 **월 1회 수동** 수집 → CSV → 가계부 | 데이터는 재사용 가능. 단, 주 단위 입고에는 수집 빈도·배송상태가 부족 |
| 장보기 | 노션 장보기 DB(OpenClaw `family` 에이전트 스킬) + HA `todo.shopping_list`(0건) | 진실 원천(SoT) 결정 필요 — §8 질문 1 |
| 알림 | OpenClaw 텔레그램 `solhwifam_bot`(family 에이전트), HA `notify.zpeulrib7`(엄마 z플립7만 등록) | 둘 다 사용 가능. 아빠 폰 등록 필요 |
| 키즈노트 | 로컬 코드 없음. 참고 코드는 `sessionid` 쿠키 방식, 엔드포인트 2026-05 실측 확인됨 | 쿠키만 받으면 바로 검증 가능 |
| 캘린더 | `Dev/googlecal`(OAuth token.pickle, kima/mung 캘린더 조회·추가) | 인증 재사용, 아이별 캘린더는 신설 필요 |
| 날씨 | HA `weather.jib`(met.no, 미세먼지 없음) / 대시보드는 Open-Meteo | Open-Meteo 예보 + 대기질 API로 통일(키 불필요) |
| Google Home | HA에는 Cast `media_player` 5대만. `ha-google-home`·HACS 없음, HA는 Google 미연동 | 타이머·음성 연동은 불확실 → 웹 타이머 우선 |

---

## 1. 재사용 가능한 기존 코드·데이터

### 1.1 그대로 재사용 (수정 없음)

| 자산 | 위치 | Family OS에서의 쓰임 |
|---|---|---|
| **BLE ESL 통합** | HA `custom_components/ble_esl` (소스: `jamongene/home-assistant/custom_components/ble_esl`) | `ble_esl.write_guarded`를 HA REST API(`POST /api/services/ble_esl/write_guarded`)로 호출. 렌더링(텍스트·도형·이미지·회전), 중복 전송 방지, 디바운스, 재시도, 배터리 센서, `image.*_preview_content`(미리보기) 모두 기존 기능 |
| ESL `dry_run` | 같은 서비스의 `dry_run: true` | **실물 시뮬레이터**: 실제 HA 렌더러로 그린 뒤 전송하지 않고 미리보기 이미지만 갱신 |
| 4.2" 프리셋 | `esl_ble/picksmart/devices.py`(4.2" BWR·BWRY 400×300), `esl_ble/easytag/devices.py`(4.2" BWR 400×300) | 새로 받는 4.2" 3대가 이 중 하나면 드라이버 개발 불필요 |
| 옷방 ESL | HA에 이미 등록됨: `옷방날씨`(별칭 373918103460, 배터리 96%, 아직 콘텐츠 없음) | 7.4 옷방 화면 대상. 모델·해상도는 HA 진단으로 확인 필요(명세의 2.1"와 대조) |
| HA 배포 체계 | `jamongene/home-assistant/managed/packages/` + `manual-deploy.sh`(백업→검증→리로드→실패 시 롤백) | ESL 갱신 자동화가 HA에 필요하면 이 패키지 방식으로만 추가 |
| 대시보드 운영 패턴 | `dashboard/deploy/*`(launchd 템플릿, 릴리스 심볼릭 링크 교체, 데이터·env 분리), GitHub Actions 자동 배포, Cloudflare Tunnel `config.yml` | 신규 서비스 배포 스크립트·plist를 그대로 본떠 작성 |
| 대시보드 서버 코드 패턴 | `dashboard/server.mjs`: `node:sqlite`, 업로드 처리(80 MiB), PIN 권한, 30분 캐시 날씨 | 업로드(영수증), PIN, 캐시 로직 참고 |
| 날씨 | 대시보드의 Open-Meteo 호출(키 불필요) | 같은 소스 + Open-Meteo Air Quality(미세먼지) |
| 쿠팡 상품 단위 CSV | 북마클릿/확장 출력 `주문일, 상품명, 표시금액, 페이지` — 상품명이 `상품명, 옵션, N개` 형태 (예: `서울우유 … 우유, 1L, 3개`) | 수량·용량 추출이 규칙 기반으로 대부분 가능 → LLM 호출 최소화 |
| 네이버페이 CSV | `결제일시, 결제처·상품명, 금액, 상태(결제완료/결제취소), 원문, 페이지` | 취소 처리 가능. 오프라인 가맹점 결제가 섞여 있어 식품 분류 필요 |
| 가계부 매칭·분류 | `spendlist/tools/match_spendlist.py`, `categorize_spendlist.py` | 식품/비식품 1차 분류 규칙(가맹점·카테고리) 참고. 재고 데이터와는 분리 |
| Google Calendar | `Dev/googlecal/scripts`(OAuth `credentials.json`, `token.pickle`, kima/mung) | 동일 OAuth 클라이언트로 서버용 refresh token 발급 |
| 알림 채널 | OpenClaw 텔레그램(`solhwifam_bot` → `family` 에이전트), HA Companion `notify.zpeulrib7` | 장보기·준비물 알림 발송. HA 알림은 `clickAction` 딥링크로 장보기 페이지 바로 열기 가능 |
| 키즈노트 참고 코드 | `kidsnote-mdDown/.../fetch.py` | 세션 구성·엔드포인트·커서 순환 방지 페이징·서명 URL 로그 마스킹 로직을 이식 |

### 1.2 재사용하되 연결 지점만 추가 (기존 동작은 유지)

| 자산 | 필요한 것 | 비고 |
|---|---|---|
| `naver-pay-collector` 브리지 | 주 2~3회 `enqueue --service coupang --end-page 2` 정기 실행 + 출력 CSV를 Family OS가 읽는 폴더 지정 | 브리지·확장 코드는 바꾸지 않고 호출만 추가. 로그인 만료 시 사람이 처리 |
| 쿠팡 배송상태 | 상품 단위 CSV에는 **배송상태가 없음** (주문 단위 CSV에만 `상태`) | 확장에 상태 열을 추가하는 것은 기존 코드 변경 → **승인 후** 별도 PR. 그 전엔 "주문일 + N일 경과 시 입고 확인 요청"으로 대체 |
| 노션 장보기 / OpenClaw 22:30 알림 | 현재 `cron_jobs` 테이블이 비어 있음(마이그레이션 백업 파일만 존재) → 알림이 실제로 돌고 있지 않을 가능성 | §8 질문 1에서 결정 |
| HA `todo.shopping_list` | 0건, 미사용 | Family OS 장보기를 HA todo로 노출(음성 "두부 장보기에 넣어줘"의 HA 경로)할 때 재활용 가능 |

### 1.3 재사용하지 않을 것

- 진솔 대시보드(`home.jamongene.fyi`) 코드 — 명세대로 신규 개발 대상 아님. 필요 시 Family OS가 `/api/public/today`(날씨·일정 요약) 엔드포인트만 제공.
- 주방 식기세척기 ESL(PSJ-266) — 명세에 없는 기존 기기. **배정·갱신 규칙을 건드리지 않음.**

---

## 2. 신규 개발이 필요한 모듈

| 모듈 | 구성요소 | 규모 |
|---|---|---|
| **Family Pantry** | 식재료 Master·상품 매핑, 재고 lot·트랜잭션(취소 가능), 아이 조리식품(원재료 차감), 구매내역 입고 파이프라인(CSV 감시→분류→매핑→입고 후보), 영수증 업로드·Vision 분석, 장보기(추천식·상태머신), 단골 상품, 소비기한 | 대 |
| **Family Manager** | 키즈노트 수집기(알림장·공지·식단·첨부), LLM 행사·준비물 추출, 알레르기 판정 엔진(진솔 생선 / 진휘 갑각류), 캘린더 동기화(후보→등록, 변경·취소), 날씨·복장 규칙 | 대 |
| **Display Manager** | 기기 설정 파일, 화면별 payload 빌더(4종), 우선순위 축약, 동일 payload 해시 비교, 갱신 스케줄, HA 호출·결과 기록, **웹 시뮬레이터** | 중 |
| **Notification Manager** | 채널 어댑터(텔레그램/HA 모바일), 중복 억제, 시간대 규칙, 실패 알림, 딥링크 | 소 |
| **공통** | 인증·역할(부모/조부모·도우미 조회 전용/주방 iPad 기기), 스케줄러(서버 내장 cron), LLM 호출 래퍼(캐시·비용 로그), 원본/분석 분리 저장, 백업 | 중 |
| **PWA UI** | iPad 가로 메인 + 폰 반응형. 홈/재고/식단/입고/장보기/가족/스마트홈, 공통 타이머 | 대 |

---

## 3. 추가 인증 및 사용자 준비사항

| # | 항목 | 왜 필요한가 | 방법(비밀값은 채팅·Git에 붙이지 않음) |
|---|---|---|---|
| 1 | **키즈노트 `sessionid` 쿠키** | 비공식 API 인증 | 크롬에서 kidsnote.com 로그인 → 개발자도구 → Application → Cookies → `sessionid` 값을 맥미니 로컬 `family-os.env`(권한 600)에 직접 입력. 만료 주기는 검증 후 판단 |
| 2 | **LLM API 키** | 상품명 매핑, 영수증 Vision, 공지 추출, 음성 의도 | Anthropic API 키 권장(아래 §4). 같은 env 파일에 직접 입력 |
| 3 | **새 4.2" ESL 3대 모델명** | 드라이버 프리셋 확인 | 도착 후 HA 통합에 추가하면 광고 패킷으로 프리셋 자동 인식. 구매 페이지 모델명을 미리 알려주시면 사전 확인 |
| 4 | **옷방 ESL 모델 확인** | 명세 2.1" vs 실제 | HA → 기기 → 옷방날씨 → 진단 다운로드(제가 API로 확인 가능, 승인 시) |
| 5 | **Google Calendar 서버용 토큰** | 서버에서 무인 동기화 | 기존 `credentials.json`으로 1회 브라우저 동의 → refresh token을 로컬 env에. 아이별 캘린더(진솔·진휘·어린이집·가족·도우미) 생성 여부 결정 |
| 6 | **아빠 폰 알림 채널** | 부부 공유 | HA Companion 앱 설치·로그인 또는 텔레그램 `solhwifam_bot` 그룹 참여 |
| 7 | **Cloudflare Access 신규 앱** | 외부 접속 보호 | `pantry.jamongene.fyi`(가칭)에 Self-hosted 앱 + Allow 정책(부부 이메일) 생성. 조부모·도우미는 별도 조회 전용 정책 |
| 8 | **HA 장기 토큰 (Family OS 전용)** | ESL 전송·HA 상태 조회 | 기존 토큰 재사용보다 Family OS 전용 사용자/토큰 발급 권장(폐기 쉬움) |
| 9 | 쿠팡·네이버 로그인 유지 | 구매내역 정기 수집 | 맥미니 크롬 로그인 유지, 추가 인증 시 직접 처리(기존과 동일) |
| 10 | 초기 데이터 | Master·소비량 | 아이 조리식품 현재 재고, 주간 소비량 초기값(우유·계란 등 10~20개), 단골 상품 URL 확인 |

---

## 4. 제안 기술 스택 및 디렉터리 구조

### 4.1 기술 스택

| 계층 | 선택 | 근거 |
|---|---|---|
| 서버 | **Node 24+ (현재 26), 의존성 0개**, `node:http`, `node:sqlite`, `node:test` | 기존 대시보드와 동일 → 운영·배포·업데이트 리스크 최소. npm 공급망 위험 없음 |
| DB | SQLite 1파일(WAL), `~/Library/Application Support/FamilyOS/data/family-os.sqlite` | 기존 패턴. 백업 = 서버 정지 후 디렉터리 복사 + 일일 `VACUUM INTO` 스냅샷 |
| UI | 바닐라 JS PWA(빌드 없음), Pretendard/주아 폰트 재사용, SSE로 실시간 반영 | iPad Safari 홈 화면 추가. 데이터 변경 시 즉시 반영 요구 충족 |
| ESL | HA `ble_esl.write_guarded` 원격 호출 | 렌더러·BLE 재개발 없음 |
| 스케줄 | 서버 내장 스케줄러(설정 DB에 cron 식) | 시간 변경을 UI 설정에서. OpenClaw는 대화형·LLM 작업과 알림 발송 보조 |
| LLM | **Codex CLI `codex exec --output-schema`** (확정). 결과는 캐시 테이블에 저장해 재호출 방지 | 비정형 처리에만 사용(명세 §9) |
| 수집기 | 키즈노트·캘린더·날씨는 서버 내 Node `fetch`, 쿠팡/네이버는 기존 크롬 확장 CSV를 폴더 감시로 수입 | 쿠키·토큰은 env 파일에만 |
| 배포 | `family-os/deploy/*` (dashboard 것을 복제) + GitHub Actions `deploy-family-os.yml` | 기존 runner 재사용 |
| 접속 | `127.0.0.1:39200` → Cloudflare Tunnel `pantry.jamongene.fyi` + Access | 기존 터널에 호스트 1줄 추가(사용자 승인 후) |

### 4.2 디렉터리 구조 (`jamongene/family-os/`)

```
family-os/
├─ README.md · AGENTS.md · CLAUDE.md
├─ server/
│  ├─ server.mjs                 # http, 라우팅, SSE, 정적 파일
│  ├─ db/  schema.sql · migrate.mjs · migrations/NNN_*.sql
│  ├─ core/ auth.mjs · scheduler.mjs · settings.mjs · llm.mjs · audit.mjs
│  ├─ pantry/ ingredients.mjs · inventory.mjs · prepared.mjs · intake.mjs
│  │         receipts.mjs · shopping.mjs · preferred.mjs · expiry.mjs
│  ├─ manager/ kidsnote.mjs · extract.mjs · allergy.mjs · calendar.mjs · weather.mjs · outfit.mjs
│  ├─ display/ devices.mjs · ha.mjs · scheduler.mjs · templates/{fridge_prep,fridge_kids,entrance,closet}.mjs
│  └─ notify/ index.mjs · telegram.mjs · ha_mobile.mjs
├─ public/      # PWA: index.html · app.js · views/*.js · styles.css · sw.js · manifest
├─ simulator/   # ESL 웹 시뮬레이터(브라우저 캔버스 렌더 + HA dry_run 미리보기 비교)
├─ config/      # devices.example.json · settings.example.json (실제 값 파일은 .gitignore)
├─ fixtures/    # 가상 재고·키즈노트·식단·날씨·구매 CSV (하드웨어/계정 없이 개발)
├─ tests/       # node --test: 권장구매량, 알레르기 판정, 입고 중복, payload 스냅샷
├─ deploy/      # launchd plist 템플릿, deploy-family-os.sh, run-family-os.sh
└─ docs/        # 이 보고서, ERD, API, 화면 시안(mockups.html)
```

운영 경로(기존 패턴): 배포 `~/Applications/family-os/current`, 데이터 `~/Library/Application Support/FamilyOS/`, 비밀 `…/FamilyOS/family-os.env`(600), launchd `com.jamongene.family-os`.

---

## 5. 데이터베이스 ERD 및 주요 API

### 5.1 ERD (핵심 관계)

```mermaid
erDiagram
  ingredients ||--o{ product_master : "표준화"
  product_master ||--o{ product_mappings : "원문→상품"
  ingredients ||--o{ inventory_lots : "보유"
  inventory_lots ||--o{ inventory_transactions : "변경 이력"
  ingredients ||--o| consumption_profiles : "소비량"
  ingredients ||--o{ preferred_products : "단골(여러 구매처)"
  ingredients ||--o{ shopping_list : "구매 필요"
  purchase_orders ||--o{ purchase_items : ""
  purchase_items }o--o| product_mappings : "매핑"
  purchase_items ||--o{ intake_candidates : "입고 후보"
  receipts ||--o{ receipt_items : ""
  receipt_items ||--o{ intake_candidates : ""
  intake_candidates }o--o| inventory_lots : "입고 확정"
  prepared_foods ||--o{ prepared_food_ingredients : "원재료"
  prepared_food_ingredients }o--|| ingredients : ""
  prepared_foods ||--o{ inventory_lots : "회분 재고(kind=prepared)"
  kidsnote_posts ||--o{ extraction_results : "LLM 분석"
  extraction_results ||--o{ preparation_tasks : "준비물"
  extraction_results ||--o{ family_events : "일정 후보"
  daycare_menus ||--o{ allergy_alerts : "판정"
  allergy_alerts }o--o{ prepared_foods : "대체 국 후보"
  display_devices ||--o{ display_update_logs : ""
```

핵심 설계 결정:

- **재고 = lot + 트랜잭션 원장.** 현재 수량은 트랜잭션 합계. 수정은 덮어쓰지 않고 보정 트랜잭션, "취소"는 역분개 트랜잭션(`reverses_id`). → 이력·되돌리기 요구 충족.
- `inventory_lots.measure` = `count | weight_g | portion | status | presence` (명세 3.4의 5가지 관리 유형). `status`형은 `있음/부족/없음` 열거값만 갖는다.
- **아이 조리식품도 lot**(`kind='prepared'`, `prepared_food_id`)으로 통합 → 냉장고② ESL과 재고 화면이 같은 원장을 본다. 조리 등록 시 원재료 차감은 선택적이며 같은 `batch_id`로 묶여 함께 취소된다(중복 집계 방지).
- **소비기한 이원화:** `expiry_date`(제품 표시·사용자 확인값, nullable) / `est_use_by`(예상치, 항상 '예상' 라벨). 표시 기한이 없으면 확정 날짜를 만들지 않는다.
- **원본/분석 분리:** `kidsnote_posts.raw_json`, `receipts.image_path`, `purchase_items.raw_name` 은 불변. LLM 결과는 `extraction_results`/`product_mappings`에 `model, prompt_version, confidence, created_at`과 함께 별도 저장. 사용자 수정은 `user_override` 열로 보존되어 재분석이 덮어쓰지 않는다.
- **중복 방지 키:** `purchase_items(source, order_date, raw_name, amount, seq)` 유니크, `receipts.content_hash`(이미지 SHA-256 + 가맹점·일시·합계), `kidsnote_posts(kind, remote_id)` + `remote_modified` 로 수정 감지, 삭제는 `deleted_at` 표시.
- `allergy_alerts.verdict` = `contains | possible | needs_check | not_detected` — **`safe` 값은 존재하지 않는다.** 정보 없음·분석 실패는 `needs_check`.
- `jobs`(작업 실행 기록: 종류·입력 키·상태·오류) 테이블로 실패 작업만 재실행.

### 5.2 주요 API (요약)

| 영역 | 엔드포인트 |
|---|---|
| 재고 | `GET /api/inventory?location=&kind=` · `POST /api/inventory/lots` · `POST /api/inventory/lots/:id/tx` (`use`/`use_one`/`finish`/`mark_low`/`discard`/`move`/`adjust`) · `POST /api/tx/:id/undo` |
| 식재료 | `GET/POST/PATCH /api/ingredients` · `GET /api/ingredients/:id/history` |
| 조리식품 | `POST /api/prepared` (원재료 차감 옵션) · `GET /api/prepared?for=kids` |
| 입고 | `GET /api/intake/candidates` · `POST /api/intake/candidates/:id/confirm|reject|edit` · `POST /api/imports/purchase-csv` |
| 영수증 | `POST /api/receipts` (이미지) → `GET /api/receipts/:id` (분석 결과) → `POST /api/receipts/:id/commit` |
| 장보기 | `GET /api/shopping` · `POST /api/shopping` · `PATCH /api/shopping/:id` (상태) · `POST /api/shopping/recompute` · `GET/POST /api/preferred` |
| 가족 | `GET /api/family/today` · `GET /api/events` · `POST /api/events/:id/approve` · `GET /api/tasks` · `PATCH /api/tasks/:id` (`ready`/`packed`) · `GET /api/daycare/menu?date=` · `GET /api/allergy?from=` |
| 날씨 | `GET /api/weather/brief` (오늘·내일·시간대·복장 아이/성인) |
| 디스플레이 | `GET /api/displays` · `GET /api/displays/:id/payload` · `POST /api/displays/:id/refresh?dry_run=1` · `GET /api/displays/:id/logs` |
| 음성 | `POST /api/voice/intent` (텍스트 → 의도·대상·수량, 불명확 시 확인 질문) |
| 타이머 | `GET/POST/DELETE /api/timers` · SSE `GET /api/stream` |
| 공개 요약 | `GET /api/public/today` (진솔 대시보드용, 날씨·일정만) |

권장 구매량(명세 4.1): `max(0, ceil_to_pack(소비량/일 × 다음 정기구매까지 일수 + 여유재고 − 사용가능 재고 − 배송예정 수량))`. 결과에 계산 근거 문자열을 함께 저장해 UI "추천 사유"로 표시.

---

## 6. 아이패드 및 ESL 화면 시안

`docs/mockups.html` 참고(브라우저로 열기). iPad 가로 메인 1장 + ESL 4종을 실제 픽셀 크기(400×300, 옷방은 기기 확인 전 250×122 가정)와 BWR 3색 팔레트로 그렸다.

ESL 원칙: 큰 글씨(본문 ≥ 22px, 핵심 ≥ 40px), 흑백 반전은 중요 경고 전용, 빨강은 4.2" BWR일 때 보조 강조, 하단 우측에 `갱신 HH:MM`, 데이터 없음(`없음`)과 수집 실패(`! 키즈노트 확인 실패 06:00`)를 다른 문구로 구분.

---

## 7. 단계별 개발 계획

각 단계는 **가상 데이터(fixtures)로 먼저 완성 → 테스트 통과 → 실제 연동 → 사용자 확인** 후 다음 단계로 간다.

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| **0.5 검증 스파이크** (1~2일) | ① 키즈노트 쿠키로 `/me/children`, 알림장·공지·식단 실측 + 식단 알레르기 번호 표기 여부 확인 ② 옷방 ESL 모델·해상도 확인, `dry_run` 미리보기 왕복 ③ Calendar 서버 토큰 ④ 쿠팡 CSV 정기 수집 1회 | 각 항목 가능/불가 확정, §8 질문 답변 |
| **1. Pantry 핵심** | 스키마·마이그레이션, 원장 재고, 아이 조리식품, Master 초기 구축(과거 쿠팡/네이버 CSV에서 반복 구매 추출), 입고 후보, 영수증 Vision, iPad 홈·재고·입고 UI | 30개 이상 단위테스트, iPad에서 입출고·취소 실사용 1주 |
| **2. 장보기** | 소비 프로필, 권장구매량, 장보기 상태머신, 단골 상품·딥링크, 금 21/23시 리마인드, 배송예정 중복 방지 | 금요일 추천 목록을 실제 주문에 1회 이상 사용 |
| **3. Family Manager** | 키즈노트 수집(일 3회), LLM 준비물·행사 추출(원문·확신도 표시), 알레르기 판정·전날/당일 알림, 캘린더 후보·자동 등록, 날씨·복장 | 과거 2주 게시물로 추출 정확도 점검 |
| **4. ESL** | 템플릿 4종, 시뮬레이터, 스케줄, 해시 기반 중복 억제, 배터리·실패 모니터링 | 실기기 3대 1주 무장애, 배터리 소모 측정 후 주기 조정 |
| **5. 추가** | 웹 타이머(→ Google Home 연동 가능 시 추가), 음성 의도(iPad 마이크), 메뉴 추천·주간 식단, 스마트홈 탭(HA 상태·ESL 상태) | — |

권장 착수 순서: 0.5 → 1 (단, 아이 먹거리 재고 + 냉장고② ESL은 효과가 커서 Phase 1 말미에 시뮬레이터로 먼저 붙이는 것을 제안).

---

## 8. 불확실성·외부 API 제약

| 항목 | 위험 | 대응 |
|---|---|---|
| **키즈노트 비공식 API** | 구조 변경, `sessionid` 만료 주기 미상, 이용약관 상 자동 수집 범위 불명확 | 본인 계정·본인 자녀 데이터만, 하루 3회 이하 저빈도. 401 감지 시 즉시 알림 + ESL에 "확인 실패" 표기. 응답 원본 저장으로 파서 변경에 대비 |
| 식단 알레르기 정보 | 식단 API가 메뉴명 텍스트·사진만 주고 알레르기 번호가 없을 수 있음 | 메뉴명 키워드 사전(생선·멸치·어묵·액젓·까나리·가쓰오·새우·게·꽃게 등) + LLM 보조. 불확실하면 `needs_check`. **"안전" 판정은 하지 않음** |
| **쿠팡·네이버 데이터** | 공식 API 없음. 화면 구조 변경 시 선택자 깨짐. 자동화 빈도가 높으면 봇 탐지·약관 문제 | 기존 사용자 세션 기반 확장을 저빈도(주 2~3회, 1~2페이지)로만. 장바구니·결제 자동화는 하지 않음(명세 4.4) |
| 배송 상태 | 상품 단위 CSV에 상태 없음 | 승인 시 확장에 상태 열 추가(별도 변경). 그 전엔 "주문 후 N일 → 입고 확인 요청" |
| 네이버 상품명 | 수량·옵션 없음, 오프라인 가맹점 혼재 | 금액·가맹점 규칙 + LLM, 애매하면 입고 후보에서 사람이 확인 |
| **Google Home 타이머** | `ha-google-home`은 HACS 커스텀 + Google 계정 master token(gpsoauth) 필요. 비공식·약관 회색지대, 기기 펌웨어에 따라 로컬 API가 막힌 사례 있음. 현재 HACS·Google 연동 없음 | Phase 5에서 시험. 불가 시 독립 웹 타이머(이미 계획). **기본은 웹 타이머** |
| **Google Home 음성 → HA** | HA가 Google에 연결 안 됨(Nabu Casa 미가입). 루틴에서 HA 스크립트 호출 불가 | 선택지: Nabu Casa 구독 / 수동 Google Assistant 연동(터널 있음, 설정 복잡) / **iPad·폰 마이크 + LLM 의도 분류(권장)** |
| BLE 거리 | HA(RPi4) 블루투스에서 냉장고·현관까지 거리·벽. 4.2"는 전송 데이터가 커서 실패율↑ | 첫 설치 때 RSSI 확인. 필요하면 ESPHome Bluetooth Proxy(ESP32) 추가. `write_guarded` 재시도·로그 활용 |
| 4.2" 모델 미확정 | 지원 프리셋 밖 모델이면 드라이버 추가 필요 | 구매 전 모델 공유 권장. PickSmart/EasyTag 4.2"는 지원 |
| 옷방 ESL 해상도 | 명세 2.1" ↔ HA 실제 모델 미확인 | 진단 확인 후 템플릿 확정 |
| LLM 비용·오류 | 반복 호출, 영수증 오인식 | 매핑 캐시, 규칙 우선, 사용자 확인 단계 필수, 월 호출 수 로그 |
| 소비기한 | 표시 기한을 자동으로 알 수 없음 | 표시값은 사용자 입력/영수증 인식분만. 나머지는 "예상" 라벨. 재고 유무로 안전성 판단하지 않음 |

### 결정 사항 (2026-12-16 사용자 답변)

1. **장보기는 Family OS 하나로 일원화.** 노션 장보기 DB는 1회 가져온 뒤 읽기 전용으로 두고, 장보기 알림도 Family OS가 담당한다(OpenClaw 노션 스킬은 이관 확인 후 정리 — 별도 승인).
2. **새 4.2" ESL = 기존과 같은 Poshiji 계열.** `esl_ble/xte`에 `psj-420`(4.2" **BWRY** 400×300, device_number 153)이 이미 있어 드라이버 작업 없음. 팔레트는 검정·흰색·빨강·노랑.
3. **LLM = Codex CLI (`codex exec`).** 맥미니의 ChatGPT 로그인 세션 사용, API 키 불필요. 2026-12-16 실측: `--output-schema`로 상품명 4건 분류 JSON 8초(gpt-5.5), 물티슈 비식품 판정 정상. 이미지 입력은 `-i`로 지원(영수증은 Phase 1에서 실측). **주의: stdin을 닫지 않으면 입력을 기다리며 멈춘다** → 서버는 `stdio: ['ignore', …]`로 호출. 호출은 직렬 큐 + 결과 캐시.
4. **위치 `jamongene/family-os`, 호스트 `pantry.jamongene.fyi` 확정.**
5. **조부모·도우미 조회 전용 접근은 나중에 구현.**

LLM이 필요한 곳(나머지는 규칙·코드로 처리):

| 기능 | LLM 역할 | 빈도 |
|---|---|---|
| 구매 상품명 → 식재료 매핑 | 규칙으로 못 푼 새 상품만 분류. 결과를 매핑 테이블에 저장해 같은 상품은 다시 묻지 않음 | 새 상품이 있을 때만(주 몇 건) |
| 영수증 사진 분석 | 이미지에서 가맹점·일시·품목·수량·금액 추출 | 영수증 올릴 때 |
| 키즈노트 공지·알림장 | 행사·준비물·마감일·복장 구조화 | 새 게시물만(하루 몇 건) |
| 식단 알레르기 보조 | 키워드 사전으로 못 정한 메뉴만 "가능성" 판단(결과는 확인 필요 표시) | 월 1회 식단 |
| 음성·자연어 입력 | "소고기뭇국 한 팩 먹었어" → 의도·대상·수량 | Phase 5 |
| 메뉴 추천 | 보유 재료 기반 | Phase 5 |

