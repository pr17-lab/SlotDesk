// Closed-days routes through the real app on the test database. Covers the
// session and origin checks, close and reopen by owner and staff (weekly
// hours stay owner-only), validation and the date limits at their edges,
// isolation between organizations, the booking counts in the room's own
// calendar, and what a closed day does to availability, staff and public
// booking, a repeated booking, and cancelling.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { addDays, localToday } from '../../src/availability.js';
import { logger } from '../../src/logger.js';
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
const PASSWORD = 'closed-days-pw-15ch';
const UNKNOWN = '999999';
const KOLKATA = 'Asia/Kolkata';

const { app, pool } = await loadAppOnTestDatabase();
const { createClient } = requireTestDatabase();
const {
  listClosedDays,
  listClosedDaysFrom,
  readClosedDaysForBooking,
  closeDays,
  reopenDay,
} = await import('../../src/data/closed-days.js');

let client: pg.Client;
let alice: TestUser; // owner of org A
let bob: TestUser; // staff of org A
let carol: TestUser; // in no organization
let dave: TestUser; // owner of org B
let orgA: string;
let orgB: string;
let roomA: string; // UTC, open all day every day
let roomK: string; // Asia/Kolkata, open all day every day
let roomB: string; // org B's room
let serviceA: string; // 30 minutes

// Today in the UTC room. The UTC date can change during a run; the tests
// only use days well after it.
const today = () => localToday('UTC', new Date());
const inDays = (days: number) => addDays(today(), days);
const at10 = (date: string) => `${date}T10:00:00Z`;

const asOwner = (
  cookie: string,
  method: 'post' | 'put' | 'patch',
  path: string,
  body: object,
) =>
  request(app)
    [method](path)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send(body);

async function createRoom(
  cookie: string,
  orgId: string,
  name: string,
  timeZone: string,
): Promise<string> {
  const res = await asOwner(cookie, 'post', `/api/orgs/${orgId}/resources`, {
    name,
    timeZone,
  });
  expect(res.status).toBe(201);
  const id = res.body.id as string;
  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 0,
    endMinute: 1440,
  }));
  const hours = await asOwner(
    cookie,
    'put',
    `/api/orgs/${orgId}/resources/${id}/working-hours`,
    { windows },
  );
  expect(hours.status).toBe(200);
  return id;
}

const path = (orgId: string, resourceId: string) =>
  `/api/orgs/${orgId}/resources/${resourceId}/closed-days`;

const list = (cookie: string, orgId: string, resourceId: string) =>
  request(app).get(path(orgId, resourceId)).set('Cookie', cookie);

const close = (cookie: string, orgId: string, resourceId: string) =>
  request(app)
    .post(path(orgId, resourceId))
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie);

const reopen = (
  cookie: string,
  orgId: string,
  resourceId: string,
  date: string,
) =>
  request(app)
    .delete(`${path(orgId, resourceId)}/${date}`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie);

type Row = {
  id: string;
  org_id: string;
  resource_id: string;
  closed_on: string;
};

// Every closed_days row, in id order: a snapshot to prove a rejected request
// changed nothing.
async function allRows(): Promise<Row[]> {
  const result = await client.query<Row>(
    'SELECT id, org_id, resource_id, closed_on::text AS closed_on FROM closed_days ORDER BY id',
  );
  return result.rows;
}

const closedOn = async (resourceId: string): Promise<string[]> =>
  (
    await client.query<{ d: string }>(
      'SELECT closed_on::text AS d FROM closed_days WHERE resource_id = $1 ORDER BY closed_on',
      [resourceId],
    )
  ).rows.map((row) => row.d);

const staffBook = (
  body: object,
  key?: string,
  cookie = bob.cookie,
  orgId = orgA,
) => {
  const req = request(app)
    .post(`/api/orgs/${orgId}/bookings`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie);
  if (key !== undefined) req.set('Idempotency-Key', `"${key}"`);
  return req.send(body);
};

const bookingBody = (startsAt: string, resourceId = roomA) => ({
  resourceId,
  serviceId: serviceA,
  startsAt,
  customerName: 'Closed Day Customer',
  customerPhone: '98765 43210',
  customerEmail: 'closed@example.com',
});

