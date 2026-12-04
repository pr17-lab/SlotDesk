-- Up Migration
-- A customer's phone, and email becomes optional. Bookings made before this
-- have an email and no phone, so the phone column allows NULL. The database
-- makes sure every booking has one way to reach the customer. "A new booking
-- needs an Indian phone number" lives in the API: a database rule for it would
-- also run on updates, so an old booking could no longer be cancelled.
ALTER TABLE bookings
  ADD COLUMN customer_phone text,
  ALTER COLUMN customer_email DROP NOT NULL,
  ADD CONSTRAINT bookings_customer_phone_check
    CHECK (char_length(customer_phone) BETWEEN 1 AND 20),
  ADD CONSTRAINT bookings_customer_contact_check
    CHECK (customer_phone IS NOT NULL OR customer_email IS NOT NULL);

-- Down Migration
-- SET NOT NULL fails once a booking has no email. That is on purpose: going
-- down must not delete bookings.
ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_customer_contact_check,
  DROP CONSTRAINT IF EXISTS bookings_customer_phone_check,
  DROP COLUMN IF EXISTS customer_phone,
  ALTER COLUMN customer_email SET NOT NULL;
