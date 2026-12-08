// Database rule tests for bookings.visit. Each test proves one database rule
// on a direct connection, without the API.
// Uses TEST_DATABASE_URL only, never DATABASE_URL (D-016).
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  insertOrg,
  insertResource,
  insertService,
} from './helpers/booking-data.js';
import {
  connectAndVerify,
  expectError,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const { createClient } = requireTestDatabase();

let client: pg.Client;
let orgA: bigint;
let resourceA: bigint;
let serviceA: bigint;

async function insertBooking(
  startsAt: string,
  endsAt: string,
  extra: { status?: string; visit?: string } = {},
): Promise<string> {
  const r = await client.query<{ id: string }>(
    `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
       customer_name, customer_phone, status, visit)
     VALUES ($1, $2, $3, $4, $5, 'Visit Rules', '98765 43210',
       COALESCE($6, 'confirmed'), COALESCE($7, 'expected'))
     RETURNING id`,
    [
      orgA,
      resourceA,
      serviceA,
      startsAt,
      endsAt,
      extra.status ?? null,
      extra.visit ?? null,
    ],
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  orgA = await insertOrg(client, 'Visit Rules Org');
  resourceA = await insertResource(client, orgA, 'Chair 1');
  serviceA = await insertService(client, orgA, 'Check-up', 30);
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
});

beforeEach(async () => {
  await client.query('TRUNCATE bookings');
});

describe('bookings.visit constraint tests', () => {
  it('starts every booking as expected', async () => {
    const id = await client.query<{ visit: string }>(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
         customer_name, customer_phone)
       VALUES ($1, $2, $3, '2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z',
         'Default Visit', '98765 43210')
       RETURNING visit`,
      [orgA, resourceA, serviceA],
    );
    expect(id.rows[0]!.visit).toBe('expected');
  });

  it.each(['expected', 'arrived', 'done', 'no_show'])(
    'accepts %s',
    async (v) => {
      await insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
        visit: v,
      });
    },
  );

  it('refuses a value that is not a visit state (23514)', async () => {
    const err = await expectError(() =>
      insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
        visit: 'late',
      }),
    );
    expect(err.code).toBe('23514');
    expect(err.constraint).toBe('bookings_visit_check');
  });

  it('refuses a cancelled booking that has a visit outcome (23514)', async () => {
    const err = await expectError(() =>
      insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
        status: 'cancelled',
        visit: 'arrived',
      }),
    );
    expect(err.code).toBe('23514');
    expect(err.constraint).toBe('bookings_visit_confirmed_check');
  });

  it('refuses cancelling a booking whose visit is marked (23514)', async () => {
    const id = await insertBooking(
      '2099-01-05T09:00:00Z',
      '2099-01-05T09:30:00Z',
      { visit: 'no_show' },
    );
    const err = await expectError(() =>
      client.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [
        id,
      ]),
    );
    expect(err.constraint).toBe('bookings_visit_confirmed_check');
  });

  it('accepts a cancelled booking whose visit is expected', async () => {
    await insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
      status: 'cancelled',
    });
  });

  // The reason the visit is its own column: an arrived, done or no-show
  // booking is still confirmed, so it still holds its slot.
  it.each(['arrived', 'done', 'no_show'])(
    'a %s booking still blocks an overlapping confirmed booking (23P01)',
    async (v) => {
      await insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
        visit: v,
      });
      const err = await expectError(() =>
        insertBooking('2099-01-05T09:15:00Z', '2099-01-05T09:45:00Z'),
      );
      expect(err.code).toBe('23P01');
      expect(err.constraint).toBe('bookings_no_overlap');
    },
  );

  it('still lets the next slot be booked after a marked one', async () => {
    await insertBooking('2099-01-05T09:00:00Z', '2099-01-05T09:30:00Z', {
      visit: 'done',
    });
    await insertBooking('2099-01-05T09:30:00Z', '2099-01-05T10:00:00Z');
    const r = await client.query('SELECT 1 FROM bookings');
    expect(r.rowCount).toBe(2);
  });
});
