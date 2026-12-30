-- Kitchen home: medicine the kids are taking (doses checked per day), household chores (repeating or one-off) tracked
-- by cycle, the daycare notes (알림장) read for supplies to bring, parents' notes, and ticks.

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

-- Household chores. repeat: done every interval_days, shown as days since / days left.
-- once: a to-do that disappears when ticked. The log keeps every time a chore was done (and undo).
CREATE TABLE chores (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('repeat', 'once')),
  interval_days  INTEGER CHECK ((kind = 'repeat' AND interval_days BETWEEN 1 AND 366) OR (kind = 'once' AND interval_days IS NULL)),
  last_done_on   TEXT,                         -- repeat: the day it was last done (NULL = not recorded yet)
  done_at        INTEGER,                      -- once: ticked
  removed_at     INTEGER,
  created_at     INTEGER NOT NULL
);

CREATE TABLE chore_log (
  id        INTEGER PRIMARY KEY,
  chore_id  INTEGER NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
  done_on   TEXT NOT NULL,
  done_at   INTEGER NOT NULL,
  actor     TEXT
);
CREATE INDEX chore_log_chore ON chore_log(chore_id, done_on);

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

-- A starter list; edit it on the kitchen screen. Not recorded yet: tap "했어요" once to start the cycle.
INSERT INTO chores (title, kind, interval_days, created_at) VALUES
  ('침구 세탁', 'repeat', 14, 0),
  ('고양이 화장실 전체 모래 교체', 'repeat', 21, 0),
  ('로봇청소기 관리 (먼지통·브러시)', 'repeat', 7, 0),
  ('어린이집 낮잠이불 세탁', 'repeat', 7, 0);