const staffFreeTimes = (resourceId: string, from: string, to: string) =>
  request(app)
    .get(`/api/orgs/${orgA}/resources/${resourceId}/availability`)
    .query({ serviceId: serviceA, from, to })
    .set('Cookie', alice.cookie);

const publicFreeTimes = (resourceId: string, from: string, to: string) =>
  request(app)
    .get(`/api/public/closed-clinic/resources/${resourceId}/availability`)
    .query({ serviceId: serviceA, from, to });

const publicBook = (startsAt: string) =>
  request(app)
    .post('/api/public/closed-clinic/bookings')
    .set('Origin', TRUSTED_ORIGIN)
    .send({
      ...bookingBody(startsAt),
      turnstileToken: TEST_TOKEN,
      manageToken: newManageToken(),
    });

const NOT_OFFERED = {
  error: 'Bad Request',
  details: [{ path: 'startsAt', message: 'This start time is not offered' }],
};

beforeAll(async () => {
  siteverifyPasses();
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: 'cd-alice@example.com',
    password: PASSWORD,
    name: 'Alice',
  });
  bob = await createUser(app, client, {
    email: 'cd-bob@example.com',
    password: PASSWORD,
    name: 'Bob',
  });
  carol = await createUser(app, client, {
    email: 'cd-carol@example.com',
    password: PASSWORD,
    name: 'Carol',
  });
  dave = await createUser(app, client, {
    email: 'cd-dave@example.com',
    password: PASSWORD,
    name: 'Dave',
  });
  orgA = await createOrg(app, alice.cookie, 'Closed Days Org A');
  orgB = await createOrg(app, dave.cookie, 'Closed Days Org B');
  await client.query(
    "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'staff')",
    [orgA, bob.id],
  );
  roomA = await createRoom(alice.cookie, orgA, 'Chair A', 'UTC');
  roomK = await createRoom(alice.cookie, orgA, 'Chair K', KOLKATA);
  roomB = await createRoom(dave.cookie, orgB, 'Chair B', 'UTC');
  const service = await asOwner(
    alice.cookie,
    'post',
    `/api/orgs/${orgA}/services`,
    { name: 'Half hour', durationMinutes: 30 },
  );
  expect(service.status).toBe(201);
  serviceA = service.body.id as string;
  const link = await asOwner(alice.cookie, 'patch', `/api/orgs/${orgA}`, {
    bookingSlug: 'closed-clinic',
    contactPhone: '+91 98765 43210',
    contactEmail: 'hello@clinic.example',
  });
  expect(link.status).toBe(200);
});

