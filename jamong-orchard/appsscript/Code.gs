// ====== 환경설정 ======
const SHEET_ID   = '11qLUK1AJ09i_tuvp7OO7kC5_lhl-sZm51y3jkV21nZs';
const SHEET_NAME = '사과1차';   // 주문 저장 시트
const ITEM_SHEET = '품목';       // 품목/가격/재고 시트 (A=품목명, B=가격, C=재고)
const LOG_SHEET  = '입금로그';   // 입금 웹훅 처리 로그
const CONFIG_SHEET = '설정';     // 문구 관리 시트 (A=키, B=값)

// 배송 정책: 배송지별로 BOX_PER_FEE박스마다 SHIP_FEE 부과 (올림)
// 예) 1~2박스=4,000원 / 3~4박스=8,000원 / 5~6박스=12,000원
const SHIP_FEE    = 4000;   // 배송비 단가
const BOX_PER_FEE = 2;      // 이 박스 수마다 배송비 1건

// 입금 웹훅 인증 토큰 (아이폰 단축어와 동일하게 맞출 것!)
const WEBHOOK_TOKEN = 'jamongorchard';

// 택배사 (다른 택배사로 바꾸려면 여기만 수정)
const COURIER_NAME = '한진택배';
const COURIER_URL  = 'https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=';

// ====== 컬럼 위치(1-based) : 방식1(주문번호 뒤에 추가) ======
const COL = {
  DATE:1, NAME:2, PHONE:3, ZIP:4, ADDR:5, DETAIL:6, ITEM:7, QTY:8, MEMO:9,
  CONSENT:10, INTRO:11, PAYER_DIFF:12, PAYER_NAME:13,
  ORDER_NO:14, AMOUNT:15, PAID:16, PAID_AT:17,
  ORDERER_NAME:18, ORDERER_PHONE:19,
  TRACKING:20,        // T 운송장번호
  // U 운송장접수완료, V 배송상태, W 문자발송, X 비고 (수동 관리 컬럼)
  HARVEST:25          // Y 예상수확일
};
const ROW_WIDTH = 25;


