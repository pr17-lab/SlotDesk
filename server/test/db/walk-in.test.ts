// Walk-ins through the real app on the test database: the earliest free start
// from now, saved as confirmed and arrived, nothing saved when there is no
// free time, closed days and hours, who may use it, and bad bodies.
//
// The server decides "now" with the database's clock, so the tests build
// everything around the real time in IST.
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
  observed,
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
const PASSWORD = 'walk-in-test-pw-15ch';
const UNKNOWN = '999999';
const MINUTE = 60_000;
const NO_FREE_TIME = 'No free time in the next 2 hours';

const { app, pool } = await loadAppOnTestDatabase();
// After the app loads: availability.js reads the config, which must see the
// test database.
const { localToday } = await import('../../src/availability.js');
const { createClient } = requireTestDatabase();

// Minutes since IST midnight when the file loads. IST is UTC+05:30 all year.
const ist = new Date(Date.now() + 330 * MINUTE);
const NOW_MINUTE = ist.getUTCHours() * 60 + ist.getUTCMinutes();
// A walk-in only looks at today in IST. After 22:30 IST there isn't enough of
// today left for the cases that need a free start, so they wait for another
// hour; test/availability.test.ts checks the same rules with a fixed clock.
const TODAY_HAS_TIME = NOW_MINUTE <= 22 * 60 + 30;
// The quarter-hour that has just started.
const QUARTER = NOW_MINUTE - (NOW_MINUTE % 15);

let client: pg.Client;
let alice: TestUser; // owner of org A
let bob: TestUser; // staff of org A
let carol: TestUser; // in no organization
let dave: TestUser; // owner of org B
let orgA: string;
let orgB: string;
let room: string; // open all day, every day
let roomB: string;
let serviceA: string; // 30 minutes
let serviceB: string;

const walkInPath = (orgId: string) => `/api/orgs/${orgId}/bookings/walk-in`;

const walkIn = (
  cookie: string,
  orgId: string,
  body: object,
  origin = TRUSTED_ORIGIN,
) =>
  request(app)
    .post(walkInPath(orgId))
    .set('Origin', origin)
    .set('Cookie', cookie)
    .send(body);

const good = () => ({
  resourceId: room,
  serviceId: serviceA,
  customerName: 'Asha Rao',
  customerPhone: '98765 43210',
});

async function post(cookie: string, path: string, body: object) {
  const res = await request(app)
    .post(path)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send(body);
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function setHours(
  cookie: string,
  orgId: string,
  resourceId: string,
  startMinute: number,
  endMinute: number,
) {
  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute,
    endMinute,
  }));
  const res = await request(app)
    .put(`/api/orgs/${orgId}/resources/${resourceId}/working-hours`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ windows });
  expect(res.status).toBe(200);
}

async function newRoom(cookie: string, orgId: string, name: string) {
  const id = await post(cookie, `/api/orgs/${orgId}/resources`, { name });
  await setHours(cookie, orgId, id, 0, 1440);
  return id;
}

// Fills the room from an hour ago to three hours from now, so no start in
// the next 2 hours is free.
async function fillNext3Hours(resourceId: string = room) {
  const start = new Date(Date.now() - 60 * MINUTE);
  const end = new Date(Date.now() + 180 * MINUTE);
  await client.query(
    `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
       customer_name, customer_phone)
     VALUES ($1, $2, $3, $4, $5, 'Busy', '98765 43210')`,
    [orgA, resourceId, serviceA, start, end],
  );
}

