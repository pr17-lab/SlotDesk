// Visit status routes through the real app on the test database: who may
// mark a visit, the moves and their refusals, cancelling a marked booking,
// the cancel link, what the public side never sees, isolation between
// organizations, and a cancel racing an Arrived press.
import pg from 'pg';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { logger } from '../../src/logger.js';
import { hashToken } from '../../src/tokens.js';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
  observed,
  type TestUser,
} from './helpers/auth-app.js';
import { newManageToken } from './helpers/booking-data.js';
import {
  connectAndVerify,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';
import { siteverifyPasses, TEST_TOKEN } from './helpers/turnstile-fake.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';
const EVIL_ORIGIN = 'https://evil.example';
// 15+ characters, the minimum set in src/auth.ts. Never printed.
const PASSWORD = 'visit-status-pw-15ch';
const UNKNOWN = '999999';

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

// A booking a number of minutes from now. The database's clock decides every
// time rule, so the tests place bookings relative to it.
const MINUTE = 60_000;
const SOON = 60; // inside the 2 hours before the start: Arrived is allowed
const AWAY = 5 * 60; // outside it
const PAST = -60; // started an hour ago
const FAR = 3 * 24 * 60; // beyond the 24 hour cancel-link notice

async function insertBooking(
  minutesFromNow: number,
  extra: { orgId?: string; resourceId?: string; serviceId?: string } = {},
): Promise<string> {
  const start = new Date(Date.now() + minutesFromNow * MINUTE);
  const end = new Date(start.getTime() + 30 * MINUTE);
  const r = await client.query<{ id: string }>(
    `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
       customer_name, customer_phone)
     VALUES ($1, $2, $3, $4, $5, 'Visit Customer', '98765 43210')
     RETURNING id`,
    [
      extra.orgId ?? orgA,
      extra.resourceId ?? roomA,
      extra.serviceId ?? serviceA,
      start,
      end,
    ],
  );
  return r.rows[0]!.id;
}

type Row = { status: string; visit: string };
async function rowOf(id: string): Promise<Row> {
  const r = await client.query<Row>(
    'SELECT status, visit FROM bookings WHERE id = $1',
    [id],
  );
  return r.rows[0]!;
}

const visitPath = (orgId: string, id: string) =>
  `/api/orgs/${orgId}/bookings/${id}/visit`;

const mark = (cookie: string, orgId: string, id: string, visit: unknown) =>
  request(app)
    .put(visitPath(orgId, id))
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ visit });

const staffCancel = (cookie: string, orgId: string, id: string) =>
  request(app)
    .post(`/api/orgs/${orgId}/bookings/${id}/cancel`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie);

async function asOwnerPost(cookie: string, path: string, body: object) {
  return request(app)
    .post(path)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send(body);
}

async function createRoomAndService(
  cookie: string,
  orgId: string,
): Promise<{ room: string; service: string }> {
  const room = await asOwnerPost(cookie, `/api/orgs/${orgId}/resources`, {
    name: 'Chair',
    timeZone: 'UTC',
  });
  expect(room.status).toBe(201);
  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 0,
    endMinute: 1440,
  }));
  const hours = await request(app)
    .put(`/api/orgs/${orgId}/resources/${room.body.id}/working-hours`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ windows });
  expect(hours.status).toBe(200);
  const service = await asOwnerPost(cookie, `/api/orgs/${orgId}/services`, {
    name: 'Half hour',
    durationMinutes: 30,
  });
  expect(service.status).toBe(201);
  return { room: room.body.id as string, service: service.body.id as string };
}

beforeAll(async () => {
  siteverifyPasses();
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: 'vs-alice@example.com',
    password: PASSWORD,
    name: 'Alice',
  });
  bob = await createUser(app, client, {
    email: 'vs-bob@example.com',
    password: PASSWORD,
    name: 'Bob',
  });
  carol = await createUser(app, client, {
    email: 'vs-carol@example.com',
    password: PASSWORD,
    name: 'Carol',
  });
  dave = await createUser(app, client, {
    email: 'vs-dave@example.com',
    password: PASSWORD,
    name: 'Dave',
  });
  orgA = await createOrg(app, alice.cookie, 'Visit Org A');
  orgB = await createOrg(app, dave.cookie, 'Visit Org B');
  await client.query(
    "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'staff')",
    [orgA, bob.id],
  );
  ({ room: roomA, service: serviceA } = await createRoomAndService(
    alice.cookie,
    orgA,
  ));
  ({ room: roomB, service: serviceB } = await createRoomAndService(
    dave.cookie,
    orgB,
  ));
  const link = await request(app)
    .patch(`/api/orgs/${orgA}`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', alice.cookie)
    .send({
      bookingSlug: 'visit-clinic',
      contactPhone: '+91 98765 43210',
      contactEmail: 'hello@clinic.example',
    });
  expect(link.status).toBe(200);
});

