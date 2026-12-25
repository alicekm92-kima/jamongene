-- Timers started on the kitchen screen. Google Home timers are read live from HA and not stored.
CREATE TABLE kitchen_timers (
  id          INTEGER PRIMARY KEY,
  label       TEXT,
  seconds     INTEGER NOT NULL CHECK (seconds > 0 AND seconds <= 86400),
  started_at  INTEGER NOT NULL,                  -- epoch ms
  ends_at     INTEGER NOT NULL,                  -- epoch ms
  ended_at    INTEGER,                           -- epoch ms: dismissed after ringing, or cancelled
  end_reason  TEXT CHECK (end_reason IN ('done', 'cancelled')),
  actor       TEXT
);
CREATE INDEX kitchen_timers_open ON kitchen_timers(ended_at);
