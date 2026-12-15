// Closing a day while bookings arrive for it (closed days, race test).
//
// Each round, one call closes a day and eight createBooking calls try to
// book different half hours on that same day, all started in the same tick.
// closeDays and createBooking both lock the resource row first, so whoever
// gets the lock goes first. After every round:
//   - every booking was either created or refused as not offered, never an
//     error, and
//   - the count closeDays returned equals the confirmed bookings on that day.
// That is the promise to staff: once a close returns, no booking can land on
// the day and every booking already there was counted. closeDays takes the lock
// explicitly. Its insert would wait anyway, because the foreign key check locks
// the same room row (removing FOR UPDATE leaves these tests green); the
// explicit lock keeps the rule from resting on that side effect.
//
// It calls the data functions on the app's pool, not HTTP, so a round is
// fast. The pool has 10 connections; a round uses 9.
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadAppOnTestDatabase } from './helpers/auth-app.js';
import {
  insertOrg,
  insertResource,
  insertService,
} from './helpers/booking-data.js';
import {
  connectAndVerify,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const BOOKERS = 8;
const ROUNDS = 25;

const { pool } = await loadAppOnTestDatabase();
// After the app loads: availability.js reads the config, which must see the
// test database.
const { addDays, localToday } = await import('../../src/availability.js');
const { createClient } = requireTestDatabase();
const { createBooking } = await import('../../src/data/bookings.js');
const { closeDays } = await import('../../src/data/closed-days.js');

let client: pg.Client;
let orgId: string;
let resourceId: string;
let serviceId: string;

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  orgId = String(await insertOrg(client, 'Closed Days Race Org'));
  resourceId = String(await insertResource(client, BigInt(orgId), 'Race Room'));
  serviceId = String(
    await insertService(client, BigInt(orgId), 'Half hour', 30),
  );
  // Open all day, every day.
  for (let weekday = 1; weekday <= 7; weekday++) {
    await client.query(
      `INSERT INTO working_hours (org_id, resource_id, weekday, start_minute, end_minute)
       VALUES ($1, $2, $3, 0, 1440)`,
      [orgId, resourceId, weekday],
    );
  }
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

it('keeps the close count equal to the bookings on the day, over 25 rounds', async () => {
  const now = new Date();
  const firstDay = addDays(localToday(now), 3);
  let created = 0;
  let refused = 0;

  for (let round = 0; round < ROUNDS; round++) {
    const day = addDays(firstDay, round);
    const bookings = Array.from({ length: BOOKERS }, (_, i) =>
      createBooking(
        orgId,
        {
          resourceId,
          serviceId,
          // 10:00, 10:30, ... 13:30, all distinct and offered.
          startsAt: new Date(
            Date.parse(`${day}T10:00:00Z`) + i * 30 * 60 * 1000,
          ).toISOString(),
          customerName: 'Race Bot',
          customerPhone: '98765 43210',
        },
        now,
      ),
    );
    const [closed, ...results] = await Promise.all([
      closeDays(orgId, resourceId, day, day),
      ...bookings,
    ]);

    for (const result of results) {
      expect(['created', 'notOffered']).toContain(result.status);
      if (result.status === 'created') created++;
      else refused++;
    }
    const stored = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM bookings
       WHERE org_id = $1 AND resource_id = $2 AND status = 'confirmed'
         AND starts_at >= $3 AND starts_at < $4`,
      [orgId, resourceId, `${day}T00:00:00Z`, `${addDays(day, 1)}T00:00:00Z`],
    );
    expect(closed).toEqual([
      { date: day, confirmedBookings: stored.rows[0]!.count },
    ]);
  }

  // Both outcomes should show up across the rounds, or the race was not
  // really racing. Printed so a run shows the mix.
  console.log(`closed-days race: ${created} created, ${refused} refused`);
});

// The two orders, forced instead of left to chance, so each is proved on its
// own. A raw client plays one side and holds the room's lock; the real
// function plays the other and must wait for it.
const PENDING = Symbol('pending');
// The answer of `promise` if it settles within `ms`, otherwise PENDING.
async function within<T>(promise: Promise<T>, ms: number) {
  return Promise.race([
    promise,
    new Promise<typeof PENDING>((resolve) => setTimeout(resolve, ms, PENDING)),
  ]);
}

it('makes a close wait for a booking that holds the lock, then counts it', async () => {
  const day = addDays(localToday(new Date()), 40);
  const booker = createClient();
  await connectAndVerify(booker);
  try {
    // A booking in flight: it has the lock and has read "not closed".
    await booker.query('BEGIN');
    await booker.query(
      'SELECT id FROM resources WHERE org_id = $1 AND id = $2 FOR UPDATE',
      [orgId, resourceId],
    );
    const closing = closeDays(orgId, resourceId, day, day);
    // The close waits here: for its FOR UPDATE, or for the foreign key
    // check's lock on the same row.
    expect(await within(closing, 400)).toBe(PENDING);
    await booker.query(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
         customer_name, customer_phone)
       VALUES ($1, $2, $3, $4, $5, 'Held', '98765 43210')`,
      [orgId, resourceId, serviceId, `${day}T10:00:00Z`, `${day}T10:30:00Z`],
    );
    await booker.query('COMMIT');
    expect(await closing).toEqual([{ date: day, confirmedBookings: 1 }]);
  } finally {
    await booker.end();
  }
});

it('makes a booking wait for a close that holds the lock, then refuses the day', async () => {
  const day = addDays(localToday(new Date()), 41);
  const closer = createClient();
  await connectAndVerify(closer);
  try {
    // A close in flight: it has the lock and has written the closed day.
    await closer.query('BEGIN');
    await closer.query(
      'SELECT id FROM resources WHERE org_id = $1 AND id = $2 FOR UPDATE',
      [orgId, resourceId],
    );
    await closer.query(
      'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3)',
      [orgId, resourceId, day],
    );
    const booking = createBooking(
      orgId,
      {
        resourceId,
        serviceId,
        startsAt: `${day}T10:00:00Z`,
        customerName: 'Late',
        customerPhone: '98765 43210',
      },
      new Date(),
    );
    expect(await within(booking, 400)).toBe(PENDING);
    await closer.query('COMMIT');
    // Without the closed-days read in createBooking this would be 'created'.
    expect(await booking).toEqual({ status: 'notOffered' });
  } finally {
    await closer.end();
  }
});
