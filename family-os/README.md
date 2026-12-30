# Family OS

가족 식재료·아이 먹거리·장보기·어린이집 준비물·전자잉크(ESL) 표시를 관리하는 서비스입니다. 진솔 대시보드(`../dashboard`)와 같은 방식(Node 24+, 외부 패키지 없음, `node:sqlite`)으로 만든 독립 서비스입니다.

- 분석·설계: [docs/PHASE0_REPORT.md](docs/PHASE0_REPORT.md), 화면 시안: [docs/mockups.html](docs/mockups.html)
- 현재 단계: **Phase 1 진행 중** — 재고 원장, 아이 조리식품, 상품명 매핑(규칙 + Codex)

## 실행

```sh
cd family-os
npm test                       # 단위·HTTP 테스트 (실계정·하드웨어 불필요)
npm run seed                   # data/family-os.sqlite에 가상 데이터 (데이터가 있으면 거부)
npm start                      # http://127.0.0.1:39200
```

환경 변수: `PORT`(39200), `HOST`(127.0.0.1), `FAMILY_OS_DATA_DIR`(기본 `./data`), `FAMILY_OS_LLM=off`(AI 끄기), `CODEX_BIN`(기본 `/opt/homebrew/bin/codex`), `FAMILY_OS_LLM_TIMEOUT_MS`.

## 설계 규칙

- 재고는 `inventory_transactions` 원장으로만 바뀝니다. 수량을 덮어쓰지 않고, 취소는 역거래입니다. 함께 일어난 변경(조리 + 원재료 차감)은 `batch_id`로 묶여 함께 취소됩니다.
- `expiry_date`는 제품 표시·사람이 확인한 기한만. 추정치는 `est_use_by`에만 넣고 화면에 '예상'으로 표시합니다.
- LLM은 Codex CLI(`codex exec --output-schema`)로만 호출하고, 결과는 `llm_cache`·`product_mappings`에 저장해 같은 입력을 다시 묻지 않습니다. 사람이 고친 매핑(`decided_by='user'`)은 자동 결과가 덮어쓰지 않습니다.
- 알레르기 판정에 "안전" 값은 없습니다. 모르면 `needs_check`.
- 비밀값(키즈노트 쿠키, HA 토큰, 캘린더 토큰)은 운영 env 파일에만 둡니다. Git·로그·채팅에 남기지 않습니다.

## 부엌 홈 (iPad)

`/` (집에서 `http://192.168.0.98:39200/`). 왼쪽: 시계·날씨, 전달사항(AI 요약·우리가 적은 것) / 가운데: 타이머, 투약, 어린이집 식단 / 오른쪽: 아이 먹거리, 집안일. 준비하는 날은 15시까지 오늘, 이후엔 내일.

- **타이머**: 화면 버튼(1·3·5·10·15분, 직접)과 **구글 Nest 타이머**("헤이 구글, 10초 타이머")를 함께 크게 표시. 10초 남으면 노랑, 끝나면 빨강 깜빡임.
  화면 타이머는 아이패드가 삑 소리(왼쪽 아래 `소리 켜기`를 한 번 눌러야 함), 구글 타이머는 Nest Hub가 직접 울림.
