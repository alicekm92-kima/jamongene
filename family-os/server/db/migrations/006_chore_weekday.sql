-- Repeating chores tied to a day of the week ("매주 일요일", "격주 일요일").
-- weekday: 0 = Sunday … 6 = Saturday (NULL = plain "every N days" by last done)
-- every_weeks: 1 or 2; anchor_on: one date the chore falls on (fixes which weeks for 격주)
-- interval_days stays 7 × every_weeks so the old CHECK still holds.
ALTER TABLE chores ADD COLUMN weekday INTEGER CHECK (weekday BETWEEN 0 AND 6);
ALTER TABLE chores ADD COLUMN every_weeks INTEGER CHECK (every_weeks IN (1, 2));
ALTER TABLE chores ADD COLUMN anchor_on TEXT;