// ====== 시트 핸들 ======
function getSpreadsheet_() {
  return (SHEET_ID && SHEET_ID.trim())
    ? SpreadsheetApp.openById(SHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet_() {
  const ss = getSpreadsheet_();
  if (!ss) throw new Error('스프레드시트를 열 수 없습니다.');
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  return sh;
}

// A열(주문일시) 기준 실제 마지막 데이터 행
// getLastRow()는 서식/공백 흔적까지 잡아서 엉뚱한 아래쪽에 쓰는 문제가 있어 방어
function getLastDataRow_(sh) {
  const last = sh.getLastRow();
  if (last < 1) return 1;
  const values = sh.getRange(1, 1, last, 1).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    if (String(values[i][0]).trim() !== '') return i + 1;
  }
  return 1;
}


// ====== 웹앱 진입점 ======
// 기본(파라미터 없음)=표지, ?view=order=주문서, ?view=lookup=조회
function doGet(e) {
  const view = (e && e.parameter && e.parameter.view) || 'home';

  let file, title;
  if (view === 'order') {
    file = 'index';  title = '자몽농장 사과 주문서';
  } else if (view === 'lookup') {
    file = 'lookup'; title = '주문 조회';
  } else {
    file = 'cover';  title = '자몽농장';
  }

  const t = HtmlService.createTemplateFromFile(file);
  t.webAppUrl = ScriptApp.getService().getUrl();   // 페이지에 URL 미리 주입
  return t.evaluate()
    .setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getWebAppUrl(){
  return ScriptApp.getService().getUrl();
}


// ====== 품목 / 가격 / 재고 ======
function getItemPriceMap_() {
  const sh = getSpreadsheet_().getSheetByName(ITEM_SHEET);
  const map = {};
  if (!sh) return map;
  const last = sh.getLastRow();
  if (last < 2) return map;
  const values = sh.getRange(2, 1, last - 1, 2).getValues();
  for (const [name, price] of values) {
    const nm = String(name || '').trim();
    if (!nm) continue;
    map[nm] = Number(price) || 0;
  }
  return map;
}

// 품목별 누적 주문 수량 {품목명: 수량합}
// G열(품목)은 "백천황도 (…) ×2 | 딱딱백도 ×1" 형태 → 파싱해 합산
function getSoldMap_() {
  const sh = getSheet_();
  const map = {};
  const last = getLastDataRow_(sh);
  if (last < 2) return map;
  const values = sh.getRange(2, COL.ITEM, last - 1, 1).getValues();
  for (const [itemCell] of values) {
    const str = String(itemCell || '').trim();
    if (!str) continue;
    // " | " 로 품목 분리, 각 조각 끝의 "×숫자"를 수량으로
    str.split('|').forEach(part => {
      const seg = part.trim();
      if (!seg) return;
      const m = seg.match(/^(.*)\u00D7\s*(\d+)\s*$/);   // 이름 ×수량
      if (m) {
        const nm = m[1].trim();
        const q  = parseInt(m[2], 10) || 0;
        if (nm) map[nm] = (map[nm] || 0) + q;
      }
    });
  }
  return map;
}

// 프론트에 품목 목록 제공 (가격 + 남은재고 + 품절여부)
// 캐시(기본 30초)로 반복 요청 시 시트 읽기를 건너뜀
const ITEMS_CACHE_KEY = 'items_v1';
const ITEMS_CACHE_SEC = 30;

// ====== 문구 설정 ('설정' 시트: A=키, B=값) ======
const CONFIG_CACHE_KEY = 'config_v1';
const CONFIG_CACHE_SEC = 30;

function getConfig() {
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get(CONFIG_CACHE_KEY);
    if (cached) return JSON.parse(cached);
    const fresh = getConfigFresh_();
    if (fresh && fresh.ok) cache.put(CONFIG_CACHE_KEY, JSON.stringify(fresh), CONFIG_CACHE_SEC);
    return fresh;
  } catch (e) {
    return getConfigFresh_();
  }
}

function clearConfigCache_() {
  try { CacheService.getScriptCache().remove(CONFIG_CACHE_KEY); } catch (e) {}
}

function getConfigFresh_() {
  try {
    const sh = getSpreadsheet_().getSheetByName(CONFIG_SHEET);
    const conf = {};
    if (!sh) return { ok:true, config: conf };   // 시트 없으면 빈 설정
    const last = sh.getLastRow();
    if (last < 2) return { ok:true, config: conf };
    const values = sh.getRange(2, 1, last - 1, 2).getValues();
    for (const [key, val] of values) {
      const k = String(key || '').trim();
      if (!k) continue;
      conf[k] = String(val == null ? '' : val);
    }
    return { ok:true, config: conf };
  } catch (e) {
    return { ok:false, message: String(e && e.message ? e.message : e) };
  }
}

function getItems() {
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get(ITEMS_CACHE_KEY);
    if (cached) {
      return JSON.parse(cached);
    }
    const fresh = getItemsFresh_();
    if (fresh && fresh.ok) {
      cache.put(ITEMS_CACHE_KEY, JSON.stringify(fresh), ITEMS_CACHE_SEC);
    }
    return fresh;
  } catch (e) {
    // 캐시 문제가 나도 시트에서 직접 읽어 응답
    return getItemsFresh_();
  }
}

// 캐시 무효화 (주문/재고 변동 시 즉시 반영하고 싶을 때 호출)
function clearItemsCache_() {
  try { CacheService.getScriptCache().remove(ITEMS_CACHE_KEY); } catch (e) {}
}