afterEach(async () => {
  await client.query('DELETE FROM closed_days');
  await client.query('DELETE FROM bookings');
  vi.restoreAllMocks();
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

describe('401 and 403: the session and origin checks', () => {
  it('returns 401 without a cookie on GET, POST and DELETE', async () => {
    const responses = [
      await request(app).get(path(orgA, roomA)),
      await request(app)
        .post(path(orgA, roomA))
        .set('Origin', TRUSTED_ORIGIN)
        .send({ from: inDays(3), to: inDays(3) }),
      await request(app)
        .delete(`${path(orgA, roomA)}/${inDays(3)}`)
        .set('Origin', TRUSTED_ORIGIN),
    ];
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Unauthorized' });
    }
  });

  it.each([
    ['missing', undefined],
    [EVIL_ORIGIN, EVIL_ORIGIN],
  ])(
    'rejects POST and DELETE with Origin %s, changing nothing',
    async (_label, origin) => {
      await close(alice.cookie, orgA, roomA).send({
        from: inDays(5),
        to: inDays(5),
      });
      const before = await allRows();
      let post = request(app)
        .post(path(orgA, roomA))
        .set('Cookie', alice.cookie);
      let del = request(app)
        .delete(`${path(orgA, roomA)}/${inDays(5)}`)
        .set('Cookie', alice.cookie);
      if (origin !== undefined) {
        post = post.set('Origin', origin);
        del = del.set('Origin', origin);
      }
      expect((await post.send({ from: inDays(6), to: inDays(6) })).status).toBe(
        403,
      );
      expect((await del).status).toBe(403);
      expect(await allRows()).toEqual(before);
    },
  );
});

describe('closing and reopening', () => {
  it.each([
    ['the owner', () => alice],
    ['staff', () => bob],
  ])('lets %s close, list and reopen days', async (_name, who) => {
    const user = who();
    const closed = await close(user.cookie, orgA, roomA).send({
      from: inDays(3),
      to: inDays(5),
    });
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({
      days: [
        { date: inDays(3), confirmedBookings: 0 },
        { date: inDays(4), confirmedBookings: 0 },
        { date: inDays(5), confirmedBookings: 0 },
      ],
    });
    expect(await closedOn(roomA)).toEqual([inDays(3), inDays(4), inDays(5)]);

    const listed = await list(user.cookie, orgA, roomA);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({
      closedDays: [inDays(3), inDays(4), inDays(5)],
    });

    const reopened = await reopen(user.cookie, orgA, roomA, inDays(4));
    expect(reopened.status).toBe(204);
    expect(await closedOn(roomA)).toEqual([inDays(3), inDays(5)]);
  });

  it('keeps weekly hours owner-only: staff still get 403 on PUT working-hours', async () => {
    const res = await asOwner(
      bob.cookie,
      'put',
      `/api/orgs/${orgA}/resources/${roomA}/working-hours`,
      { windows: [] },
    );
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
  });

  it('answers a repeated close with 200 and stores each date once', async () => {
    const body = { from: inDays(3), to: inDays(4) };
    const first = await close(alice.cookie, orgA, roomA).send(body);
    const again = await close(bob.cookie, orgA, roomA).send(body);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await closedOn(roomA)).toEqual([inDays(3), inDays(4)]);
  });

  it('answers 204 when reopening a date that is not closed', async () => {
    const res = await reopen(alice.cookie, orgA, roomA, inDays(9));
    expect(res.status).toBe(204);
  });

  it('lists only days from today on, and none of another room', async () => {
    await client.query(
      'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3), ($1, $2, $4), ($1, $5, $6)',
      [orgA, roomA, inDays(-3), inDays(2), roomK, inDays(2)],
    );
    const res = await list(alice.cookie, orgA, roomA);
    expect(res.body).toEqual({ closedDays: [inDays(2)] });
  });

  it('can reopen a past date', async () => {
    await client.query(
      'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3)',
      [orgA, roomA, inDays(-3)],
    );
    expect((await reopen(alice.cookie, orgA, roomA, inDays(-3))).status).toBe(
      204,
    );
    expect(await closedOn(roomA)).toEqual([]);
  });
});

describe('POST validation (400)', () => {
  // [label, body, path]. A 400 changes nothing.
  const cases: Array<[string, () => unknown, string]> = [
    ['no body', () => undefined, ''],
    ['{}', () => ({}), 'from'],
    ['an unknown key', () => ({ from: inDays(3), to: inDays(3), x: 1 }), ''],
    ['a bad date', () => ({ from: '2026-02-30', to: inDays(3) }), 'from'],
    [
      'a year before 2000',
      () => ({ from: '1999-12-31', to: inDays(3) }),
      'from',
    ],
    ['from after to', () => ({ from: inDays(5), to: inDays(4) }), 'to'],
    ['32 days', () => ({ from: inDays(1), to: inDays(32) }), 'to'],
    ['from before today', () => ({ from: inDays(-1), to: inDays(2) }), 'from'],
    [
      'to beyond 365 days',
      () => ({ from: inDays(360), to: inDays(366) }),
      'to',
    ],
  ];

  it.each(cases)('refuses %s', async (_label, body, expectedPath) => {
    const before = await allRows();
    const res = await close(alice.cookie, orgA, roomA).send(body() as object);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
    expect(res.body.details[0].path).toBe(expectedPath);
    expect(await allRows()).toEqual(before);
  });

  it('accepts the edges: 31 days, from today, and to exactly 365 days ahead', async () => {
    const thirtyOne = await close(alice.cookie, orgA, roomA).send({
      from: today(),
      to: inDays(30),
    });
    expect(thirtyOne.status).toBe(200);
    expect(thirtyOne.body.days).toHaveLength(31);

    const farthest = await close(alice.cookie, orgA, roomA).send({
      from: inDays(365),
      to: inDays(365),
    });
    expect(farthest.status).toBe(200);
  });

  it('refuses a bad date in the DELETE path', async () => {
    const res = await reopen(alice.cookie, orgA, roomA, '2026-02-30');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
  });

  it("measures today on the room's own calendar", async () => {
    // Whatever the UTC date is, the Kolkata room's today is its own.
    const kolkataToday = localToday(KOLKATA, new Date());
    const ok = await close(alice.cookie, orgA, roomK).send({
      from: kolkataToday,
      to: kolkataToday,
    });
    expect(ok.status).toBe(200);
    const yesterday = await close(alice.cookie, orgA, roomK).send({
      from: addDays(kolkataToday, -1),
      to: kolkataToday,
    });
    expect(yesterday.status).toBe(400);
  });
});

