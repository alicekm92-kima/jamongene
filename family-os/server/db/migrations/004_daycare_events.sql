-- Daycare monthly event sheet (Kidsnote "N월 행사표" notice image): birthday parties, outings,
-- closures. Read by Codex; the whole month is replaced when the notice image changes.

CREATE TABLE daycare_event_months (
  id            INTEGER PRIMARY KEY,
  center_id     INTEGER NOT NULL,
  month         TEXT NOT NULL,                   -- YYYY-MM
  notice_id     INTEGER NOT NULL,
  notice_title  TEXT NOT NULL,
  image_sha256  TEXT NOT NULL,                   -- over all attached images, in order
  image_files   TEXT NOT NULL DEFAULT '[]',      -- JSON list, relative to the data dir
  llm_key       TEXT,
  extracted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (center_id, month)
);

CREATE TABLE daycare_events (
  id        INTEGER PRIMARY KEY,
  month_id  INTEGER NOT NULL REFERENCES daycare_event_months(id) ON DELETE CASCADE,
  date      TEXT NOT NULL,                       -- YYYY-MM-DD
  kind      TEXT NOT NULL CHECK (kind IN ('birthday', 'event', 'closed')),
  title     TEXT NOT NULL,
  detail    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX daycare_events_date ON daycare_events (date);
