// Database rule tests for the closed_days table. Each test proves one
// database rule on a direct connection, without the API.
// Uses TEST_DATABASE_URL only, never DATABASE_URL (D-016).
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { insertOrg, insertResource } from './helpers/booking-data.js';
import {
  connectAndVerify,
  expectError,
  requireTestDatabase,
  truncateTables,
} from './helpers/db-guard.js';

const { createClient } = requireTestDatabase();

let client: pg.Client;
let orgA: bigint;
let orgB: bigint;
let resourceA: bigint;
let resourceA2: bigint;

async function insertClosedDay(
  oid: bigint,
  resourceId: bigint,
  day: string,
): Promise<void> {
  await client.query(
    'INSERT INTO closed_days (org_id, resource_id, closed_on) VALUES ($1, $2, $3)',
    [oid, resourceId, day],
  );
}

async function countClosedDays(): Promise<number> {
  const r = await client.query<{ count: string }>(
    'SELECT count(*) FROM closed_days',
  );
  return Number(r.rows[0]!.count);
}

beforeAll(async () => {
  client = createClient();
  await connectAndVerify(client);
  orgA = await insertOrg(client, 'Closed Days Rules Org A');
  orgB = await insertOrg(client, 'Closed Days Rules Org B');
  resourceA = await insertResource(client, orgA, 'Chair 1');
  resourceA2 = await insertResource(client, orgA, 'Chair 2');
});

afterAll(async () => {
  await truncateTables(client);
  await client.end();
});

beforeEach(async () => {
  await client.query('TRUNCATE closed_days');
});

describe('closed_days constraint tests', () => {
  it('accepts one date for two rooms of one organization', async () => {
    await insertClosedDay(orgA, resourceA, '2026-12-14');
    await insertClosedDay(orgA, resourceA2, '2026-12-14');
    expect(await countClosedDays()).toBe(2);
  });

  it('accepts two dates for one room', async () => {
    await insertClosedDay(orgA, resourceA, '2026-12-14');
    await insertClosedDay(orgA, resourceA, '2026-12-15');
    expect(await countClosedDays()).toBe(2);
  });

  it('refuses the same date twice for one room (23505)', async () => {
    await insertClosedDay(orgA, resourceA, '2026-12-14');
    const err = await expectError(() =>
      insertClosedDay(orgA, resourceA, '2026-12-14'),
    );
    expect(err.code).toBe('23505');
    expect(err.constraint).toBe('closed_days_one_per_day');
    expect(await countClosedDays()).toBe(1);
  });

  it("refuses another organization's resource (23503)", async () => {
    const err = await expectError(() =>
      insertClosedDay(orgB, resourceA, '2026-12-14'),
    );
    expect(err.code).toBe('23503');
    expect(err.constraint).toBe('closed_days_resource_fkey');
    expect(await countClosedDays()).toBe(0);
  });

  it('refuses a resource that does not exist (23503)', async () => {
    const err = await expectError(() =>
      insertClosedDay(orgA, 999999n, '2026-12-14'),
    );
    expect(err.code).toBe('23503');
  });

  it('refuses deleting a resource that has closed days (no cascade, D-026)', async () => {
    await insertClosedDay(orgA, resourceA2, '2026-12-14');
    const err = await expectError(() =>
      client.query('DELETE FROM resources WHERE org_id = $1 AND id = $2', [
        orgA,
        resourceA2,
      ]),
    );
    expect(err.code).toBe('23503');
  });

  it('reads back as the text YYYY-MM-DD, never a JavaScript Date', async () => {
    // pg turns a bare date column into a Date at local midnight (pg-types
    // parses type 1082). The ::text in every query avoids that.
    await insertClosedDay(orgA, resourceA, '2026-12-14');
    const raw = await client.query<{ closed_on: unknown }>(
      'SELECT closed_on FROM closed_days',
    );
    expect(raw.rows[0]!.closed_on).toBeInstanceOf(Date);
    const text = await client.query<{ closedOn: unknown }>(
      'SELECT closed_on::text AS "closedOn" FROM closed_days',
    );
    expect(text.rows[0]!.closedOn).toBe('2026-12-14');
  });
});
