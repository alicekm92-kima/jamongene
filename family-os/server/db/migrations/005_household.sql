-- Kitchen home: medicine the kids are taking (doses checked per day), household chores checked per
-- period, the daycare notes (알림장) read for supplies to bring, parents' notes, and ticks.

CREATE TABLE meds (
  id          INTEGER PRIMARY KEY,
  child_id    INTEGER NOT NULL REFERENCES kids(id),
  name        TEXT NOT NULL DEFAULT '약',
  slots       TEXT NOT NULL DEFAULT '["morning","lunch","evening"]',   -- JSON: morning | lunch | evening
  daycare     INTEGER NOT NULL DEFAULT 1,      -- the lunch dose is given at daycare: pack it, fill the request
  started_on  TEXT NOT NULL,
  ended_on    TEXT,                            -- NULL while taking it
  actor       TEXT
);
CREATE INDEX meds_open ON meds(ended_on);

CREATE TABLE med_doses (
  med_id   INTEGER NOT NULL REFERENCES meds(id) ON DELETE CASCADE,
  date     TEXT NOT NULL,
  slot     TEXT NOT NULL CHECK (slot IN ('morning', 'lunch', 'evening')),
  done_at  INTEGER NOT NULL,
  actor    TEXT,
  PRIMARY KEY (med_id, date, slot)
);

CREATE TABLE chores (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  period      TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  position    INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- period_key: the day (daily), the Monday of the week (weekly) or YYYY-MM (monthly).
CREATE TABLE chore_checks (
  chore_id    INTEGER NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
  period_key  TEXT NOT NULL,
  done_at     INTEGER NOT NULL,
  actor       TEXT,
  PRIMARY KEY (chore_id, period_key)
);

-- Daycare notes as Kidsnote sent them (kept for a few weeks; the digest reads the last days).
CREATE TABLE daycare_reports (
  id           INTEGER PRIMARY KEY,            -- Kidsnote report id
  child_id     INTEGER NOT NULL,
  date         TEXT NOT NULL,
  from_center  INTEGER NOT NULL,
  content      TEXT NOT NULL,
  fetched_at   INTEGER NOT NULL
);
CREATE INDEX daycare_reports_date ON daycare_reports(date);

-- Notes the parents write on the kitchen screen (shown after the automatic summary, in another colour).
CREATE TABLE family_notes (
  id          INTEGER PRIMARY KEY,
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  done_at     INTEGER,                         -- ticked: shown struck through until the end of that day
  removed_at  INTEGER,
  actor       TEXT
);

-- Ticks on things that are not stored as rows of their own (supplies from the digest).
CREATE TABLE home_checks (
  key      TEXT PRIMARY KEY,
  done_at  INTEGER NOT NULL,
  actor    TEXT
);

-- A starter list; edit it on the kitchen screen.
INSERT INTO chores (title, period, position) VALUES
  ('식기세척기 비우기', 'daily', 1), ('빨래 돌리고 널기', 'daily', 2), ('장난감 정리', 'daily', 3),
  ('분리수거', 'weekly', 1), ('수건·이불 빨래', 'weekly', 2), ('화장실 청소', 'weekly', 3), ('냉장고 정리', 'weekly', 4), ('아이 손발톱 깎기', 'weekly', 5),
  ('세탁조 청소', 'monthly', 1), ('공기청정기 필터 확인', 'monthly', 2);
