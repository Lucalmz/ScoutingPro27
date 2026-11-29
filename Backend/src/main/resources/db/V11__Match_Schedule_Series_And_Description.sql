-- V11: Add Playoff series & official description to match_schedules and series to scout_assignments
-- Upgrades composite uniqueness keys so Playoff double-elimination / multiple series never collide on (tournament_level, match_number).

ALTER TABLE match_schedules ADD COLUMN IF NOT EXISTS series INT NOT NULL DEFAULT 0;
ALTER TABLE match_schedules ADD COLUMN IF NOT EXISTS description VARCHAR(120);
ALTER TABLE match_schedules DROP CONSTRAINT IF EXISTS uq_event_match_level;
ALTER TABLE match_schedules ADD CONSTRAINT uq_event_match_level_series UNIQUE(event_id, match_number, tournament_level, series);

ALTER TABLE scout_assignments ADD COLUMN IF NOT EXISTS series INT NOT NULL DEFAULT 0;
ALTER TABLE scout_assignments DROP CONSTRAINT IF EXISTS uq_event_match_station;
ALTER TABLE scout_assignments ADD CONSTRAINT uq_event_match_station_series UNIQUE(event_id, match_number, tournament_level, series, station);