afterEach(async () => {
  await client.query('DELETE FROM bookings');
  vi.restoreAllMocks();
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

describe('401 and 403: the session and origin checks', () => {
  it('returns 401 without a cookie, changing nothing', async () => {
    const id = await insertBooking(SOON);
    const res = await request(app)
      .put(visitPath(orgA, id))
      .set('Origin', TRUSTED_ORIGIN)
      .send({ visit: 'arrived' });
    expect(res.status).toBe(401);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });

  it.each([
    ['missing', undefined],
    [EVIL_ORIGIN, EVIL_ORIGIN],
  ])('rejects Origin %s, changing nothing', async (_label, origin) => {
    const id = await insertBooking(SOON);
    let req = request(app).put(visitPath(orgA, id)).set('Cookie', alice.cookie);
    if (origin !== undefined) req = req.set('Origin', origin);
    expect((await req.send({ visit: 'arrived' })).status).toBe(403);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });
});

describe('who may mark a visit', () => {
  it.each([
    ['the owner', () => alice],
    ['staff', () => bob],
  ])('lets %s mark, and answers with the booking', async (_name, who) => {
    const id = await insertBooking(SOON);
    const res = await mark(who().cookie, orgA, id, 'arrived');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id,
      status: 'confirmed',
      visit: 'arrived',
    });
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'arrived' });
  });

  it('gives a non-member the same 404 as an unknown organization', async () => {
    const id = await insertBooking(SOON);
    const unknown = observed(await mark(carol.cookie, UNKNOWN, id, 'arrived'));
    const real = observed(await mark(carol.cookie, orgA, id, 'arrived'));
    expect(unknown.status).toBe(404);
    expect(real).toEqual(unknown);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });
});

describe('the body and the id', () => {
  it.each([
    ['no body', undefined],
    ['an empty body', {}],
    ['an unknown state', { visit: 'late' }],
    ['a number', { visit: 3 }],
    ['an extra key', { visit: 'arrived', note: 'hi' }],
  ])('refuses %s with a 400, changing nothing', async (_name, body) => {
    const id = await insertBooking(SOON);
    const req = request(app)
      .put(visitPath(orgA, id))
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie);
    const res = await (body === undefined ? req : req.send(body));
    expect(res.status).toBe(400);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });

  it.each(['abc', '0', '-1', '99999999999999999999'])(
    'answers a bad id %s with the not-found 404',
    async (badId) => {
      const res = await mark(alice.cookie, orgA, badId, 'arrived');
      expect(res.status).toBe(404);
    },
  );

  it('answers an unknown id with 404', async () => {
    expect((await mark(alice.cookie, orgA, UNKNOWN, 'arrived')).status).toBe(
      404,
    );
  });
});

