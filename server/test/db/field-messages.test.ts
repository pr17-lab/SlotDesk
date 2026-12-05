// What a person reads when the server refuses something they typed: our own
// sentence for every typed field, never the validation library's. Runs
// through the real app on the test database.
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
  type TestUser,
} from './helpers/auth-app.js';
import { newManageToken } from './helpers/booking-data.js';
import {
  connectAndVerify,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';
// 15+ characters, the minimum set in src/auth.ts. Never printed.
const PASSWORD = 'field-msgs-pw-15ch';
const SLUG = 'field-messages';

const NAME_EMPTY = 'Enter a name';
const NAME_LONG = 'This name is too long. Use at most 100 characters.';
const EMAIL_BAD = 'Enter an email address, like name@example.com';
const EMAIL_LONG = 'This email is too long. Use at most 254 characters.';
const LENGTH_RANGE = 'Pick a length between 5 and 480 minutes';
const LENGTH_STEPS = 'Use steps of 5 minutes';

const { app } = await loadAppOnTestDatabase();
const { createClient } = requireTestDatabase();

let client: pg.Client;
let alice: TestUser;
let orgId: string;
let resourceId: string;
let serviceId: string;

const send = (
  method: 'post' | 'patch',
  path: string,
  body: object,
  cookie?: string,
) => {
  const req = request(app)[method](path).set('Origin', TRUSTED_ORIGIN);
  return (cookie ? req.set('Cookie', cookie) : req).send(body);
};

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: 'field-alice@example.com',
    password: PASSWORD,
    name: 'Alice',
  });
  orgId = await createOrg(app, alice.cookie, 'Field Messages');
  const room = await send(
    'post',
    `/api/orgs/${orgId}/resources`,
    { name: 'Room', timeZone: 'UTC' },
    alice.cookie,
  );
  resourceId = room.body.id as string;
  const service = await send(
    'post',
    `/api/orgs/${orgId}/services`,
    { name: 'Hour', durationMinutes: 60 },
    alice.cookie,
  );
  serviceId = service.body.id as string;
  const page = await send(
    'patch',
    `/api/orgs/${orgId}`,
    {
      contactPhone: '98765 43210',
      contactEmail: 'hello@field.example',
      bookingSlug: SLUG,
    },
    alice.cookie,
  );
  expect(page.status).toBe(200);
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
});

const longEmail = 'a'.repeat(243) + '@example.com';

// Each case sends one bad value and expects exactly our sentence, once.
type Case = [string, object, string, string];

const nameCases = (field: string): Case[] => [
  ['an empty name', { [field]: '' }, field, NAME_EMPTY],
  ['a spaces-only name', { [field]: '   ' }, field, NAME_EMPTY],
  ['a name that is not text', { [field]: 5 }, field, NAME_EMPTY],
  ['a missing name', {}, field, NAME_EMPTY],
  ['a 101-character name', { [field]: 'a'.repeat(101) }, field, NAME_LONG],
];

const emailCases = (field: string): Case[] => [
  ['a spaces-only email', { [field]: '   ' }, field, EMAIL_BAD],
  ['an email without @', { [field]: 'not-an-email' }, field, EMAIL_BAD],
  ['an email that is not text', { [field]: 5 }, field, EMAIL_BAD],
  ['a 255-character email', { [field]: longEmail }, field, EMAIL_LONG],
];

const lengthCases: Case[] = [
  ['a missing length', {}, 'durationMinutes', LENGTH_RANGE],
  [
    'a length in words',
    { durationMinutes: 'long' },
    'durationMinutes',
    LENGTH_RANGE,
  ],
  ['a length of 0', { durationMinutes: 0 }, 'durationMinutes', LENGTH_RANGE],
  [
    'a length of 485',
    { durationMinutes: 485 },
    'durationMinutes',
    LENGTH_RANGE,
  ],
  ['a length of 7', { durationMinutes: 7 }, 'durationMinutes', LENGTH_STEPS],
  [
    'a length of 7.5',
    { durationMinutes: 7.5 },
    'durationMinutes',
    LENGTH_STEPS,
  ],
];