describe('404: unknown and malformed IDs', () => {
  it.each([
    ['an unknown resource', UNKNOWN],
    ['a malformed resource id', 'abc'],
  ])('answers 404 for %s on GET, POST and DELETE', async (_label, id) => {
    const body = { from: inDays(3), to: inDays(3) };
    const responses = [
      await list(alice.cookie, orgA, id),
      await close(alice.cookie, orgA, id).send(body),
      await reopen(alice.cookie, orgA, id, inDays(3)),
    ];
    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Not found' });
    }
  });

  it('checks the body before the room lookup (id, body, lookup order)', async () => {
    const res = await close(alice.cookie, orgA, UNKNOWN).send({});
    expect(res.status).toBe(400);
    const valid = await close(alice.cookie, orgA, UNKNOWN).send({
      from: inDays(3),
      to: inDays(3),
    });
    expect(valid.status).toBe(404);
  });
});

describe('isolation (D-030)', () => {
  const body = () => ({ from: inDays(3), to: inDays(3) });

  it.each([
    ['dave (a member of B only)', () => dave],
    ['carol (a member of nothing)', () => carol],
  ])(
    '%s on A gets the unknown-organization 404 on GET, POST and DELETE',
    async (_n, who) => {
      const user = who();
      await close(alice.cookie, orgA, roomA).send(body());
      const before = await allRows();
      const attempts = (orgId: string) => [
        list(user.cookie, orgId, roomA),
        close(user.cookie, orgId, roomA).send(body()),
        reopen(user.cookie, orgId, roomA, inDays(3)),
      ];
      const unknown = (await Promise.all(attempts(UNKNOWN))).map(observed);
      const onA = (await Promise.all(attempts(orgA))).map(observed);
      expect(unknown[0]!.status).toBe(404);
      expect(onA).toEqual(unknown);
      expect(await allRows()).toEqual(before);
    },
  );

  // The D-033 C lesson: a valid member of B uses B's URL with A's room ID.
  // The composite foreign key alone would make a stray insert fail with
  // 23503 and hide a missing org_id filter, which is why this also checks
  // that no database error was logged as mapped to a response.
  it("dave on B's URL with A's room id gets the same 404 as a nonexistent id, and logs no warn", async () => {
    await close(alice.cookie, orgA, roomA).send(body());
    const before = await allRows();
    const warn = vi.spyOn(logger, 'warn');

    const missing = (
      await Promise.all([
        list(dave.cookie, orgB, UNKNOWN),
        close(dave.cookie, orgB, UNKNOWN).send(body()),
        reopen(dave.cookie, orgB, UNKNOWN, inDays(3)),
      ])
    ).map(observed);
    const other = (
      await Promise.all([
        list(dave.cookie, orgB, roomA),
        close(dave.cookie, orgB, roomA).send(body()),
        reopen(dave.cookie, orgB, roomA, inDays(3)),
      ])
    ).map(observed);

    expect(missing[0]!.status).toBe(404);
    expect(other).toEqual(missing);
    expect(warn).not.toHaveBeenCalled();
    // A's closed day is still there, and B's room got nothing.
    expect(await allRows()).toEqual(before);
    expect(await closedOn(roomB)).toEqual([]);
  });

  it("does not show A's closed days on B's own room", async () => {
    await close(alice.cookie, orgA, roomA).send(body());
    const res = await list(dave.cookie, orgB, roomB);
    expect(res.body).toEqual({ closedDays: [] });
  });
});