describe('the moves', () => {
  it('walks a visit: arrived, done, back to arrived, back to expected', async () => {
    const id = await insertBooking(SOON);
    for (const visit of ['arrived', 'done', 'arrived', 'expected']) {
      const res = await mark(bob.cookie, orgA, id, visit);
      expect(res.status).toBe(200);
      expect((await rowOf(id)).visit).toBe(visit);
    }
  });

  it('marks a no-show once the start has passed, and undoes it', async () => {
    const id = await insertBooking(PAST);
    expect((await mark(bob.cookie, orgA, id, 'no_show')).status).toBe(200);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'no_show' });
    expect((await mark(bob.cookie, orgA, id, 'expected')).status).toBe(200);
    expect((await rowOf(id)).visit).toBe('expected');
  });

  it('lets a patient who turned up late go from no-show back to arrived via expected', async () => {
    const id = await insertBooking(PAST);
    await mark(bob.cookie, orgA, id, 'no_show');
    const direct = await mark(bob.cookie, orgA, id, 'arrived');
    expect(direct.status).toBe(409);
    await mark(bob.cookie, orgA, id, 'expected');
    expect((await mark(bob.cookie, orgA, id, 'arrived')).status).toBe(200);
  });

  it('refuses arrived more than 2 hours before the start', async () => {
    const id = await insertBooking(AWAY);
    const res = await mark(bob.cookie, orgA, id, 'arrived');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Too early to mark arrived' });
    expect((await rowOf(id)).visit).toBe('expected');
  });

  it('refuses no-show before the start', async () => {
    const id = await insertBooking(SOON);
    const res = await mark(bob.cookie, orgA, id, 'no_show');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Too early to mark no-show' });
  });

  it('refuses done before arrived', async () => {
    const id = await insertBooking(PAST);
    const res = await mark(bob.cookie, orgA, id, 'done');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'Not possible from the current state. Undo the last change first',
    });
    expect((await rowOf(id)).visit).toBe('expected');
  });

  it('answers a repeat with 200 and the same booking', async () => {
    const id = await insertBooking(SOON);
    const first = await mark(bob.cookie, orgA, id, 'arrived');
    const again = await mark(bob.cookie, orgA, id, 'arrived');
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(again.body).not.toHaveProperty('dbNow');
  });

  it('refuses every move on a cancelled booking', async () => {
    const id = await insertBooking(SOON);
    expect((await staffCancel(bob.cookie, orgA, id)).status).toBe(200);
    for (const visit of ['arrived', 'expected', 'done', 'no_show']) {
      const res = await mark(bob.cookie, orgA, id, visit);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'This booking is cancelled' });
    }
    expect(await rowOf(id)).toEqual({ status: 'cancelled', visit: 'expected' });
  });
});

describe('cancelling a marked booking', () => {
  it('refuses a staff cancel while the visit is marked, then allows it after undo', async () => {
    const id = await insertBooking(SOON);
    await mark(bob.cookie, orgA, id, 'arrived');
    const refused = await staffCancel(bob.cookie, orgA, id);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'Undo the visit first' });
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'arrived' });

    await mark(bob.cookie, orgA, id, 'expected');
    const ok = await staffCancel(bob.cookie, orgA, id);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('cancelled');
  });

  it.each(['done', 'no_show'])(
    'refuses a staff cancel after %s too',
    async (visit) => {
      const id = await insertBooking(PAST);
      await client.query('UPDATE bookings SET visit = $2 WHERE id = $1', [
        id,
        visit,
      ]);
      const res = await staffCancel(alice.cookie, orgA, id);
      expect(res.status).toBe(409);
      expect((await rowOf(id)).status).toBe('confirmed');
    },
  );

  it('still cancels an expected booking, twice without harm', async () => {
    const id = await insertBooking(SOON);
    expect((await staffCancel(bob.cookie, orgA, id)).status).toBe(200);
    expect((await staffCancel(bob.cookie, orgA, id)).status).toBe(200);
  });

  it('answers a cancel of an unknown booking with 404', async () => {
    expect((await staffCancel(bob.cookie, orgA, UNKNOWN)).status).toBe(404);
  });
});

describe('the customer cancel link', () => {
  async function insertPublic(minutesFromNow: number, token: string) {
    const start = new Date(Date.now() + minutesFromNow * MINUTE);
    const end = new Date(start.getTime() + 30 * MINUTE);
    const r = await client.query<{ id: string }>(
      `INSERT INTO bookings (org_id, resource_id, service_id, starts_at, ends_at,
         customer_name, customer_phone, source, manage_token_hash)
       VALUES ($1, $2, $3, $4, $5, 'Link Customer', '98765 43210', 'public', $6)
       RETURNING id`,
      [orgA, roomA, serviceA, start, end, hashToken(token)],
    );
    return r.rows[0]!.id;
  }

  const cancelByLink = (token: string) =>
    request(app)
      .post('/api/manage/cancel')
      .set('Origin', TRUSTED_ORIGIN)
      .send({ token });

  it('still cancels an expected booking', async () => {
    const token = newManageToken();
    const id = await insertPublic(FAR, token);
    const res = await cancelByLink(token);
    expect(res.status).toBe(200);
    expect((await rowOf(id)).status).toBe('cancelled');
  });

  // Without "visit = 'expected'" in that UPDATE, the database's own CHECK
  // would answer with a 500 here instead of this 409.
  it('refuses a marked booking as too late, changing nothing', async () => {
    const token = newManageToken();
    const id = await insertPublic(FAR, token);
    await client.query("UPDATE bookings SET visit = 'arrived' WHERE id = $1", [
      id,
    ]);
    const res = await cancelByLink(token);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Too late to cancel online' });
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'arrived' });
  });

  it('never shows the visit on the link or in the public booking answer', async () => {
    const token = newManageToken();
    const day = new Date(Date.now() + 3 * 24 * 60 * MINUTE)
      .toISOString()
      .slice(0, 10);
    const booked = await request(app)
      .post('/api/public/visit-clinic/bookings')
      .set('Origin', TRUSTED_ORIGIN)
      .send({
        resourceId: roomA,
        serviceId: serviceA,
        startsAt: `${day}T10:00:00Z`,
        customerName: 'Public Visit',
        customerPhone: '98765 43210',
        turnstileToken: TEST_TOKEN,
        manageToken: token,
      });
    expect(booked.status).toBe(201);
    expect(booked.body).not.toHaveProperty('visit');

    const lookup = await request(app)
      .post('/api/manage/lookup')
      .set('Origin', TRUSTED_ORIGIN)
      .send({ token });
    expect(lookup.status).toBe(200);
    expect(lookup.body).not.toHaveProperty('visit');

    const cancelled = await cancelByLink(token);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).not.toHaveProperty('visit');
  });
});