function expectOurWords(res: request.Response, path: string, message: string) {
  expect(res.status).toBe(400);
  expect(res.body).toEqual({
    error: 'Bad Request',
    details: [{ path, message }],
  });
  // None of the validation library's own wording may reach a person.
  expect(JSON.stringify(res.body)).not.toMatch(/expected|Too small|Too big/);
}

describe.each([
  ['business', (): string => '/api/orgs', {}],
  ['room', (): string => `/api/orgs/${orgId}/resources`, { timeZone: 'UTC' }],
  ['invitation', (): string => `/api/orgs/${orgId}/invitations`, {}],
] as const)('a new %s', (_what, url, rest) => {
  const field = _what === 'invitation' ? 'label' : 'name';
  it.each(nameCases(field))('says so for %s', async (_l, body, path, msg) => {
    const res = await send('post', url(), { ...rest, ...body }, alice.cookie);
    expectOurWords(res, path, msg);
  });
});

describe('a new service', () => {
  it.each(nameCases('name'))('says so for %s', async (_l, body, path, msg) => {
    const res = await send(
      'post',
      `/api/orgs/${orgId}/services`,
      { durationMinutes: 30, ...body },
      alice.cookie,
    );
    expectOurWords(res, path, msg);
  });

  it.each(lengthCases)('says so for %s', async (_l, body, path, msg) => {
    const res = await send(
      'post',
      `/api/orgs/${orgId}/services`,
      { name: 'Cut', ...body },
      alice.cookie,
    );
    // A missing length is the one case where the body has no key at all.
    expectOurWords(res, path, msg);
  });

  it('accepts the shortest, the longest and a 100-character name', async () => {
    for (const body of [
      { name: 'a'.repeat(100), durationMinutes: 5 },
      { name: 'Long one', durationMinutes: 480 },
    ]) {
      const res = await send(
        'post',
        `/api/orgs/${orgId}/services`,
        body,
        alice.cookie,
      );
      expect(res.status).toBe(201);
    }
  });
});

describe('a service edit', () => {
  it.each([
    ['a spaces-only name', { name: '  ' }, 'name', NAME_EMPTY],
    ['a length of 7', { durationMinutes: 7 }, 'durationMinutes', LENGTH_STEPS],
  ] as Case[])('says so for %s', async (_l, body, path, msg) => {
    const res = await request(app)
      .patch(`/api/orgs/${orgId}/services/${serviceId}`)
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', alice.cookie)
      .send(body);
    expectOurWords(res, path, msg);
  });
});

describe('a room rename', () => {
  it.each(nameCases('name').slice(0, 3))(
    'says so for %s',
    async (_l, body, path, msg) => {
      const res = await request(app)
        .patch(`/api/orgs/${orgId}/resources/${resourceId}`)
        .set('Origin', TRUSTED_ORIGIN)
        .set('Cookie', alice.cookie)
        .send(body);
      expectOurWords(res, path, msg);
    },
  );
});

describe('a business contact email', () => {
  it.each(emailCases('contactEmail'))(
    'says so for %s',
    async (_l, body, path, msg) => {
      const res = await send('patch', `/api/orgs/${orgId}`, body, alice.cookie);
      expectOurWords(res, path, msg);
    },
  );
});

describe.each([
  ['staff', (): string => `/api/orgs/${orgId}/bookings`, true],
  ['online', (): string => `/api/public/${SLUG}/bookings`, false],
] as const)('a %s booking', (_who, url, signedIn) => {
  const body = (extra: object) => ({
    resourceId,
    serviceId,
    startsAt: '2099-01-05T10:00:00Z',
    customerName: 'Guest',
    customerPhone: '98765 43210',
    ...(signedIn
      ? {}
      : {
          turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
          manageToken: newManageToken(),
        }),
    ...extra,
  });
  const book = (extra: object) =>
    send('post', url(), body(extra), signedIn ? alice.cookie : undefined);

  it.each([
    ...nameCases('customerName').filter(([, b]) => 'customerName' in b),
    ...emailCases('customerEmail'),
  ])('says so for %s', async (_l, extra, path, msg) => {
    expectOurWords(await book(extra), path, msg);
  });
});
