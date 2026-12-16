-- Up Migration
-- customer_phone_key is computed from customer_phone, so no booking data is
-- lost. The index goes first, then the column, then the function the column
-- used.
DROP INDEX bookings_org_phone_key_idx;
ALTER TABLE bookings DROP COLUMN customer_phone_key;
DROP FUNCTION phone_key(text);

-- Down Migration
-- The same as 20261210150000000_phone-key.sql. Adding the column fills it in
-- for every existing booking.
CREATE FUNCTION phone_key(phone text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN right(regexp_replace(phone, '\D', '', 'g'), 10);

ALTER TABLE bookings
  ADD COLUMN customer_phone_key text
    GENERATED ALWAYS AS (phone_key(customer_phone)) STORED;

CREATE INDEX bookings_org_phone_key_idx
  ON bookings (org_id, customer_phone_key);
