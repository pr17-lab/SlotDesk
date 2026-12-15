-- Up Migration
-- SlotDesk is India only now: every room uses Asia/Kolkata, so the per-room
-- zone goes. Stop first if any room has another zone, so no room silently
-- changes its hours. Asia/Calcutta is the old name of the same zone.
DO $$
DECLARE
  other_zones bigint;
BEGIN
  SELECT count(*) INTO other_zones
  FROM resources
  WHERE time_zone NOT IN ('Asia/Kolkata', 'Asia/Calcutta');

  IF other_zones > 0 THEN
    RAISE EXCEPTION '% resource(s) use a time zone other than Asia/Kolkata', other_zones;
  END IF;
END
$$;

ALTER TABLE resources DROP COLUMN time_zone;

-- Down Migration
ALTER TABLE resources ADD COLUMN time_zone text NOT NULL DEFAULT 'Asia/Kolkata';