type Row = {
  status: string;
  visit: string;
  source: string;
  starts_at: Date;
  ends_at: Date;
};
const rows = async (): Promise<Row[]> =>
  (
    await client.query<Row>(
      `SELECT status, visit, source, starts_at, ends_at FROM bookings
       WHERE resource_id = $1 ORDER BY starts_at`,
      [room],
    )
  ).rows;

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: 'wi-alice@example.com',
    password: PASSWORD,
    name: 'Alice',
  });
  bob = await createUser(app, client, {
    email: 'wi-bob@example.com',
    password: PASSWORD,
    name: 'Bob',
  });
  carol = await createUser(app, client, {
    email: 'wi-carol@example.com',
    password: PASSWORD,
    name: 'Carol',
  });
  dave = await createUser(app, client, {
    email: 'wi-dave@example.com',
    password: PASSWORD,
    name: 'Dave',
  });
  orgA = await createOrg(app, alice.cookie, 'Walk-in Org A');
  orgB = await createOrg(app, dave.cookie, 'Walk-in Org B');
  await client.query(
    "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'staff')",
    [orgA, bob.id],
  );
  room = await newRoom(alice.cookie, orgA, 'Dr Rao');
  roomB = await newRoom(dave.cookie, orgB, 'Dr Other');
  serviceA = await post(alice.cookie, `/api/orgs/${orgA}/services`, {
    name: 'Consultation',
    durationMinutes: 30,
  });
  serviceB = await post(dave.cookie, `/api/orgs/${orgB}/services`, {
    name: 'Other',
    durationMinutes: 30,
  });
});

afterEach(async () => {
  await client.query('DELETE FROM bookings');
  await client.query('DELETE FROM closed_days');
  await setHours(alice.cookie, orgA, room, 0, 1440);
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

describe.skipIf(!TODAY_HAS_TIME)('POST /bookings/walk-in: the booking', () => {
  it('books the earliest free start from now, as confirmed and arrived', async () => {
    const before = Date.now();
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      resourceId: room,
      serviceId: serviceA,
      status: 'confirmed',
      visit: 'arrived',
      source: 'staff',
      customerName: 'Asha Rao',
    });
    const start = Date.parse(res.body.startsAt);
    // Not in the past, and the first quarter-hour from now: the server's
    // clock is the transaction start, a moment after `before`.
    expect(start).toBeGreaterThanOrEqual(before);
    expect(start - before).toBeLessThan(15 * MINUTE + 10_000);
    expect(start % (15 * MINUTE)).toBe(0);
    expect(Date.parse(res.body.endsAt) - start).toBe(30 * MINUTE);
    const [row] = await rows();
    expect(row).toMatchObject({
      status: 'confirmed',
      visit: 'arrived',
      source: 'staff',
    });
  });

  it('gives a second walk-in the next free start, not the same one', async () => {
    const first = await walkIn(alice.cookie, orgA, good());
    const second = await walkIn(alice.cookie, orgA, {
      ...good(),
      customerName: 'Ravi Nair',
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    // 30-minute bookings: the second starts when the first ends.
    expect(second.body.startsAt).toBe(first.body.endsAt);
  });

  it('lets staff do it too', async () => {
    const res = await walkIn(bob.cookie, orgA, good());
    expect(res.status).toBe(201);
  });

  it('skips a start that is already booked', async () => {
    const before = await walkIn(alice.cookie, orgA, good());
    await client.query('DELETE FROM bookings');
    await client.query(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
         customer_name, customer_phone)
       VALUES ($1, $2, $3, $4, $5, 'Taken', '98765 43210')`,
      [orgA, room, serviceA, before.body.startsAt, before.body.endsAt],
    );
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(201);
    expect(Date.parse(res.body.startsAt)).toBeGreaterThanOrEqual(
      Date.parse(before.body.endsAt),
    );
  });

  it('ignores a cancelled booking in the way', async () => {
    const first = await walkIn(alice.cookie, orgA, good());
    // The database refuses a cancelled booking that is marked arrived, so
    // the visit goes back to expected with it.
    await client.query(
      "UPDATE bookings SET status = 'cancelled', visit = 'expected'",
    );
    const again = await walkIn(alice.cookie, orgA, good());
    expect(again.status).toBe(201);
    expect(again.body.startsAt).toBe(first.body.startsAt);
  });

  it('sees a long booking that started hours ago and still runs', async () => {
    const start = new Date(Date.now() - 13 * 60 * MINUTE);
    const end = new Date(Date.now() + 40 * MINUTE);
    await client.query(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
         customer_name, customer_phone)
       VALUES ($1, $2, $3, $4, $5, 'Long', '98765 43210')`,
      [orgA, room, serviceA, start, end],
    );
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(201);
    expect(Date.parse(res.body.startsAt)).toBeGreaterThanOrEqual(end.getTime());
  });
});

describe('POST /bookings/walk-in: no free time', () => {
  it('books nothing when every start in the next 2 hours is taken', async () => {
    await fillNext3Hours();
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: NO_FREE_TIME });
    expect(await rows()).toHaveLength(1);
  });

  it('is refused on a closed day', async () => {
    await client.query(
      'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3)',
      [orgA, room, localToday(new Date())],
    );
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: NO_FREE_TIME });
    expect(await rows()).toHaveLength(0);
  });

  it.skipIf(QUARTER < 15)('is refused after closing time', async () => {
    // The room closed a quarter-hour before now.
    await setHours(alice.cookie, orgA, room, 0, QUARTER - 15);
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: NO_FREE_TIME });
    expect(await rows()).toHaveLength(0);
  });

  // Opens 2.5 hours after the current quarter-hour, so it is still over 2
  // hours away if the clock passes a quarter-hour mid-run.
  const opensAt = QUARTER + 150;
  it.skipIf(opensAt > 1410)(
    'is refused when opening is more than 2 hours away',
    async () => {
      await setHours(alice.cookie, orgA, room, opensAt, 1440);
      const res = await walkIn(alice.cookie, orgA, good());
      expect(res.status).toBe(409);
      expect(await rows()).toHaveLength(0);
    },
  );

  it('is refused when the room has no hours at all', async () => {
    await request(app)
      .put(`/api/orgs/${orgA}/resources/${room}/working-hours`)
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie)
      .send({ windows: [] })
      .expect(200);
    const res = await walkIn(alice.cookie, orgA, good());
    expect(res.status).toBe(409);
  });
});

