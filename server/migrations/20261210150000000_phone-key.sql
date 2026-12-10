-- Up Migration
-- One standard form of a phone number, so the same person is found however
-- the number was typed: the last 10 digits. All three shapes we accept (10
-- digits, 0 and 10 digits, 91 and 10 digits) end in the same 10. IMMUTABLE
-- (same input, same answer, always) is what lets PostgreSQL use it in a
-- generated column.
CREATE FUNCTION phone_key(phone text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN right(regexp_replace(phone, '\D', '', 'g'), 10);

-- The key of each booking's phone, kept by the database itself, so the app
-- can never store a wrong one. NULL for a booking with no phone.
--
-- Two things to know before changing phone_key() later:
-- 1. A stored generated column is only computed when its row is written. A
--    changed function does not recompute the keys already stored, so any
--    change needs a backfill in the same migration, or old rows stop
--    matching. Rewriting each row recomputes it, for example
--    UPDATE bookings SET customer_phone = customer_phone;
-- 2. Adding a stored generated column rewrites the whole bookings table
--    under an ACCESS EXCLUSIVE lock: no reads or writes on bookings until it
--    finishes. That is milliseconds on a table this small. A large table
--    would need a plain column and a backfill in batches instead.
ALTER TABLE bookings
  ADD COLUMN customer_phone_key text
    GENERATED ALWAYS AS (phone_key(customer_phone)) STORED;

-- Finds one business's bookings for a number.
CREATE INDEX bookings_org_phone_key_idx
  ON bookings (org_id, customer_phone_key);

-- Down Migration
DROP INDEX IF EXISTS bookings_org_phone_key_idx;
ALTER TABLE bookings DROP COLUMN IF EXISTS customer_phone_key;
DROP FUNCTION IF EXISTS phone_key(text);
