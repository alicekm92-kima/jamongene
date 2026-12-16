-- Family Pantry core: ingredients, product mapping, inventory ledger, prepared foods.
-- Quantities are never overwritten: every change is a row in inventory_transactions,
-- and the cached columns on inventory_lots are recomputed from that ledger.

CREATE TABLE ingredients (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,            -- 표준 식재료명
  category      TEXT,                            -- 유제품, 육류, 채소 …
  measure       TEXT NOT NULL DEFAULT 'count'
                CHECK (measure IN ('count','weight_g','portion','status','presence')),
  unit_label    TEXT,                            -- 개, 팩, g, 회분 …
  storage       TEXT CHECK (storage IN ('냉장','냉동','실온')),
  audience      TEXT NOT NULL DEFAULT 'family' CHECK (audience IN ('family','kids')),
  min_stock     REAL,                            -- 최소 유지 재고
  weekly_use    REAL,                            -- 예상 주간 소비량(초기값은 직접 설정)
  auto_shop     INTEGER NOT NULL DEFAULT 1,      -- 장보기 자동 등록
  allergens     TEXT,                            -- JSON array, e.g. ["fish"]
  shelf_days    INTEGER,                         -- 예상 보관 일수(예상치일 뿐, 표시 기한 아님)
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at   TEXT
);

CREATE TABLE product_master (
  id            INTEGER PRIMARY KEY,
  ingredient_id INTEGER REFERENCES ingredients(id),
  title         TEXT NOT NULL,                   -- 상품명
  brand         TEXT,
  pack_size     REAL,
  pack_unit     TEXT,                            -- g, ml, L, kg, 개, 매 …
  shop          TEXT,                            -- 쿠팡, 네이버, 이마트 …
  url           TEXT,
  usual_count   INTEGER,
  last_price    INTEGER,
  UNIQUE (shop, title)
);

-- Raw purchase/receipt text → product. Reused before any LLM call.
CREATE TABLE product_mappings (
  id            INTEGER PRIMARY KEY,
  source        TEXT NOT NULL,                   -- coupang | naver | receipt:<store>
  raw_name      TEXT NOT NULL,
  is_food       INTEGER,                         -- NULL = 아직 모름
  ingredient_id INTEGER REFERENCES ingredients(id),
  suggested_ingredient TEXT,                     -- LLM이 제안한 이름(아직 Master에 없을 때)
  storage_hint  TEXT,
  product_id    INTEGER REFERENCES product_master(id),
  pack_size     REAL,
  pack_unit     TEXT,
  count         INTEGER,
  decided_by    TEXT NOT NULL CHECK (decided_by IN ('rule','llm','user')),
  confidence    REAL,
  llm_cache_key TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (source, raw_name)
);

CREATE TABLE prepared_foods (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,            -- 소고기뭇국, 닭고기 완자 …
  category      TEXT,                            -- 국, 죽·밥, 반찬, 고기, 간식
  ready         TEXT NOT NULL DEFAULT 'ready' CHECK (ready IN ('ready','cook')),  -- 바로 데우기 / 바로 조리하기
  unit_label    TEXT NOT NULL DEFAULT '회분',
  allergens     TEXT,                            -- JSON array
  how_to        TEXT,                            -- 조리·해동 방법
  keep_days_fridge  INTEGER,                     -- 권장 소비 기간(예상)
  keep_days_freezer INTEGER,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE prepared_food_ingredients (
  prepared_food_id INTEGER NOT NULL REFERENCES prepared_foods(id),
  ingredient_id    INTEGER NOT NULL REFERENCES ingredients(id),
  PRIMARY KEY (prepared_food_id, ingredient_id)
);

CREATE TABLE inventory_lots (
  id               INTEGER PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('general','prepared')),
  ingredient_id    INTEGER REFERENCES ingredients(id),
  prepared_food_id INTEGER REFERENCES prepared_foods(id),
  measure          TEXT NOT NULL CHECK (measure IN ('count','weight_g','portion','status','presence')),
  unit_label       TEXT,
  location         TEXT NOT NULL CHECK (location IN ('냉장','냉동','실온')),
  spot             TEXT,                         -- 상세 위치 (냉동실 2칸 …)
  expiry_date      TEXT,                         -- 제품 표시·사용자 확인 기한. 없으면 NULL
  est_use_by       TEXT,                         -- 예상 기한. UI에서 항상 '예상'으로 표시
  made_on          TEXT,                         -- 조리일·소분일
  source           TEXT NOT NULL DEFAULT 'manual',  -- manual | purchase | receipt | prepared
  source_ref       TEXT,
  -- cache, recomputed from the ledger after every transaction
  qty              REAL,
  status           TEXT,                         -- status: 있음|부족|없음, presence: 있음|없음
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at        TEXT,                         -- 다 먹음/폐기/0 → 목록에서 내려감
  CHECK ((kind = 'general'  AND ingredient_id IS NOT NULL AND prepared_food_id IS NULL)
      OR (kind = 'prepared' AND prepared_food_id IS NOT NULL AND ingredient_id IS NULL))
);
CREATE INDEX inventory_lots_open ON inventory_lots(closed_at, kind, location);

CREATE TABLE inventory_transactions (
  id           INTEGER PRIMARY KEY,
  lot_id       INTEGER NOT NULL REFERENCES inventory_lots(id),
  kind         TEXT NOT NULL CHECK (kind IN
               ('add','use','finish','mark_low','discard','move','adjust','status','undo')),
  qty_delta    REAL NOT NULL DEFAULT 0,
  status_to    TEXT,
  location_to  TEXT,
  spot_to      TEXT,
  batch_id     TEXT,                             -- 한 번의 동작으로 생긴 거래 묶음(함께 취소)
  reverses_id  INTEGER REFERENCES inventory_transactions(id),
  actor        TEXT,
  note         TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX inventory_transactions_lot ON inventory_transactions(lot_id, id);
CREATE INDEX inventory_transactions_batch ON inventory_transactions(batch_id);
CREATE UNIQUE INDEX inventory_transactions_one_undo ON inventory_transactions(reverses_id)
  WHERE reverses_id IS NOT NULL;

CREATE TABLE llm_cache (
  key         TEXT PRIMARY KEY,                  -- sha256(task, prompt_version, input)
  task        TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  input       TEXT NOT NULL,
  output      TEXT,                              -- JSON
  model       TEXT,
  error       TEXT,
  duration_ms INTEGER,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE jobs (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL,                     -- import_purchase_csv, kidsnote_sync …
  input_key   TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  error       TEXT,
  started_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  UNIQUE (kind, input_key)
);

CREATE TABLE system_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                            -- JSON
);
