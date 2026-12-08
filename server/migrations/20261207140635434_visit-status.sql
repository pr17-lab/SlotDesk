-- Up Migration
-- What happened at a visit, kept apart from `status`. `status` says whether
-- the slot is still held and is what the no-overlap rule reads, so an
-- arrived or finished visit stays 'confirmed' and keeps its slot. Rows made
-- before this are 'expected'.
ALTER TABLE bookings
  ADD COLUMN visit text NOT NULL DEFAULT 'expected',
  ADD CONSTRAINT bookings_visit_check
    CHECK (visit IN ('expected', 'arrived', 'done', 'no_show')),
  -- A cancelled booking has no visit outcome.
  ADD CONSTRAINT bookings_visit_confirmed_check
    CHECK (status = 'confirmed' OR visit = 'expected');

-- Down Migration
ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_visit_confirmed_check,
  DROP CONSTRAINT IF EXISTS bookings_visit_check,
  DROP COLUMN IF EXISTS visit;
