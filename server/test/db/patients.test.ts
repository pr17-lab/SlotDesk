// Patient lookup through the real app on the test database: who may look, how
// one number written three ways finds one patient, what comes back, the cap
// of 100 with totals over everything, and isolation between organizations.
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
  type TestUser,
} from './helpers/auth-app.js';
import {
  connectAndVerify,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';
const EVIL_ORIGIN = 'https://evil.example';
// 15+ characters, the minimum set in src/auth.ts. Never printed.
const PASSWORD = 'patient-lookup-pw-15ch';

const { app, pool } = await loadAppOnTestDatabase();
const { createClient } = requireTestDatabase();

let client: pg.Client;
let alice: TestUser; // owner of org A
let bob: TestUser; // staff of org A
let carol: TestUser; // in no organization
let dave: TestUser; // owner of org B
let orgA: string;
let orgB: string;
let roomA: string;
let roomB: string;
let serviceA: string;
let serviceB: string;

const HOUR = 3_600_000;
// Bookings are placed in the past, one hour apart, from a fixed start, so
// they never overlap and the order is known.
const BASE = Date.parse('2026-01-05T04:00:00Z');

type Extra = {
  orgId?: string;
  resourceId?: string;
  serviceId?: string;
  name?: string;
  status?: 'confirmed' | 'cancelled';
  visit?: 'expected' | 'arrived' | 'done' | 'no_show';
  source?: 'staff' | 'public';
};

// slot 0 is the oldest. A phone of null makes an email-only booking.
async function insertBooking(
  phone: string | null,
  slot: number,
  extra: Extra = {},
): Promise<string> {
  const start = new Date(BASE + slot * HOUR);
  const end = new Date(start.getTime() + HOUR / 2);
  const r = await client.query<{ id: string }>(
    `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
       customer_name, customer_phone, customer_email, status, visit, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      extra.orgId ?? orgA,
      extra.resourceId ?? roomA,
      extra.serviceId ?? serviceA,
      start,
      end,
      extra.name ?? 'Asha Rao',
      phone,
      phone === null ? 'asha@example.com' : null,
      extra.status ?? 'confirmed',
      extra.visit ?? 'expected',
      extra.source ?? 'staff',
    ],
  );
  return r.rows[0]!.id;
}

const lookupPath = (orgId: string) => `/api/orgs/${orgId}/patients/lookup`;

const lookup = (cookie: string, orgId: string, body: unknown) =>
  request(app)
    .post(lookupPath(orgId))
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send(body as object);

async function createRoomAndService(
  cookie: string,
  orgId: string,
  roomName: string,
  serviceName: string,
): Promise<{ room: string; service: string }> {
  const room = await request(app)
    .post(`/api/orgs/${orgId}/resources`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ name: roomName, timeZone: 'UTC' });
  expect(room.status).toBe(201);
  const service = await request(app)
    .post(`/api/orgs/${orgId}/services`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ name: serviceName, durationMinutes: 30 });
  expect(service.status).toBe(201);
  return { room: room.body.id as string, service: service.body.id as string };
}

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: 'pl-alice@example.com',
    password: PASSWORD,
    name: 'Alice',
  });
  bob = await createUser(app, client, {
    email: 'pl-bob@example.com',
    password: PASSWORD,
    name: 'Bob',
  });
  carol = await createUser(app, client, {
    email: 'pl-carol@example.com',
    password: PASSWORD,
    name: 'Carol',
  });
  dave = await createUser(app, client, {
    email: 'pl-dave@example.com',
    password: PASSWORD,
    name: 'Dave',
  });
  orgA = await createOrg(app, alice.cookie, 'Lookup Org A');
  orgB = await createOrg(app, dave.cookie, 'Lookup Org B');
  await client.query(
    "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'staff')",
    [orgA, bob.id],
  );
  ({ room: roomA, service: serviceA } = await createRoomAndService(
    alice.cookie,
    orgA,
    'Chair A',
    'Cleaning',
  ));
  ({ room: roomB, service: serviceB } = await createRoomAndService(
    dave.cookie,
    orgB,
    'Chair B',
    'Checkup',
  ));
});

afterEach(async () => {
  await client.query('DELETE FROM bookings');
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

describe('the phone key', () => {
  it.each([
    ['98765 43210', '9876543210'],
    ['098765-43210', '9876543210'],
    ['+91 (98765) 43210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['022 2345 6789', '2223456789'],
  ])('turns %s into %s', async (typed, key) => {
    const id = await insertBooking(typed, 0);
    const r = await client.query<{ key: string | null }>(
      'SELECT customer_phone_key AS key FROM bookings WHERE id = $1',
      [id],
    );
    expect(r.rows[0]!.key).toBe(key);
  });

  it('is NULL for a booking with no phone', async () => {
    const id = await insertBooking(null, 0);
    const r = await client.query<{ key: string | null }>(
      'SELECT customer_phone_key AS key FROM bookings WHERE id = $1',
      [id],
    );
    expect(r.rows[0]!.key).toBeNull();
  });

  it('follows the phone when the phone changes', async () => {
    const id = await insertBooking('98765 43210', 0);
    await client.query(
      "UPDATE bookings SET customer_phone = '91234 56789' WHERE id = $1",
      [id],
    );
    const r = await client.query<{ key: string | null }>(
      'SELECT customer_phone_key AS key FROM bookings WHERE id = $1',
      [id],
    );
    expect(r.rows[0]!.key).toBe('9123456789');
  });

  it('cannot be written by hand', async () => {
    await expect(
      client.query(
        `INSERT INTO bookings (org_id, resource_id, service_id, starts_at,
           ends_at, customer_name, customer_phone, customer_phone_key)
         VALUES ($1, $2, $3, now(), now() + interval '1 hour', 'X',
           '98765 43210', '0000000000')`,
        [orgA, roomA, serviceA],
      ),
      // 428C9: PostgreSQL's "generated always" error, not any other refusal.
    ).rejects.toMatchObject({ code: '428C9' });
  });
});

describe('401 and 403: the session and origin checks', () => {
  it('returns 401 without a cookie', async () => {
    await insertBooking('98765 43210', 0);
    const res = await request(app)
      .post(lookupPath(orgA))
      .set('Origin', TRUSTED_ORIGIN)
      .send({ phone: '98765 43210' });
    expect(res.status).toBe(401);
  });

  it.each([
    ['missing', undefined],
    [EVIL_ORIGIN, EVIL_ORIGIN],
  ])('rejects Origin %s', async (_label, origin) => {
    await insertBooking('98765 43210', 0);
    let req = request(app).post(lookupPath(orgA)).set('Cookie', alice.cookie);
    if (origin !== undefined) req = req.set('Origin', origin);
    expect((await req.send({ phone: '98765 43210' })).status).toBe(403);
  });
});

describe('who may look', () => {
  it.each([
    ['the owner', () => alice],
    ['staff', () => bob],
  ])('lets %s look a number up', async (_name, who) => {
    await insertBooking('98765 43210', 0);
    const res = await lookup(who().cookie, orgA, { phone: '98765 43210' });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
  });

  it.each([
    ['someone in no organization', () => carol],
    ['the owner of another organization', () => dave],
  ])('answers 404 to %s, same as an unknown number', async (_n, who) => {
    await insertBooking('98765 43210', 0);
    const res = await lookup(who().cookie, orgA, { phone: '98765 43210' });
    expect(res.status).toBe(404);
    const unknown = await lookup(who().cookie, orgA, { phone: '91234 56789' });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual(res.body);
  });
});

describe('what a lookup returns', () => {
  it('finds one patient however the number was typed', async () => {
    const a = await insertBooking('98765 43210', 0);
    const b = await insertBooking('098765-43210', 1);
    const c = await insertBooking('+91 (98765) 43210', 2);
    await insertBooking('91234 56789', 3, { name: 'Someone Else' });

    const res = await lookup(alice.cookie, orgA, { phone: '+91 98765 43210' });

    expect(res.status).toBe(200);
    expect(res.body.bookings.map((x: { id: string }) => x.id)).toEqual([
      c,
      b,
      a,
    ]);
    expect(res.body.total).toBe(3);
    expect(res.body.names).toEqual(['Asha Rao']);
    expect(res.body.truncated).toBe(false);
  });

  it('returns each booking with room, service, times, status and visit', async () => {
    const id = await insertBooking('98765 43210', 0, {
      status: 'confirmed',
      visit: 'done',
      source: 'public',
    });

    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });

    expect(res.body.bookings).toEqual([
      {
        id,
        resourceId: roomA,
        resourceName: 'Chair A',
        serviceId: serviceA,
        serviceName: 'Cleaning',
        startsAt: new Date(BASE).toISOString(),
        status: 'confirmed',
        visit: 'done',
        source: 'public',
        customerName: 'Asha Rao',
      },
    ]);
  });

  it('includes cancelled bookings, marked as cancelled', async () => {
    await insertBooking('98765 43210', 0, { status: 'cancelled' });
    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    expect(res.body.bookings[0].status).toBe('cancelled');
    expect(res.body.total).toBe(1);
  });

  it('lists every name under a shared number, the most recent first', async () => {
    await insertBooking('98765 43210', 0, { name: 'Ravi Rao' });
    await insertBooking('98765 43210', 1, { name: 'Asha Rao' });
    await insertBooking('98765 43210', 2, { name: 'Ravi Rao' });
    await insertBooking('98765 43210', 3, { name: 'Meena Rao' });

    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });

    expect(res.body.names).toEqual(['Meena Rao', 'Ravi Rao', 'Asha Rao']);
  });

  it('counts done and no-show visits', async () => {
    await insertBooking('98765 43210', 0, { visit: 'done' });
    await insertBooking('98765 43210', 1, { visit: 'done' });
    await insertBooking('98765 43210', 2, { visit: 'no_show' });
    await insertBooking('98765 43210', 3, { visit: 'arrived' });
    await insertBooking('98765 43210', 4);
    await insertBooking('98765 43210', 5, { status: 'cancelled' });

    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });

    expect(res.body.total).toBe(6);
    expect(res.body.done).toBe(2);
    expect(res.body.noShow).toBe(1);
  });

  it('does not find a booking that has no phone', async () => {
    await insertBooking(null, 0);
    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    expect(res.status).toBe(404);
  });
});

describe('the cap of 100', () => {
  async function insertMany(count: number, firstVisit?: string) {
    await client.query(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at,
         ends_at, customer_name, customer_phone, visit)
       SELECT $1, $2, $3, to_timestamp($4 / 1000.0 + n * 3600),
         to_timestamp($4 / 1000.0 + n * 3600 + 1800), 'Many', '98765 43210',
         CASE WHEN n = 0 THEN $5 ELSE 'expected' END
       FROM generate_series(0, $6::int - 1) AS n`,
      [orgA, roomA, serviceA, BASE, firstVisit ?? 'expected', count],
    );
  }

  it('returns exactly 100 and is not truncated at 100', async () => {
    await insertMany(100);
    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    expect(res.body.bookings).toHaveLength(100);
    expect(res.body.total).toBe(100);
    expect(res.body.truncated).toBe(false);
  });

  it('is truncated at 101, newest 100 first, with totals over all 101', async () => {
    // The oldest one is the only one marked, and falls outside the 100.
    await insertMany(101, 'done');
    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    expect(res.body.bookings).toHaveLength(100);
    expect(res.body.total).toBe(101);
    expect(res.body.truncated).toBe(true);
    expect(res.body.done).toBe(1);
    expect(
      res.body.bookings.every((b: { visit: string }) => b.visit !== 'done'),
    ).toBe(true);
    // Newest first.
    const times = res.body.bookings.map((b: { startsAt: string }) =>
      Date.parse(b.startsAt),
    );
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect(times[0]).toBe(BASE + 100 * HOUR);
  });
});