describe('POST /bookings/walk-in: who may use it', () => {
  it('gives a non-member the same 404 as an unknown organization', async () => {
    const real = observed(await walkIn(carol.cookie, orgA, good()));
    const unknown = observed(await walkIn(carol.cookie, UNKNOWN, good()));
    expect(real.status).toBe(404);
    expect(real).toEqual(unknown);
    expect(await rows()).toHaveLength(0);
  });

  it('refuses a request with no session', async () => {
    const res = await request(app)
      .post(walkInPath(orgA))
      .set('Origin', TRUSTED_ORIGIN)
      .send(good());
    expect(res.status).toBe(401);
  });

  it('refuses an untrusted origin', async () => {
    const res = await walkIn(alice.cookie, orgA, good(), EVIL_ORIGIN);
    expect(res.status).toBe(403);
    expect(await rows()).toHaveLength(0);
  });

  it("answers 404 for another clinic's doctor or service", async () => {
    const otherDoctor = await walkIn(alice.cookie, orgA, {
      ...good(),
      resourceId: roomB,
    });
    const otherService = await walkIn(alice.cookie, orgA, {
      ...good(),
      serviceId: serviceB,
    });
    expect(otherDoctor.status).toBe(404);
    expect(otherService.status).toBe(404);
    expect(await rows()).toHaveLength(0);
  });
});

describe('POST /bookings/walk-in: the body', () => {
  it('answers 400 with field messages for missing and bad fields', async () => {
    const res = await walkIn(alice.cookie, orgA, {
      resourceId: room,
      serviceId: serviceA,
      customerName: '   ',
      customerPhone: '12345',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
    const paths = res.body.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(['customerName', 'customerPhone']),
    );
    for (const detail of res.body.details) {
      expect(detail.message).toEqual(expect.any(String));
    }
  });

  it('answers 400 when the ids are missing or malformed', async () => {
    const res = await walkIn(alice.cookie, orgA, {
      customerName: 'Asha Rao',
      customerPhone: '98765 43210',
      resourceId: 'abc',
    });
    expect(res.status).toBe(400);
    const paths = res.body.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['resourceId', 'serviceId']));
  });

  it('answers 400 for a start time or any other extra key', async () => {
    const withStart = await walkIn(alice.cookie, orgA, {
      ...good(),
      startsAt: '2099-01-05T09:00:00Z',
    });
    const withEmail = await walkIn(alice.cookie, orgA, {
      ...good(),
      customerEmail: 'asha@example.com',
    });
    expect(withStart.status).toBe(400);
    expect(withEmail.status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it('answers 400 for no body at all', async () => {
    const res = await request(app)
      .post(walkInPath(orgA))
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie);
    expect(res.status).toBe(400);
  });
});
