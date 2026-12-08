-- Up Migration
-- A day a resource is closed, whatever its weekly hours say (D-032 grew a
-- dated exception). One row per room and local date; whole days only. The
-- availability code skips these dates, and booking uses the same code, so a
-- closed day is neither offered nor bookable.
-- closed_on is a date on the resource's own calendar (its time zone), not a
-- UTC date. No reason or note column: a reason such as "surgery" would be
-- personal data we have no need to keep.
-- No ON DELETE CASCADE (D-026).
CREATE TABLE closed_days (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      bigint NOT NULL,
  resource_id bigint NOT NULL,
  closed_on   date NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Composite foreign key: a closed day cannot point at another
  -- organization's resource (D-011).
  CONSTRAINT closed_days_resource_fkey
    FOREIGN KEY (org_id, resource_id) REFERENCES resources (org_id, id),
  CONSTRAINT closed_days_one_per_day UNIQUE (org_id, resource_id, closed_on)
);

-- Down Migration
DROP TABLE closed_days;