describe('isolation between organizations', () => {
  it("never returns another organization's bookings for the same number", async () => {
    await insertBooking('98765 43210', 0, { name: 'Org A Patient' });
    await insertBooking('98765 43210', 1, {
      orgId: orgB,
      resourceId: roomB,
      serviceId: serviceB,
      name: 'Org B Patient',
    });

    const a = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    const b = await lookup(dave.cookie, orgB, { phone: '98765 43210' });

    expect(a.body.total).toBe(1);
    expect(a.body.names).toEqual(['Org A Patient']);
    expect(a.body.bookings[0].resourceName).toBe('Chair A');
    expect(b.body.total).toBe(1);
    expect(b.body.names).toEqual(['Org B Patient']);
    expect(b.body.bookings[0].resourceName).toBe('Chair B');
  });

  it("answers 404, not another organization's data, when only the other one has the number", async () => {
    await insertBooking('98765 43210', 0, {
      orgId: orgB,
      resourceId: roomB,
      serviceId: serviceB,
    });
    const res = await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    expect(res.status).toBe(404);
  });
});

describe('400: the request body', () => {
  it.each([
    ['no phone', {}],
    ['a phone that is not text', { phone: 9876543210 }],
    ['an empty phone', { phone: '' }],
    ['a number that is not Indian', { phone: '+1 415 555 0100' }],
    ['letters', { phone: 'call me' }],
    ['an extra key', { phone: '98765 43210', orgId: '1' }],
  ])('refuses %s', async (_label, body) => {
    await insertBooking('98765 43210', 0);
    const res = await lookup(alice.cookie, orgA, body);
    expect(res.status).toBe(400);
  });

  it('refuses a missing body', async () => {
    const res = await request(app)
      .post(lookupPath(orgA))
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie);
    expect(res.status).toBe(400);
  });

  it('keeps the number out of the address: a GET is not a lookup', async () => {
    const res = await request(app)
      .get(`${lookupPath(orgA)}?phone=9876543210`)
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie);
    expect(res.status).toBe(404);
  });
});

describe('what a lookup changes', () => {
  it('nothing', async () => {
    await insertBooking('98765 43210', 0);
    const before = await client.query('SELECT * FROM bookings ORDER BY id');
    await lookup(alice.cookie, orgA, { phone: '98765 43210' });
    const after = await client.query('SELECT * FROM bookings ORDER BY id');
    expect(after.rows).toEqual(before.rows);
  });
});