// 실제 시트에서 품목/재고를 읽는 원본 로직
function getItemsFresh_() {
  try {
    const sh = getSpreadsheet_().getSheetByName(ITEM_SHEET);
    if (!sh) return { ok:false, message:"'" + ITEM_SHEET + "' 시트를 찾을 수 없습니다." };

    const last = sh.getLastRow();
    if (last < 2) return { ok:true, items: [] };

    const values = sh.getRange(2, 1, last - 1, 5).getValues();  // A,B,C,D,E
    const sold = getSoldMap_();
    const items = [];
    for (const [name, price, stock, harvest, shipGroup] of values) {
      const nm = String(name || '').trim();
      if (!nm) continue;
      const hasLimit = !(stock === '' || stock == null);
      const stockNum = hasLimit ? (Number(stock) || 0) : null;
      const soldNum  = sold[nm] || 0;
      const remaining = hasLimit ? Math.max(0, stockNum - soldNum) : null;
      const soldOut   = hasLimit ? (stockNum - soldNum <= 0) : false;
      items.push({
        name: nm,
        price: (price === '' || price == null) ? '' : Number(price),
        remaining: remaining,
        soldOut: soldOut,
        harvest: String(harvest || '').trim(),                 // 예상수확일
        shipGroup: String(shipGroup || '').trim()              // 발송그룹 (빈값=고유)
      });
    }
    return { ok:true, items };
  } catch (e) {
    return { ok:false, message: String(e && e.message ? e.message : e) };
  }
}


// ====== 주문번호 생성 (yyyyMMdd-랜덤4자리) ======
function makeOrderNo_() {
  const tz = Session.getScriptTimeZone();
  const d = Utilities.formatDate(new Date(), tz, 'yyyyMMdd');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return d + '-' + rand;
}


