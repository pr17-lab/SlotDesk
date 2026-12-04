// A business's contact details: PATCH /api/orgs/:orgId with contactPhone and
// contactEmail, through the real app on the test database. Covers who may
// change them, the phone and email checks, the rule that the booking page
// needs a phone (and keeps one while it is on), the database's length limits
// and what the public page shows.
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createOrg,
  createUser,
  loadAppOnTestDatabase,
  type TestUser,
} from './helpers/auth-app.js';
import {
  connectAndVerify,
  expectError,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';
// 15+ characters, the minimum set in src/auth.ts. Never printed.
const PASSWORD = 'business-contact-pw-15';
const PHONE = '+91 98765 43210';
const OWNER_EMAIL = 'contact-alice@example.com';

const { app, pool } = await loadAppOnTestDatabase();
const { createClient } = requireTestDatabase();

let client: pg.Client;
let alice: TestUser; // owner of the organization
let bob: TestUser; // staff of it
let carol: TestUser; // in no organization
let orgId: string;

const patch = (cookie: string, body: unknown) =>
  request(app)
    .patch(`/api/orgs/${orgId}`)
    .set('Origin', TRUSTED_ORIGIN)
    .set('Cookie', cookie)
    .send(body as object);

const owner = (body: unknown) => patch(alice.cookie, body);

type Stored = {
  booking_slug: string | null;
  contact_phone: string | null;
  contact_email: string | null;
};

// What is really in the table, so a 400 can be shown to have changed nothing.
const stored = async (): Promise<Stored> => {
  const row = await client.query<Stored>(
    'SELECT booking_slug, contact_phone, contact_email FROM organizations WHERE id = $1',
    [orgId],
  );
  return row.rows[0]!;
};

const reset = (slug: string | null, phone: string | null) =>
  client.query(
    'UPDATE organizations SET booking_slug = $2, contact_phone = $3, contact_email = NULL WHERE id = $1',
    [orgId, slug, phone],
  );

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  alice = await createUser(app, client, {
    email: OWNER_EMAIL,
    password: PASSWORD,
    name: 'Alice',
  });
  bob = await createUser(app, client, {
    email: 'contact-bob@example.com',
    password: PASSWORD,
    name: 'Bob',
  });
  carol = await createUser(app, client, {
    email: 'contact-carol@example.com',
    password: PASSWORD,
    name: 'Carol',
  });
  orgId = await createOrg(app, alice.cookie, 'Contact Clinic');
  await client.query(
    "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'staff')",
    [orgId, bob.id],
  );
});

beforeEach(async () => {
  await reset(null, null);
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
  await pool.end();
});