describe('what staff see', () => {
  it('lists the visit on each booking and on one booking', async () => {
    const id = await insertBooking(SOON);
    await mark(bob.cookie, orgA, id, 'arrived');
    const day = new Date(Date.now() - 24 * 60 * MINUTE)
      .toISOString()
      .slice(0, 10);
    const to = new Date(Date.now() + 24 * 60 * MINUTE)
      .toISOString()
      .slice(0, 10);
    const list = await request(app)
      .get(`/api/orgs/${orgA}/bookings`)
      .query({ resourceId: roomA, from: day, to })
      .set('Cookie', bob.cookie);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id, visit: 'arrived' });
    const one = await request(app)
      .get(`/api/orgs/${orgA}/bookings/${id}`)
      .set('Cookie', bob.cookie);
    expect(one.body.visit).toBe('arrived');
  });
});

describe('isolation (D-030)', () => {
  it("dave on B's URL with A's booking id gets the same 404 as an unknown id, and logs no warn", async () => {
    const id = await insertBooking(SOON);
    const warn = vi.spyOn(logger, 'warn');
    const missing = [
      observed(await mark(dave.cookie, orgB, UNKNOWN, 'arrived')),
      observed(await staffCancel(dave.cookie, orgB, UNKNOWN)),
    ];
    const other = [
      observed(await mark(dave.cookie, orgB, id, 'arrived')),
      observed(await staffCancel(dave.cookie, orgB, id)),
    ];
    expect(missing[0]!.status).toBe(404);
    expect(other).toEqual(missing);
    expect(warn).not.toHaveBeenCalled();
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });

  it("dave on A's URL gets the unknown-organization 404", async () => {
    const id = await insertBooking(SOON);
    const unknown = observed(await mark(dave.cookie, UNKNOWN, id, 'arrived'));
    const onA = observed(await mark(dave.cookie, orgA, id, 'arrived'));
    expect(unknown.status).toBe(404);
    expect(onA).toEqual(unknown);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });

  it("never marks B's booking from A's side", async () => {
    const id = await insertBooking(SOON, {
      orgId: orgB,
      resourceId: roomB,
      serviceId: serviceB,
    });
    const res = await mark(alice.cookie, orgA, id, 'arrived');
    expect(res.status).toBe(404);
    expect(await rowOf(id)).toEqual({ status: 'confirmed', visit: 'expected' });
  });
});

describe('a cancel racing an Arrived press', () => {
  // Both lock the same row, so one runs after the other: exactly one of them
  // answers 200, and the row is never cancelled and marked at once (the CHECK
  // on bookings would refuse that even if a code path forgot).
  it('ends in one state or the other, never both, in 20 rounds', async () => {
    for (let round = 0; round < 20; round++) {
      const id = await insertBooking(SOON);
      const [arrived, cancelled] = await Promise.all([
        mark(bob.cookie, orgA, id, 'arrived'),
        staffCancel(alice.cookie, orgA, id),
      ]);
      const answers = [arrived.status, cancelled.status].sort();
      expect(answers).toEqual([200, 409]);
      const row = await rowOf(id);
      if (arrived.status === 200) {
        expect(row).toEqual({ status: 'confirmed', visit: 'arrived' });
      } else {
        expect(row).toEqual({ status: 'cancelled', visit: 'expected' });
      }
      await client.query('DELETE FROM bookings');
    }
  });
});