// ====== 주문 저장 ======
function submitBatch(payload) {
  try {
    const sh = getSheet_();
    const { entries = [], consent = false, intro_confirm = '', payer_diff = '', payer_name = '',
            orderer_name = '', orderer_phone = '' } = payload;

    const ordererName  = String(orderer_name || '').trim();
    const ordererPhone = String(orderer_phone || '').trim();

    if (!ordererName)  throw new Error('주문자 이름을 입력해 주세요.');
    if (!ordererPhone) throw new Error('주문자 연락처를 입력해 주세요.');
    if (!consent) throw new Error('개인정보 수집·이용 동의는 필수입니다.');
    if (intro_confirm !== 'yes') throw new Error('상단 안내문 확인에 동의해 주세요.');
    if (payer_diff === 'different' && !payer_name) throw new Error('입금자명이 다르면 반드시 입력해 주세요.');
    if (!entries.length) throw new Error('배송지를 1개 이상 추가해 주세요.');

    const priceMap = getItemPriceMap_();
    const orderNo = makeOrderNo_();     // 이 제출 전체를 묶는 주문번호

    // 품목별 발송그룹/수확일 조회 (분리배송 판단용)
    const itemMeta = {};   // name -> {group, harvest}
    const itemsRes0 = getItems();
    if (itemsRes0 && itemsRes0.ok) {
      itemsRes0.items.forEach(it => {
        itemMeta[it.name] = {
          group: it.shipGroup || ('__' + it.name),   // 그룹 없으면 품목 고유
          harvest: it.harvest || ''
        };
      });
    }

    const rows = [];
    const now = new Date();
    let productAmount = 0;
    let shippingTotal = 0;
    const requested = {};

    entries.forEach((e, idx) => {
      const name    = (e.name || '').trim();
      const phone   = (e.phone || '').trim();
      const zipcode = (e.zipcode || '').trim();
      const address = (e.address || '').trim();
      const detail  = (e.detail || '').trim();
      const memo    = (e.memo || '').trim();

      if (!name || !zipcode || !address) {
        throw new Error('(배송지 ' + (idx + 1) + ') 이름/우편번호/주소는 필수입니다.');
      }

      // 품목 배열 정리 (구버전 호환)
      let items = Array.isArray(e.items) ? e.items.slice() : [];
      if (!items.length && e.item) {
        items = [{ name: String(e.item).trim(), qty: parseInt(e.qty, 10) || 0 }];
      }
      items = items.filter(it => it && it.name && (parseInt(it.qty,10) || 0) > 0);
      if (!items.length) {
        throw new Error('(배송지 ' + (idx + 1) + ') 품목을 1개 이상 선택해 주세요.');
      }

      // ✅ 발송그룹별로 품목 분리 (다른 그룹 = 다른 배송 = 다른 줄)
      const byGroup = {};   // group -> {items:[], harvest}
      items.forEach(it => {
        const nm = String(it.name).trim();
        const meta = itemMeta[nm] || { group: '__' + nm, harvest: '' };
        const g = meta.group;
        if (!byGroup[g]) byGroup[g] = { items: [], harvest: meta.harvest };
        byGroup[g].items.push({ name: nm, qty: parseInt(it.qty, 10) || 0 });
      });

      // 배송비: 배송지 전체 박스 수 기준 1회 (그룹 나뉘어도 한 번만)
      let entryTotalQty = 0;
      items.forEach(it => { entryTotalQty += (parseInt(it.qty, 10) || 0); });
      const entryShip = Math.ceil(entryTotalQty / BOX_PER_FEE) * SHIP_FEE;

      // 그룹마다 한 줄씩 생성 (배송비는 첫 줄에만 전액)
      let firstGroup = true;
      Object.keys(byGroup).forEach(g => {
        const grpItems = byGroup[g].items;
        const harvest  = byGroup[g].harvest;

        const parts = [];
        const memoParts = [];
        let totalQty = 0;
        let itemAmount = 0;
        grpItems.forEach(it => {
          const nm = it.name;
          const q  = it.qty;
          requested[nm] = (requested[nm] || 0) + q;   // 재고 검증용
          itemAmount += (priceMap[nm] || 0) * q;
          totalQty   += q;
          parts.push(nm + ' \u00D7' + q);
          const shortNm = nm.replace(/\s*\(.*$/, '').trim();
          memoParts.push(shortNm + ' ' + q + '박스');
        });
        const itemStr  = parts.join(' | ');
        const itemMemo = memoParts.join(', ');

        // 배송비는 첫 그룹 줄에만 전액, 나머지 줄은 0
        const ship = firstGroup ? entryShip : 0;
        firstGroup = false;
        const rowAmount = itemAmount + ship;
        productAmount += itemAmount;
        shippingTotal += ship;

        const memoOut = memo ? (itemMemo + ' / ' + memo) : itemMemo;

        // A~S 자동 + T운송장(빈칸) U~X 수동관리(빈칸) Y예상수확일
        rows.push([
          now, name, phone, zipcode, address, detail, itemStr, totalQty, memoOut,
          consent ? 'Y' : 'N', intro_confirm, payer_diff, payer_name,
          orderNo, rowAmount, '', '',
          ordererName, ordererPhone,
          '',            // T 운송장번호
          '', '', '', '', // U 접수완료, V 배송상태, W 문자발송, X 비고
          harvest        // Y 예상수확일
        ]);
      });
    });

    // 동시 주문 방지 + 재고 재검증
    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000);
    } catch (lockErr) {
      throw new Error('접속이 몰려 처리 중입니다. 잠시 후 다시 시도해 주세요.');
    }
    try {
      const remainMap = {};
      const itemsRes = getItemsFresh_();   // 재고 검증은 캐시 말고 실시간 데이터로
      if (itemsRes && itemsRes.ok) {
        itemsRes.items.forEach(it => { remainMap[it.name] = it.remaining; });
      }
      for (const nm in requested) {
        const rem = remainMap[nm];
        if (rem != null && requested[nm] > rem) {
          throw new Error("'" + nm + "' 재고가 부족합니다. (주문 가능: " + rem + "개, 요청: " + requested[nm] + "개)");
        }
      }
      if (rows.length) {
        const startRow = getLastDataRow_(sh) + 1;   // 빈 행/서식 흔적 무시하고 실제 끝에 이어쓰기
        sh.getRange(startRow, 1, rows.length, ROW_WIDTH).setValues(rows);
        clearItemsCache_();   // 재고가 바뀌었으니 캐시 비우기 → 다음 로드에 즉시 반영
      }
    } finally {
      lock.releaseLock();
    }

    const total = productAmount + shippingTotal;
    return { ok: true, count: rows.length, orderNo: orderNo,
             amount: productAmount, shipping: shippingTotal, total: total };
  } catch (e) {
    console.error(e);
    return { ok: false, message: String(e && e.message ? e.message : e) };
  }
}