describe('saving the details', () => {
  it('starts empty, and shows null to every member', async () => {
    const view = await request(app)
      .get(`/api/orgs/${orgId}`)
      .set('Cookie', bob.cookie);
    expect(view.status).toBe(200);
    expect(view.body).toEqual({
      id: orgId,
      name: 'Contact Clinic',
      role: 'staff',
      bookingSlug: null,
      contactPhone: null,
      contactEmail: null,
    });
  });

  it('lets the owner save both, trimmed, and answers with the organization', async () => {
    const res = await owner({
      contactPhone: `  ${PHONE} `,
      contactEmail: '  hello@contact-clinic.example ',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: orgId,
      name: 'Contact Clinic',
      role: 'owner',
      bookingSlug: null,
      contactPhone: PHONE,
      contactEmail: 'hello@contact-clinic.example',
    });
    expect(await stored()).toEqual({
      booking_slug: null,
      contact_phone: PHONE,
      contact_email: 'hello@contact-clinic.example',
    });
  });

  it('leaves what the request does not mention alone', async () => {
    await owner({ contactPhone: PHONE, contactEmail: 'a@example.com' });
    const res = await owner({ contactEmail: 'b@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.contactPhone).toBe(PHONE);
    expect(res.body.contactEmail).toBe('b@example.com');
  });

  it('clears each with null while the page is off', async () => {
    await owner({ contactPhone: PHONE, contactEmail: 'a@example.com' });
    const res = await owner({ contactPhone: null, contactEmail: null });
    expect(res.status).toBe(200);
    expect(res.body.contactPhone).toBeNull();
    expect(res.body.contactEmail).toBeNull();
    expect(await stored()).toEqual({
      booking_slug: null,
      contact_phone: null,
      contact_email: null,
    });
  });

  it('refuses a staff member with 403 and changes nothing', async () => {
    const res = await patch(bob.cookie, { contactPhone: PHONE });
    expect(res.status).toBe(403);
    expect((await stored()).contact_phone).toBeNull();
  });

  it('answers 404 to someone outside the organization', async () => {
    const res = await patch(carol.cookie, { contactPhone: PHONE });
    expect(res.status).toBe(404);
    expect((await stored()).contact_phone).toBeNull();
  });
});

describe('the phone check', () => {
  it.each([
    ['a plain number', '9876543210'],
    ['a number with the country code', '+91 98765 43210'],
    ['a landline with brackets and a dash', '(011) 2345-6789'],
    ['exactly 20 characters', '+91  (98765)   43210'],
  ])('accepts %s', async (_label, phone) => {
    const res = await owner({ contactPhone: phone });
    expect(res.status).toBe(200);
    expect((await stored()).contact_phone).toBe(phone);
  });

  it.each([
    ['7 digits', '555 0123'],
    ['a number from another country', '+1 555 123 4567'],
    ['letters', '98765 abcde 4321'],
    ['a dot', '98765.43210'],
    ['21 characters', '+91 (98765) 43210-123'],
    ['spaces only', '   '],
    ['an empty string', ''],
    ['only signs', '+-() +-()'],
    ['a number', 9876543210],
  ])('refuses %s with a message on contactPhone', async (_label, phone) => {
    const res = await owner({ contactPhone: phone });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
    expect(res.body.details).toHaveLength(1);
    expect(res.body.details[0].path).toBe('contactPhone');
    expect((await stored()).contact_phone).toBeNull();
  });

  it('says what a phone number has to look like', async () => {
    const res = await owner({ contactPhone: '555 0123' });
    expect(res.body.details).toEqual([
      {
        path: 'contactPhone',
        message:
          'Enter a 10-digit Indian phone number. For a landline, include the area code.',
      },
    ]);
  });

  it('counts digits, not characters', async () => {
    // 20 characters, but only 5 digits.
    const res = await owner({ contactPhone: '+--(  )  12345 ++--' });
    expect(res.status).toBe(400);
  });
});

describe('the email check', () => {
  it('accepts a normal address', async () => {
    const res = await owner({ contactEmail: 'front.desk@clinic.example' });
    expect(res.status).toBe(200);
  });

  it.each([
    ['no at sign', 'not-an-email'],
    ['no domain', 'name@'],
    ['an empty string', ''],
    ['spaces only', '   '],
    ['255 characters', `${'a'.repeat(243)}@example.com`],
    ['a number', 5],
  ])('refuses %s with a message on contactEmail', async (_label, email) => {
    const res = await owner({ contactEmail: email });
    expect(res.status).toBe(400);
    expect(res.body.details[0].path).toBe('contactEmail');
    expect((await stored()).contact_email).toBeNull();
  });

  it('still refuses keys it does not know', async () => {
    const res = await owner({ contactPhone: PHONE, name: 'Renamed' });
    expect(res.status).toBe(400);
    expect((await stored()).contact_phone).toBeNull();
  });
});

describe('the page needs a phone, and keeps one while it is on', () => {
  it('refuses to turn on with no phone stored or sent, and changes nothing', async () => {
    const res = await owner({ bookingSlug: 'contact-clinic' });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([
      {
        path: 'contactPhone',
        message: 'Add a phone number before turning online booking on',
      },
    ]);
    expect((await stored()).booking_slug).toBeNull();
  });

  it('turns on when the phone comes in the same request', async () => {
    const res = await owner({
      bookingSlug: 'contact-clinic',
      contactPhone: PHONE,
    });
    expect(res.status).toBe(200);
    expect(await stored()).toMatchObject({
      booking_slug: 'contact-clinic',
      contact_phone: PHONE,
    });
  });

  it('turns on when a phone is already stored', async () => {
    await owner({ contactPhone: PHONE });
    const res = await owner({ bookingSlug: 'contact-clinic' });
    expect(res.status).toBe(200);
    expect(res.body.bookingSlug).toBe('contact-clinic');
  });

  it('refuses to turn on with a phone cleared in the same request', async () => {
    await owner({ contactPhone: PHONE });
    const res = await owner({
      bookingSlug: 'contact-clinic',
      contactPhone: null,
    });
    expect(res.status).toBe(400);
    expect(await stored()).toMatchObject({
      booking_slug: null,
      contact_phone: PHONE,
    });
  });

  it('refuses to clear the phone while the page is on, and keeps it', async () => {
    await reset('contact-clinic', PHONE);
    const res = await owner({ contactPhone: null });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([
      {
        path: 'contactPhone',
        message: 'Turn the booking page off before removing the phone number',
      },
    ]);
    expect(await stored()).toMatchObject({
      booking_slug: 'contact-clinic',
      contact_phone: PHONE,
    });
  });

  it('clears the phone and turns the page off in one request', async () => {
    await reset('contact-clinic', PHONE);
    const res = await owner({ contactPhone: null, bookingSlug: null });
    expect(res.status).toBe(200);
    expect(await stored()).toMatchObject({
      booking_slug: null,
      contact_phone: null,
    });
  });

  it('turning the page off keeps the phone', async () => {
    await reset('contact-clinic', PHONE);
    const res = await owner({ bookingSlug: null });
    expect(res.status).toBe(200);
    expect(res.body.contactPhone).toBe(PHONE);
  });

  it('lets the owner change the phone while the page is on', async () => {
    await reset('contact-clinic', PHONE);
    const res = await owner({ contactPhone: '+91 91234 56789' });
    expect(res.status).toBe(200);
    expect(res.body.contactPhone).toBe('+91 91234 56789');
  });

  it('keeps a page that was already on with no phone on, but will not change its link without one', async () => {
    // A page turned on before phones existed.
    await reset('old-clinic', null);
    const email = await owner({ contactEmail: 'old@example.com' });
    expect(email.status).toBe(200);
    expect((await stored()).booking_slug).toBe('old-clinic');

    const newLink = await owner({ bookingSlug: 'new-link' });
    expect(newLink.status).toBe(400);
    expect((await stored()).booking_slug).toBe('old-clinic');

    const withPhone = await owner({
      bookingSlug: 'new-link',
      contactPhone: PHONE,
    });
    expect(withPhone.status).toBe(200);
  });

  it('never ends with a page on and no phone, however two requests interleave', async () => {
    for (let round = 0; round < 15; round += 1) {
      await reset(null, PHONE);
      const [turnOn, clear] = await Promise.all([
        owner({ bookingSlug: 'contact-clinic' }),
        owner({ contactPhone: null }),
      ]);
      // One order or the other: exactly one of them can win.
      expect([turnOn.status, clear.status].sort()).toEqual([200, 400]);
      const row = await stored();
      expect(row.booking_slug !== null && row.contact_phone === null).toBe(
        false,
      );
    }
  });
});

describe('the database limits', () => {
  const setPhone = (phone: string) =>
    client.query('UPDATE organizations SET contact_phone = $2 WHERE id = $1', [
      orgId,
      phone,
    ]);
  const setEmail = (email: string) =>
    client.query('UPDATE organizations SET contact_email = $2 WHERE id = $1', [
      orgId,
      email,
    ]);

  it('refuses an empty or 21-character phone (23514)', async () => {
    for (const phone of ['', '1'.repeat(21)]) {
      const err = await expectError(() => setPhone(phone));
      expect(err.code).toBe('23514');
      expect(err.constraint).toBe('organizations_contact_phone_check');
    }
    await setPhone('1'.repeat(20));
  });

  it('refuses an empty or 255-character email (23514)', async () => {
    for (const email of ['', 'a'.repeat(255)]) {
      const err = await expectError(() => setEmail(email));
      expect(err.code).toBe('23514');
      expect(err.constraint).toBe('organizations_contact_email_check');
    }
    await setEmail('a'.repeat(254));
  });
});

describe('what the public page shows', () => {
  it('lists its fields by name, with the contact details, and nothing else', async () => {
    await owner({
      bookingSlug: 'contact-clinic',
      contactPhone: PHONE,
      contactEmail: 'hello@contact-clinic.example',
    });
    const res = await request(app).get('/api/public/contact-clinic');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      'contactEmail',
      'contactPhone',
      'name',
      'resources',
      'services',
      'turnstileSiteKey',
    ]);
    expect(res.body.contactPhone).toBe(PHONE);
    expect(res.body.contactEmail).toBe('hello@contact-clinic.example');
  });

  it("shows null for an email the owner did not give, never the owner's own", async () => {
    await owner({ bookingSlug: 'contact-clinic', contactPhone: PHONE });
    const res = await request(app).get('/api/public/contact-clinic');
    expect(res.body.contactEmail).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(OWNER_EMAIL);
    expect(JSON.stringify(res.body)).not.toContain('example.com');
  });

  it('shows a page that was already on with no phone as null', async () => {
    await reset('contact-clinic', null);
    const res = await request(app).get('/api/public/contact-clinic');
    expect(res.status).toBe(200);
    expect(res.body.contactPhone).toBeNull();
  });
});