- 구글 타이머는 HA의 비공식 [Google Home 연동](https://github.com/leikoilja/ha-google-home)이 만드는 `sensor.<기기>_timers`를 2초마다 읽음
  (자동 발견, 또는 `family.json` `home.google_timer_entities`). 표시 지연 = 연동의 갱신 간격(권장 2~3초) + 최대 2초.
- **부모 일정**(화면에 목록은 없음): 제목에 `회식`·`튼튼영어`·`짐보리`가 들어간 오늘(아직 안 끝난 것)·내일 일정만 전달사항에 한 줄로. 단어는 `family.json` `home.note_keywords`로 바꿀 수 있고, 캘린더를 못 읽으면 그것도 전달사항에 표시. 구글 캘린더 → 설정 → 해당 캘린더 → "iCal 형식의 비공개 주소"를 파일에 저장(권한 600), `family.json`에 등록:
  ```json
  "calendars": [ { "name": "엄마", "color": "#c0392b", "url_file": "~/.config/family-os/calendar-mom.url" },
                 { "name": "아빠", "color": "#2c6aa0", "url_file": "~/.config/family-os/calendar-dad.url" } ]
  ```
  10분마다 읽고, 실패하면 직전 일정을 최대 6시간 보여 주며 이름 옆에 오류 표시. 비공개 주소는 로그·화면에 나오지 않음.
- **밤 모드**: 밤 시간(기본 22:00~06:30)엔 검은 화면에 흐린 시계·날짜·기온만, 1분마다 자리를 조금씩 옮김. 화면을 누르면 3분간 원래 화면,
  타이머가 돌거나 울리면 항상 원래 화면. `family.json` `home.night: { "from": "22:00", "to": "06:30", "lights": ["light.…"] }` —
  `lights`를 넣으면 그 시간에 HA 조명이 **모두 꺼져 있을 때만** 밤 모드(15초마다 확인). HA가 조명 상태를 못 알려 주면 켜진 것으로 봄. 지금 HA엔 주방 조명이 없어 시간만으로 동작.
- 아이패드 설정 → 디스플레이 → 자동 잠금 "안 함" 권장(화면을 누르면 화면 꺼짐 방지도 요청함).
- **전달사항**: 위에는 자동으로 만든 **AI 요약**(아래 항목), 그 밑에 부모가 화면에서 적은 것이 파란색으로. 적은 것은 누르면 완료 표시(그날까지 줄 긋기), ✕로 지우기.
- AI 요약 항목(대부분 규칙, 준비물·선생님 요청만 Codex가 알림장에서 읽음): 투약 중이고 점심 약을 어린이집에서 먹으면 등원일마다 "어린이집 약 챙기기 · 투약의뢰서", 때가 지났는데 체크 안 한 약,
  챙기지 않은 준비물, 알림 켠 아이의 점심 표시 메뉴, 생일파티·행사(행사표), 비 60% 이상 우산, 미세먼지 나쁨, 선생님 요청. 누르면 챙김 표시되는 줄도 있음.
- **준비물**(전달사항에 표시): 아이마다 최근 4일 알림장과 최근 7일 원 공지를 07:00~21:30 사이 30분마다 키즈노트에서 읽어(`daycare_reports`), 내용이 바뀌었을 때만
  Codex가 준비물·선생님 요청으로 정리(`home.digest`). 준비물은 문서에 있는 것만, 없으면 빈 목록. 실패하면 직전 결과를 두고 "읽기 실패" 표시.
  전달사항의 `알림장 다시 읽기`로 바로 읽기.
- **투약**: 아이마다 `투약중`을 누르면 그날 아침·점심·저녁 체크(날마다 새로). 약 이름·먹는 때·"점심은 어린이집" 설정, `투약 끝`으로 종료.
- **집안일**: *주기별*은 "N일마다" 하는 일로, 마지막으로 한 지 며칠 지났는지와 다음까지 며칠 남았는지(지나면 빨강, 하루 남으면 노랑) 표시.
  `했어요`를 누르면 오늘부터 새 주기, 같은 날 다시 누르면 취소. `편집` → `수정`에서 이름·주기·마지막으로 한 날을 고침.
  *할 일*은 한 번만 하는 일로 체크하면 사라짐. 기한이 지났거나 오늘인 주기별 일은 전달사항에도 나옴. 기록은 `chore_log`에 남음.
  처음엔 예시(침구 세탁 14일, 고양이 화장실 모래 전체 교체 21일, 로봇청소기 관리 7일, 어린이집 낮잠이불 세탁 7일)가 기록 없이 들어 있음.
- API: `GET /api/home`, `POST /api/timers {seconds, label}`, `POST /api/timers/:id/end`, `POST /api/meds {child_id}`, `PATCH /api/meds/:id`,
  `POST /api/meds/:id/end`, `PUT /api/meds/:id/dose {date, slot, done}`, `POST /api/chores {title, kind, interval_days?, last_done_on?}`, `PATCH /api/chores/:id`, `POST /api/chores/:id/remove`,
  `POST /api/chores/:id/done {undo?}`, `POST /api/home/notes {text}`, `PATCH /api/home/notes/:id {done|removed}`, `PUT /api/home/checks {key, done}`, `POST /api/home/digest/refresh`.

## 냉장고 재고 (iPad)

`/inventory.html` — iPad 가로 화면 기준, 폰에서도 동작. Safari 공유 → 홈 화면에 추가.

- 탭: 아이 먹거리(냉장고② ESL과 같은 목록) · 먼저 먹기(3일 안 기한) · 냉장 · 냉동 · 실온 · 부족 · 기록
- 한 번 누르기: 개수는 `−1`, 있음·부족·없음 항목은 바로 상태 전환. 항목을 누르면 사용량·수량 고치기·옮기기·다 먹음·버림·이력
- 모든 변경 뒤 8초 동안 `취소` 버튼. 지난 것은 `기록` 탭에서 취소(조리 + 재료 차감은 함께 취소)
- `＋ 넣기`: 처음 보는 이름이면 그 자리에서 식재료 등록. 기한은 제품에 적힌 것만 입력하고, 없으면 `(예상)`으로만 표시
- `＋ 만들어 놨어요`: 아이 조리식품을 회분으로 넣고, 선택하면 재료 재고에서 함께 뺌
- 다른 기기에서 바꾼 것은 SSE로 바로 반영
- API: `GET /api/inventory/overview`(식재료별 합계·부족), `GET /api/inventory/due`, `GET /api/transactions/recent`

## 전자잉크 라벨 4.2" 3대 (냉장고 ①·② · 현관)

서버가 직접 갱신합니다(별도 launchd 없음). 내용이 바뀐 경우에만 HA `ble_esl.write_guarded`로 보내고, 한 번에 한 라벨씩 씁니다.

| 화면 | `family.json` 키 | HA 라벨 | 갱신 |
|---|---|---|---|
| 냉장고① 내일 준비 (아이 옷차림·우산·미세먼지, **다가오는 등원 3일 식단**과 진솔 표시, 생일파티) | `esl.fridge_prep` | 주방_알림1 | 00:05 · 12 · 18 · 21시, 식단 확정 시 |
| 냉장고② 아이 먹거리 (바로 데우기·바로 조리하기·먼저 먹기) | `esl.fridge_kids` | 주방_알림2 | 재고가 바뀌면 90초 뒤, 00:05 |
| 현관 외출 점검 (우산·"국 챙겨!"·옷차림·미세먼지; 12시 전 오늘, 뒤 내일) | `esl.door` | 현관_알림 | 05:30 · 07:30 · 12 · 20시, 식단 확정 시 |

- 등원일은 식단표가 정합니다: 식단이 있는 평일이 등원일이고, 주말(토요보육은 쓰지 않아 식단이 있어도 제외)·식단표의 휴일·행사표의 휴원·정해진 공휴일은 제외. 다음 달 식단표가 아직 없으면 평일을 "식단표 아직 없음"으로 보여 줍니다.
- 생일파티는 매달 키즈노트 "N월 행사표" 공지 이미지를 Codex로 읽어(`server/kids/events.mjs`, 식단 확인 작업과 함께 매일 09:10) 항상 표시합니다: 3일 안이면 그 날 줄에, 아니면 맨 아래 "다음 생일파티".
- 식단은 알림을 켠 아이(`kids.menu_alert`)만, **점심만** 표시합니다(간식은 보지 않음). 표시 없음은 "표시 없음"으로, 식단표 없음·판독 불가는 빨간 테두리 "확인 필요"로, 날씨 실패는 "날씨 확인 실패"로 구분합니다. 주말은 "어린이집 쉬는 날".
- 아이 옷차림은 등원 8시·하원 17시 체감온도 중 낮은 쪽으로 아이 전용 표(`KIDS_OUTFIT`, 어른보다 한 겹 따뜻하게, 내복·모자 포함)를 씁니다. 일교차 10° 이상이면 "겉옷 챙기기"를 붙입니다.
- 수동 실행: `node scripts/esl-screens.mjs [fridge_prep|fridge_kids|door|all] [--dry-run] [--force]` (`--dry-run`은 HA 미리보기 이미지만 갱신).
- 주방 식기세척기 라벨(373918104E61)은 `server/esl/target.mjs`에서 막혀 있습니다. 새 주방 라벨도 엔티티 이름이 `jubang_…`이라 라벨 자체(MAC)로 구분합니다.

## 어린이집 월간 식단 알레르기 확인

- `node scripts/menu-monthly.mjs [--month YYYY-MM] [--dry-run]`: 키즈노트 "N월 식단" 공지 이미지를 Codex로 읽고,
  아이별 알레르기 규칙(`server/kids/risk.mjs`)으로 표시한 뒤 한 달에 한 번 알림을 보냅니다. 매일 돌려도 됩니다
  (20일부터는 다음 달 공지를 찾고, 이미지가 바뀌었을 때만 다시 읽음).
- 확인 화면: `/menu.html?month=YYYY-MM` — 자동 표시를 "위험 맞음 / 괜찮음"으로 확정하고, 놓친 메뉴는 직접 표시.
- 개인 설정은 저장소 밖: `~/.config/family-os/kidsnote.env`(KIDSNOTE_SESSION_COOKIE),
  `~/.config/family-os/family.json`(`kids.<키즈노트 id>.allergies`, `menu_alert`, `notify`, `public_url`).
- 자동 표시가 없다고 안전하다고 하지 않습니다. 로그인 만료(401)는 별도 알림으로 알립니다.