// ====== 주문 조회 (lookup.html) ======
// 주문자 이름 + 주문자 전화 뒷자리로 조회
function findOrder(payload) {
  try {
    const { name = '', phoneTail = '' } = payload || {};
    const nm = String(name).replace(/\s+/g, '');
    const tail = String(phoneTail).replace(/[^\d]/g, '');
    if (!nm || !tail) throw new Error('주문자 이름/전화번호 뒷자리를 입력하세요.');

    const sh = getSheet_();
    const last = getLastDataRow_(sh);
    if (last < 2) return { ok:false, message:'등록된 주문이 없습니다.' };

    const values = sh.getRange(2, 1, last - 1, ROW_WIDTH).getValues();
    const tz = Session.getScriptTimeZone();
    const out = [];
    for (const row of values) {
      const orderDate = row[COL.DATE-1];
      const rcvName   = row[COL.NAME-1];        // 받는 사람
      const zipcode   = row[COL.ZIP-1];
      const address   = row[COL.ADDR-1];
      const detail    = row[COL.DETAIL-1];
      const item      = row[COL.ITEM-1];
      const qty       = row[COL.QTY-1];
      const memo      = row[COL.MEMO-1];
      const orderNo   = row[COL.ORDER_NO-1];
      const amount    = Number(row[COL.AMOUNT-1] || 0);
      const paid      = String(row[COL.PAID-1] || '').trim() !== '';
      const oName     = String(row[COL.ORDERER_NAME-1]  || '').replace(/\s+/g, '');
      const oPhone    = String(row[COL.ORDERER_PHONE-1] || '');
      const tracking  = String(row[COL.TRACKING-1] || '').trim();
      const harvest   = String(row[COL.HARVEST-1] || '').trim();

      const digits = oPhone.replace(/[^\d]/g, '');
      if (oName === nm && digits && digits.slice(-tail.length) === tail) {
        const orderDateStr = (orderDate instanceof Date)
          ? Utilities.formatDate(orderDate, tz, 'yyyy-MM-dd')
          : String(orderDate || '');
        out.push({
          orderDate: orderDateStr,
          orderNo: String(orderNo || ''),
          receiver: String(rcvName || ''),
          amount: amount,
          zipcode, address, detail, item, qty, memo,
          harvest: harvest,                                    // 예상수확일
          paid: paid ? '입금확인' : '미확인',
          tracking: tracking,                                  // 있으면 송장번호
          courier: tracking ? COURIER_NAME : '',
          trackUrl: tracking ? (COURIER_URL + encodeURIComponent(tracking)) : '',
          shipStatus: tracking ? '배송중' : '상품준비중'
        });
      }
    }
    if (!out.length) return { ok:false, message:'일치하는 주문이 없습니다.' };
    return { ok:true, orders: out };
  } catch (e) {
    return { ok:false, message: String(e && e.message ? e.message : e) };
  }
}


// ====== 입금 웹훅 (아이폰 단축어 → POST) ======
// 기대 입력(JSON 또는 form): { token, name, amount }
// ====== API 라우터 (Cloudflare Worker → 여기로 POST) ======
// body: { action, payload, token? }
// - action 없으면 → 입금 웹훅(단축어)으로 간주 (기존 호환)
function doPost(e) {
  // 액션 파싱
  let body = {};
  if (e && e.postData && e.postData.contents) {
    try { body = JSON.parse(e.postData.contents); } catch (_) { body = {}; }
  }
  const action = body.action || (e && e.parameter && e.parameter.action) || '';

  // action이 없으면 기존 입금 웹훅 (아이폰 단축어 호환)
  if (!action) return handleDeposit_(e);

  // CORS/JSON 공개 API (읽기·주문)
  try {
    if (action === 'getItems')    return json_(getItems());
    if (action === 'getConfig')   return json_(getConfig());
    if (action === 'findOrder')   return json_(findOrder(body.payload || {}));
    if (action === 'submitBatch') return json_(submitBatch(body.payload || {}));
    if (action === 'deposit')     return handleDeposit_(e);   // 웹훅을 API로도
    return json_({ ok:false, message:'unknown action: ' + action });
  } catch (err) {
    return json_({ ok:false, message: String(err && err.message ? err.message : err) });
  }
}

