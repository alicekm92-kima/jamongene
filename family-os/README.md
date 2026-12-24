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

## 냉장고 재고 (iPad)

`/` (예: 집에서 `http://192.168.0.98:39200/`) — iPad 가로 화면 기준, 폰에서도 동작. Safari 공유 → 홈 화면에 추가.

- 탭: 아이 먹거리(냉장고② ESL과 같은 목록) · 먼저 먹기(3일 안 기한) · 냉장 · 냉동 · 실온 · 부족 · 기록
- 한 번 누르기: 개수는 `−1`, 있음·부족·없음 항목은 바로 상태 전환. 항목을 누르면 사용량·수량 고치기·옮기기·다 먹음·버림·이력
- 모든 변경 뒤 8초 동안 `취소` 버튼. 지난 것은 `기록` 탭에서 취소(조리 + 재료 차감은 함께 취소)
- `＋ 넣기`: 처음 보는 이름이면 그 자리에서 식재료 등록. 기한은 제품에 적힌 것만 입력하고, 없으면 `(예상)`으로만 표시
- `＋ 만들어 놨어요`: 아이 조리식품을 회분으로 넣고, 선택하면 재료 재고에서 함께 뺌
- 다른 기기에서 바꾼 것은 SSE로 바로 반영
- API: `GET /api/inventory/overview`(식재료별 합계·부족), `GET /api/inventory/due`, `GET /api/transactions/recent`

## 어린이집 월간 식단 알레르기 확인

- `node scripts/menu-monthly.mjs [--month YYYY-MM] [--dry-run]`: 키즈노트 "N월 식단" 공지 이미지를 Codex로 읽고,
  아이별 알레르기 규칙(`server/kids/risk.mjs`)으로 표시한 뒤 한 달에 한 번 알림을 보냅니다. 매일 돌려도 됩니다
  (20일부터는 다음 달 공지를 찾고, 이미지가 바뀌었을 때만 다시 읽음).
- 확인 화면: `/menu.html?month=YYYY-MM` — 자동 표시를 "위험 맞음 / 괜찮음"으로 확정하고, 놓친 메뉴는 직접 표시.
- 개인 설정은 저장소 밖: `~/.config/family-os/kidsnote.env`(KIDSNOTE_SESSION_COOKIE),
  `~/.config/family-os/family.json`(`kids.<키즈노트 id>.allergies`, `menu_alert`, `notify`, `public_url`).
- 자동 표시가 없다고 안전하다고 하지 않습니다. 로그인 만료(401)는 별도 알림으로 알립니다.
