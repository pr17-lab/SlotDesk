-- Up Migration
-- How customers reach a business: a phone and, optionally, an email, both
-- typed by the owner. NULL means not given, so every existing organization
-- starts empty. The checks only limit the length; the format rules (at least
-- 7 digits, allowed characters, a real email) and "a page that is on needs a
-- phone" live in the API, where they can say what is wrong.
ALTER TABLE organizations
  ADD COLUMN contact_phone text,
  ADD COLUMN contact_email text,
  ADD CONSTRAINT organizations_contact_phone_check
    CHECK (char_length(contact_phone) BETWEEN 1 AND 20),
  ADD CONSTRAINT organizations_contact_email_check
    CHECK (char_length(contact_email) BETWEEN 1 AND 254);

-- Down Migration
ALTER TABLE organizations
  DROP CONSTRAINT IF EXISTS organizations_contact_email_check,
  DROP CONSTRAINT IF EXISTS organizations_contact_phone_check,
  DROP COLUMN IF EXISTS contact_email,
  DROP COLUMN IF EXISTS contact_phone;