// The routes look the room up first, so a wrong-organization ID never gets
// as far as the data functions. These call them directly, so each one's own
// org_id filter is tested: the composite foreign key alone would turn a
// missing filter into a 23503 error instead of letting it go unnoticed, and
// a missing filter on a read or a delete would show another organization's
// data. Each test fails if its function loses the filter.
describe('the data functions filter on org_id (D-033 C)', () => {
  const day = () => inDays(3);

  beforeEach(async () => {
    await client.query(
      'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3)',
      [orgA, roomA, day()],
    );
  });

  it("listClosedDays returns nothing for A's room under org B", async () => {
    expect(await listClosedDays(orgA, roomA, day(), day())).toEqual([day()]);
    expect(await listClosedDays(orgB, roomA, day(), day())).toEqual([]);
  });

  it("listClosedDaysFrom returns nothing for A's room under org B", async () => {
    expect(await listClosedDaysFrom(orgA, roomA, today())).toEqual([day()]);
    expect(await listClosedDaysFrom(orgB, roomA, today())).toEqual([]);
  });

  it("the booking read returns nothing for A's room under org B", async () => {
    const read = (orgId: string) =>
      pool.connect().then(async (c) => {
        try {
          return await readClosedDaysForBooking(c, orgId, roomA, new Date());
        } finally {
          c.release();
        }
      });
    expect(await read(orgA)).toEqual([day()]);
    expect(await read(orgB)).toEqual([]);
  });

  it("closeDays answers null for A's room under org B and writes nothing", async () => {
    const before = await allRows();
    expect(
      await closeDays(orgB, roomA, 'UTC', inDays(5), inDays(5)),
    ).toBeNull();
    expect(await allRows()).toEqual(before);
  });

  it("reopenDay leaves A's day closed when asked under org B", async () => {
    const before = await allRows();
    await reopenDay(orgB, roomA, day());
    expect(await allRows()).toEqual(before);
  });
});

describe('confirmedBookings counts', () => {
  it('counts confirmed bookings only, per date', async () => {
    const day = inDays(4);
    const first = await staffBook(bookingBody(at10(day)));
    expect(first.status).toBe(201);
    const second = await staffBook(bookingBody(`${day}T11:00:00Z`));
    expect(second.status).toBe(201);
    // A cancelled one is not counted.
    const third = await staffBook(bookingBody(`${day}T12:00:00Z`));
    await request(app)
      .post(`/api/orgs/${orgA}/bookings/${third.body.id}/cancel`)
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie);

    const res = await close(bob.cookie, orgA, roomA).send({
      from: inDays(3),
      to: inDays(5),
    });
    expect(res.body).toEqual({
      days: [
        { date: inDays(3), confirmedBookings: 0 },
        { date: day, confirmedBookings: 2 },
        { date: inDays(5), confirmedBookings: 0 },
      ],
    });
  });

  it("counts by the room's own date, not the UTC date", async () => {
    // Kolkata is +05:30. 23:30 on day D is 18:00Z on D; 00:30 on D is
    // 19:00Z on D-1. Both belong to D in Kolkata.
    const day = addDays(localToday(KOLKATA, new Date()), 4);
    const late = await staffBook(bookingBody(`${day}T23:30:00+05:30`, roomK));
    const early = await staffBook(bookingBody(`${day}T00:30:00+05:30`, roomK));
    expect(late.status).toBe(201);
    expect(early.status).toBe(201);

    const res = await close(alice.cookie, orgA, roomK).send({
      from: addDays(day, -1),
      to: addDays(day, 1),
    });
    expect(res.body).toEqual({
      days: [
        { date: addDays(day, -1), confirmedBookings: 0 },
        { date: day, confirmedBookings: 2 },
        { date: addDays(day, 1), confirmedBookings: 0 },
      ],
    });
  });

  it('keeps the bookings it reports: closing cancels nothing', async () => {
    const day = inDays(4);
    const booked = await staffBook(bookingBody(at10(day)));
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const row = await client.query<{ status: string }>(
      'SELECT status FROM bookings WHERE id = $1',
      [booked.body.id],
    );
    expect(row.rows[0]!.status).toBe('confirmed');
  });
});

