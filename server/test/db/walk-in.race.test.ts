// Walk-ins racing each other (D-016, D-033). 10 requests at once for one
// doctor, over 20 rounds, through the real app on a real port. The doctor's
// row lock makes them queue, and each one reads the bookings after it. So
// every answer is 201 or the "no free time" 409, never a 5xx, and no two
// walk-ins overlap.
//
// It does not count the 201s: the real clock can pass a quarter-hour in the
// middle of a round, which changes how many starts are free.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
} from './helpers/auth-app.js';
import {
  connectAndVerify,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const REQUESTS = 10;
const ROUNDS = 20;
const TRUSTED_ORIGIN = 'http://localhost:3000';
// 15+ characters, the minimum set in src/auth.ts. Never printed.
const PASSWORD = 'walk-in-race-pw-15c';
const MINUTE = 60 * 1000;
const DURATION = 30 * MINUTE;

const { app, pool } = await loadAppOnTestDatabase();
const { createClient } = requireTestDatabase();

let client: pg.Client;
let server: Server;
let baseUrl: string;
let cookie: string;
let orgId: string;
let resourceId: string;
let serviceId: string;

// A walk-in only looks at today in IST (UTC+05:30). After 22:30 IST there
// isn't enough of today left for any walk-in to get a time, so the race
// waits for another hour.
const ist = new Date(Date.now() + 330 * MINUTE);
const TODAY_HAS_TIME = ist.getUTCHours() * 60 + ist.getUTCMinutes() <= 1350;

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  const owner = await createUser(app, client, {
    email: 'walk-in-race@example.com',
    password: PASSWORD,
    name: 'Race Owner',
  });
  cookie = owner.cookie;
  orgId = await createOrg(app, cookie, 'Walk-in Race Org');

  const resource = await request(app)
    .post(`/api/orgs/${orgId}/resources`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ name: 'Race Doctor' });
  expect(resource.status).toBe(201);
  resourceId = resource.body.id as string;

  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 0,
    endMinute: 1440,
  }));
  const hours = await request(app)
    .put(`/api/orgs/${orgId}/resources/${resourceId}/working-hours`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ windows });
  expect(hours.status).toBe(200);

  const service = await request(app)
    .post(`/api/orgs/${orgId}/services`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send({ name: 'Half hour', durationMinutes: 30 });
  expect(service.status).toBe(201);
  serviceId = service.body.id as string;

  // Port 0 lets the system pick a free port.
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await client.query('DELETE FROM bookings');
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await truncateTables(client);
  await client.end();
  await pool.end();
});

type Answer = {
  status: number;
  body: { startsAt?: string; visit?: string; error?: string };
};

// Sends every request in one synchronous loop and waits for the answers. It
// also checks that they were really in flight together: the last fetch call
// must happen before the first answer arrives.
async function fireRound(): Promise<Answer[]> {
  let lastSent = 0;
  let firstAnswered = Infinity;
  const requests = Array.from({ length: REQUESTS }, (_, i) => {
    lastSent = performance.now();
    return fetch(`${baseUrl}/api/orgs/${orgId}/bookings/walk-in`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: TRUSTED_ORIGIN,
        cookie,
      },
      body: JSON.stringify({
        resourceId,
        serviceId,
        customerName: `Walk-in ${i}`,
        customerPhone: '98765 43210',
      }),
    }).then(async (res) => {
      firstAnswered = Math.min(firstAnswered, performance.now());
      return { status: res.status, body: await res.json() };
    });
  });
  const answers = await Promise.all(requests);
  expect(
    lastSent < firstAnswered,
    'An answer arrived before the last request was sent: the requests did not race',
  ).toBe(true);
  return answers;
}

// Pairs of confirmed bookings on this doctor whose ranges overlap. Must
// always be 0.
async function overlappingPairs(): Promise<number> {
  const result = await client.query<{ count: string }>(
    `SELECT count(*) AS count
       FROM bookings a
       JOIN bookings b ON a.resource_id = b.resource_id
         AND a.id < b.id
         AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)
      WHERE a.status = 'confirmed' AND b.status = 'confirmed'`,
  );
  return Number(result.rows[0]!.count);
}

it.skipIf(!TODAY_HAS_TIME)(
  '10 walk-ins at once for one doctor: no 5xx, no two overlap, over 20 rounds',
  async () => {
    let created = 0;
    let noFreeTime = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const answers = await fireRound();

      for (const answer of answers) {
        if (answer.status === 201) {
          created++;
          expect(answer.body.visit).toBe('arrived');
        } else {
          // Only the plain "no free time" answer: not a 5xx, not a bare
          // Conflict from the overlap constraint.
          expect(answer.status).toBe(409);
          expect(answer.body.error).toBe('No free time in the next 2 hours');
          noFreeTime++;
        }
      }

      const starts = answers
        .filter((answer) => answer.status === 201)
        .map((answer) => Date.parse(answer.body.startsAt!));
      for (let i = 0; i < starts.length; i++) {
        for (let j = i + 1; j < starts.length; j++) {
          const overlap =
            starts[i]! < starts[j]! + DURATION &&
            starts[j]! < starts[i]! + DURATION;
          expect(overlap, 'two walk-ins were given overlapping times').toBe(
            false,
          );
        }
      }
      expect(await overlappingPairs()).toBe(0);
      await client.query('DELETE FROM bookings');
    }
    // Ten requests, room for fewer: both answers must have happened.
    expect(created).toBeGreaterThan(0);
    expect(noFreeTime).toBeGreaterThan(0);
    console.log(
      `walk-in race: ${created} booked, ${noFreeTime} had no free time`,
    );
  },
);
