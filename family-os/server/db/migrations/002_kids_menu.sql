-- Daycare monthly menu (from the Kidsnote 식단 notice image) and per-child allergy review.
-- Automatic flags are never a safety verdict: the parent confirms each one, and a day with
-- no flag is shown as "표시 없음", not "안전".

CREATE TABLE kids (
  id          INTEGER PRIMARY KEY,               -- Kidsnote child id
  name        TEXT NOT NULL,
  center_id   INTEGER NOT NULL,
  allergies   TEXT NOT NULL DEFAULT '[]',        -- JSON list of allergy keys, e.g. ["fish"]
  menu_alert  INTEGER NOT NULL DEFAULT 0         -- 1 = send the monthly risky-menu alert
);

CREATE TABLE menu_months (
  id            INTEGER PRIMARY KEY,
  center_id     INTEGER NOT NULL,
  month         TEXT NOT NULL,                   -- YYYY-MM
  notice_id     INTEGER NOT NULL,
  notice_title  TEXT NOT NULL,
  image_sha256  TEXT NOT NULL,
  image_file    TEXT NOT NULL,                   -- relative to the data dir
  llm_key       TEXT,
  legend        TEXT NOT NULL DEFAULT '[]',      -- JSON [{number,name}] as printed on the sheet
  extracted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  notified_at   TEXT,
  UNIQUE (center_id, month)
);

CREATE TABLE menu_days (
  month_id    INTEGER NOT NULL REFERENCES menu_months(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  closed      INTEGER NOT NULL DEFAULT 0,
  origin      TEXT NOT NULL DEFAULT '',
  unreadable  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (month_id, date)
);

CREATE TABLE menu_items (
  id         INTEGER PRIMARY KEY,
  month_id   INTEGER NOT NULL REFERENCES menu_months(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  slot       TEXT NOT NULL CHECK (slot IN ('morning_snack','lunch','afternoon_snack')),
  position   INTEGER NOT NULL,
  name       TEXT NOT NULL,
  allergens  TEXT NOT NULL DEFAULT '[]',         -- JSON list of legend numbers
  UNIQUE (month_id, date, slot, position)
);

-- One row per (item, child) that the rules flagged or the parent marked.
CREATE TABLE menu_marks (
  item_id      INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  child_id     INTEGER NOT NULL REFERENCES kids(id),
  auto_verdict TEXT CHECK (auto_verdict IN ('contains','possible')),   -- NULL = rules found nothing
  reasons      TEXT NOT NULL DEFAULT '[]',
  user_verdict TEXT CHECK (user_verdict IN ('risk','ok')),             -- NULL = not reviewed yet
  note         TEXT,
  reviewed_by  TEXT,
  reviewed_at  TEXT,
  PRIMARY KEY (item_id, child_id)
);