describe('a closed day in availability and booking', () => {
  it('shows no times on the closed date in the staff list, and names it', async () => {
    const day = inDays(4);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const res = await staffFreeTimes(roomA, inDays(3), inDays(5));
    expect(res.status).toBe(200);
    expect(res.body.closedDays).toEqual([day]);
    const dates = res.body.slots.map((s: { startsAt: string }) =>
      s.startsAt.slice(0, 10),
    );
    expect(dates).not.toContain(day);
    expect(dates).toContain(inDays(3));
    expect(dates).toContain(inDays(5));
  });

  it('shows the same on the public list, with the dates and nothing more', async () => {
    const day = inDays(4);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const res = await publicFreeTimes(roomA, inDays(3), inDays(5));
    expect(res.status).toBe(200);
    expect(res.body.closedDays).toEqual([day]);
    expect(Object.keys(res.body).sort()).toEqual([
      'closedDays',
      'openWeekdays',
      'slots',
      'timeZone',
    ]);
    const dates = res.body.slots.map((s: { startsAt: string }) =>
      s.startsAt.slice(0, 10),
    );
    expect(dates).not.toContain(day);
  });

  it('lists no closed days outside the asked range, and none of another room', async () => {
    await close(alice.cookie, orgA, roomA).send({
      from: inDays(10),
      to: inDays(10),
    });
    await close(alice.cookie, orgA, roomK).send({
      from: inDays(4),
      to: inDays(4),
    });
    const res = await staffFreeTimes(roomA, inDays(3), inDays(5));
    expect(res.body.closedDays).toEqual([]);
  });

  it('refuses a staff booking on the closed date, and accepts the next day', async () => {
    const day = inDays(4);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const refused = await staffBook(bookingBody(at10(day)));
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual(NOT_OFFERED);
    const next = await staffBook(bookingBody(at10(addDays(day, 1))));
    expect(next.status).toBe(201);
    const stored = await client.query<{ count: string }>(
      'SELECT count(*) FROM bookings',
    );
    expect(Number(stored.rows[0]!.count)).toBe(1);
  });

  it('refuses a public booking on the closed date', async () => {
    const day = inDays(4);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const refused = await publicBook(at10(day));
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual(NOT_OFFERED);
    expect((await publicBook(at10(addDays(day, 1)))).status).toBe(201);
  });

  it('refuses a booking on the closed local date, not the UTC date', async () => {
    // Kolkata day D is closed. 00:30 on D is 19:00Z on D-1, so a check on
    // the UTC date would let it through.
    const day = addDays(localToday(KOLKATA, new Date()), 4);
    await close(alice.cookie, orgA, roomK).send({ from: day, to: day });
    const early = await staffBook(bookingBody(`${day}T00:30:00+05:30`, roomK));
    expect(early.status).toBe(400);
    expect(early.body).toEqual(NOT_OFFERED);
    // The evening before, still D-1 in Kolkata, is open.
    const evening = await staffBook(
      bookingBody(`${addDays(day, -1)}T23:30:00+05:30`, roomK),
    );
    expect(evening.status).toBe(201);
  });

  it('offers the day again once it is reopened', async () => {
    const day = inDays(4);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    expect((await staffBook(bookingBody(at10(day)))).status).toBe(400);
    await reopen(bob.cookie, orgA, roomA, day);
    expect((await staffBook(bookingBody(at10(day)))).status).toBe(201);
  });

  it('answers a repeat of a booking made before its day was closed with that booking', async () => {
    const day = inDays(4);
    const key = randomUUID();
    const first = await staffBook(bookingBody(at10(day)), key);
    expect(first.status).toBe(201);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const repeat = await staffBook(bookingBody(at10(day)), key);
    expect(repeat.status).toBe(201);
    expect(repeat.body.id).toBe(first.body.id);
    // A new request without the key is still refused.
    expect((await staffBook(bookingBody(at10(day)))).status).toBe(400);
  });

  it('still lets staff cancel a booking on a closed day', async () => {
    const day = inDays(4);
    const booked = await staffBook(bookingBody(at10(day)));
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const res = await request(app)
      .post(`/api/orgs/${orgA}/bookings/${booked.body.id}/cancel`)
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', bob.cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
  });

  it('still lets a customer cancel with their link on a closed day', async () => {
    const day = inDays(4);
    const token = newManageToken();
    const booked = await request(app)
      .post('/api/public/closed-clinic/bookings')
      .set('Origin', TRUSTED_ORIGIN)
      .send({
        ...bookingBody(at10(day)),
        turnstileToken: TEST_TOKEN,
        manageToken: token,
      });
    expect(booked.status).toBe(201);
    await close(alice.cookie, orgA, roomA).send({ from: day, to: day });
    const res = await request(app)
      .post('/api/manage/cancel')
      .set('Origin', TRUSTED_ORIGIN)
      .send({ token });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
  });
});