// GET으로도 조회 가능하게 (선택) — Worker가 GET 프록시할 때
function doGetApi_(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'getItems') return json_(getItems());
  if (action === 'findOrder') {
    return json_(findOrder({ name: e.parameter.name, phoneTail: e.parameter.phoneTail }));
  }
  return null;
}

// ====== 입금 웹훅 (아이폰 단축어 → POST) ======
function handleDeposit_(e) {
  let raw = '';
  try {
    let name = '', amount = '', token = '';

    if (e && e.postData && e.postData.contents) {
      raw = e.postData.contents;
      try {
        const j = JSON.parse(raw);
        name = j.name; amount = j.amount; token = j.token;
      } catch (_) { /* JSON 아님 → 아래 parameter로 */ }
    }
    if (e && e.parameter) {
      if (!name)   name   = e.parameter.name   || '';
      if (!amount) amount = e.parameter.amount || '';
      if (!token)  token  = e.parameter.token  || '';
      if (!raw) raw = JSON.stringify(e.parameter);
    }

    if (token !== WEBHOOK_TOKEN) {
      logDeposit_(raw, '거부: 토큰 불일치');
      return json_({ ok:false, message:'unauthorized' });
    }

    // 단축어가 매치 전체("원\n잔액\n원\n김하경")를 보내도 마지막 한글 덩어리(=입금자명)만 추출
    const nameTokens = String(name || '').match(/[가-힣]{2,6}/g) || [];
    const wantName = nameTokens.length ? nameTokens[nameTokens.length - 1] : '';
    // "입금 44,000원" 같은 형태로 와도 숫자만 추출
    const wantAmt  = parseInt(String(amount).replace(/[^\d]/g, ''), 10) || 0;
    if (!wantName || !wantAmt) {
      logDeposit_(raw, '거부: 이름/금액 파싱 실패');
      return json_({ ok:false, message:'name/amount required' });
    }

    const lock = LockService.getScriptLock();
    try { lock.waitLock(10000); } catch (_) {
      logDeposit_(raw, '거부: 락 획득 실패');
      return json_({ ok:false, message:'busy' });
    }

    try {
      const sh = getSheet_();
      const last = getLastDataRow_(sh);
      if (last < 2) { logDeposit_(raw, '주문 없음'); return json_({ ok:false, message:'no orders' }); }

      const values = sh.getRange(2, 1, last - 1, ROW_WIDTH).getValues();

      // 주문번호별 그룹핑 (미입금 건만 후보)
      const groups = {};
      values.forEach((row, i) => {
        const rowIndex = i + 2;
        const ordererName = String(row[COL.ORDERER_NAME-1] || '').replace(/\s+/g, '');
        const payerName   = String(row[COL.PAYER_NAME-1] || '').replace(/\s+/g, '');
        const matchName   = payerName || ordererName;   // 입금자명 우선, 없으면 주문자명
        const orderNo   = String(row[COL.ORDER_NO-1] || '');
        const amt       = Number(row[COL.AMOUNT-1] || 0);
        const paid      = String(row[COL.PAID-1] || '').trim() !== '';
        if (!orderNo) return;
        if (!groups[orderNo]) groups[orderNo] = { rows:[], name:matchName, sum:0, paid:false, firstRow:rowIndex };
        groups[orderNo].rows.push(rowIndex);
        groups[orderNo].sum += amt;
        if (paid) groups[orderNo].paid = true;
      });

      // 이름 일치 & 미입금인 주문들 (최신 주문이 앞에 오도록 정렬)
      const pool = [];
      for (const on in groups) {
        const g = groups[on];
        if (g.paid) continue;
        if (g.name !== wantName) continue;
        pool.push({ on: on, sum: g.sum, rows: g.rows, firstRow: g.firstRow });
      }
      pool.sort((a, b) => a.firstRow - b.firstRow);   // ✅ 오래된 주문(위행) 우선

      // 1단계: 단일 주문으로 금액이 딱 맞는 것
      let matched = null;
      for (const p of pool) {
        if (p.sum === wantAmt) { matched = [p]; break; }   // 오래된 것부터 보므로 첫 발견이 가장 오래된 주문
      }

      // 2단계: 단일로 못 맞추면 여러 주문 합산 매칭 (같은 이름의 미입금 주문 조합)
      if (!matched) {
        matched = findCombo_(pool, wantAmt);
      }

      if (!matched || !matched.length) {
        // 디버깅 도움: 미입금 주문들의 이름/금액을 함께 남김
        const pending = [];
        for (const on in groups) {
          if (!groups[on].paid) pending.push(on + '(' + groups[on].name + '/' + groups[on].sum + ')');
        }
        logDeposit_(raw, '매칭없음: 찾는값=' + wantName + '/' + wantAmt +
                         ' | 미입금주문=' + (pending.join(', ') || '없음'));
        return json_({ ok:false, message:'no match', name:wantName, amount:wantAmt });
      }

      // 매칭된 주문(들)의 모든 행에 입금확인 기록
      const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
      matched.forEach(p => {
        p.rows.forEach(r => {
          sh.getRange(r, COL.PAID).setValue('Y');
          sh.getRange(r, COL.PAID_AT).setValue(now);
        });
      });

      const orderNos = matched.map(p => p.on);
      const note = (matched.length > 1)
        ? ('입금확인(합산 ' + matched.length + '건): ' + orderNos.join(' + '))
        : ('입금확인: ' + orderNos[0]);
      logDeposit_(raw, note);
      return json_({ ok:true, orderNo: orderNos.join(','), merged: matched.length });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    logDeposit_(raw, '오류: ' + (err && err.message ? err.message : err));
    return json_({ ok:false, message: String(err && err.message ? err.message : err) });
  }
}

// 여러 미입금 주문을 합쳐 입금액과 정확히 맞는 조합 찾기
// pool은 오래된 순 정렬. 오래된 주문이 포함된 조합을 우선 채택.
// 조합 폭발 방지: 후보 상한 12건, 조합 크기 최대 4건
function findCombo_(pool, target) {
  const MAX_POOL = 12;
  const MAX_PICK = 4;
  const list = pool.slice(0, MAX_POOL);   // 오래된 순이므로 앞에서부터 자름
  const n = list.length;
  if (!n) return null;

  let best = null;

  function dfs(start, picked, sum) {
    if (best) return;                       // 이미 찾음 (최신 우선 순회라 첫 해가 최선)
    if (sum === target && picked.length > 1) {   // 단일은 앞에서 이미 처리됨
      best = picked.slice();
      return;
    }
    if (sum >= target) return;              // 금액은 양수라 초과하면 가지치기
    if (picked.length >= MAX_PICK) return;
    for (let i = start; i < n; i++) {
      picked.push(list[i]);
      dfs(i + 1, picked, sum + list[i].sum);
      picked.pop();
      if (best) return;
    }
  }

  dfs(0, [], 0);
  return best;
}

function logDeposit_(payload, result) {
  try {
    const ss = getSpreadsheet_();
    let sh = ss.getSheetByName(LOG_SHEET);
    if (!sh) { sh = ss.insertSheet(LOG_SHEET); sh.appendRow(['시각', '원본', '결과']); }
    sh.appendRow([new Date(), String(payload || ''), String(result || '')]);
  } catch (_) {}
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


// ====== 테스트/유틸 ======
// 편집기에서 직접 실행해 매칭 로직 확인용
function testDeposit_() {
  const res = doPost({ postData: { contents: JSON.stringify({
    token: WEBHOOK_TOKEN, name: '홍길동', amount: 50000
  }) } });
  Logger.log(res.getContent());
}

function _initAuth(){ getSheet_().getRange(1,1).getA1Notation(); }
