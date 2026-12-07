import type pg from 'pg';
import { addDays, datesInRange, localDaysToUtcRange } from '../availability.js';
import { pool, withTransaction } from '../db.js';

// closed_on is a date column and pg would turn it into a JavaScript Date at
// local midnight (pg-types parses type 1082 that way). Every query here asks
// for the text instead, so the code only ever sees YYYY-MM-DD.
export const CLOSED_ON = 'closed_on::text';

// The closed dates of one resource from `from` to `to`, both included,
// sorted. Used by the availability hint.
export async function listClosedDays(
  orgId: string,
  resourceId: string,
  from: string,
  to: string,
): Promise<string[]> {
  const result = await pool.query<{ closedOn: string }>(
    `SELECT ${CLOSED_ON} AS "closedOn" FROM closed_days
     WHERE org_id = $1 AND resource_id = $2
       AND closed_on >= $3::date AND closed_on <= $4::date
     ORDER BY closed_on`,
    [orgId, resourceId, from, to],
  );
  return result.rows.map((row) => row.closedOn);
}

// Every closed date of one resource from `from` on, sorted. At most a year
// and a bit exists ahead of today (the route refuses a later close).
export async function listClosedDaysFrom(
  orgId: string,
  resourceId: string,
  from: string,
): Promise<string[]> {
  const result = await pool.query<{ closedOn: string }>(
    `SELECT ${CLOSED_ON} AS "closedOn" FROM closed_days
     WHERE org_id = $1 AND resource_id = $2 AND closed_on >= $3::date
     ORDER BY closed_on`,
    [orgId, resourceId, from],
  );
  return result.rows.map((row) => row.closedOn);
}

// The closed dates createBooking needs, read on its own client after the row
// lock. Not a function of the slot's date on purpose: parsing the start here
// could disagree with bookableSlot about what a start means, and a missed
// closed day would be a booking on a closed day. A start before the
// resource's today is refused by `now` anyway, so the read starts two days
// before the UTC date of `now` (the zone offsets span 26 hours).
export async function readClosedDaysForBooking(
  client: pg.PoolClient,
  orgId: string,
  resourceId: string,
  now: Date,
): Promise<string[]> {
  const from = addDays(now.toISOString().slice(0, 10), -2);
  const result = await client.query<{ closedOn: string }>(
    `SELECT ${CLOSED_ON} AS "closedOn" FROM closed_days
     WHERE org_id = $1 AND resource_id = $2 AND closed_on >= $3::date
     ORDER BY closed_on`,
    [orgId, resourceId, from],
  );
  return result.rows.map((row) => row.closedOn);
}

export type ClosedDay = { date: string; confirmedBookings: number };

// Closes every local date from `from` to `to` for one resource and says how
// many confirmed bookings still start on each. Returns null if the resource
// isn't in this organization.
//
// Same lock-first shape as booking and saving working hours: lock the
// resource row, then write, then read. A booking that got the lock first has
// committed before our count (each statement sees what was committed before
// it began, in READ COMMITTED), so it is counted. A booking that waits runs
// after we commit, finds the closed date and is refused. So once this
// returns, no booking can land on these days and every one already there is
// in the numbers.
//
// A date that is already closed is left alone, so a repeat is safe.
export async function closeDays(
  orgId: string,
  resourceId: string,
  timeZone: string,
  from: string,
  to: string,
): Promise<ClosedDay[] | null> {
  return withTransaction(async (client) => {
    const resource = await client.query(
      'SELECT id FROM resources WHERE org_id = $1 AND id = $2 FOR UPDATE',
      [orgId, resourceId],
    );
    if (resource.rowCount === 0) {
      // Nothing was written, so committing here is harmless.
      return null;
    }
    const dates = datesInRange(from, to);
    await client.query(
      `INSERT INTO closed_days (org_id, resource_id, closed_on)
       SELECT $1::bigint, $2::bigint, day FROM unnest($3::date[]) AS day
       ON CONFLICT ON CONSTRAINT closed_days_one_per_day DO NOTHING`,
      [orgId, resourceId, dates],
    );
    const days: ClosedDay[] = [];
    for (const date of dates) {
      // The day's UTC range comes from availability.ts, where every
      // conversion between local time and UTC lives (D-032).
      const range = localDaysToUtcRange(date, date, timeZone);
      const count = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM bookings
         WHERE org_id = $1 AND resource_id = $2 AND status = 'confirmed'
           AND starts_at >= $3 AND starts_at < $4`,
        [orgId, resourceId, range.start, range.end],
      );
      days.push({ date, confirmedBookings: count.rows[0].count });
    }
    return days;
  });
}

// Reopens one date. No lock: reopening only adds slots, and the
// bookings_no_overlap constraint still decides overlaps. Reopening a date
// that is not closed changes nothing, so a retry is safe.
export async function reopenDay(
  orgId: string,
  resourceId: string,
  date: string,
): Promise<void> {
  await pool.query(
    `DELETE FROM closed_days
     WHERE org_id = $1 AND resource_id = $2 AND closed_on = $3::date`,
    [orgId, resourceId, date],
  );
}
