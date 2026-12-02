import { pool, withTransaction } from '../db.js';
import type { Role } from './memberships.js';

// IDs stay strings: a JavaScript number loses precision above 2^53.
export type OrgWithRole = { id: string; name: string; role: Role };

// The organization and its owner go in together, so an organization never
// exists without an owner.
export async function createOrganizationWithOwner(
  userId: string,
  name: string,
): Promise<OrgWithRole> {
  return withTransaction(async (client) => {
    const result = await client.query<{ id: string; name: string }>(
      'INSERT INTO organizations (name) VALUES ($1) RETURNING id, name',
      [name],
    );
    const org = result.rows[0];
    await client.query(
      "INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [org.id, userId],
    );
    return { id: org.id, name: org.name, role: 'owner' };
  });
}

export async function listOrganizationsForUser(
  userId: string,
): Promise<OrgWithRole[]> {
  const result = await pool.query<OrgWithRole>(
    `SELECT o.id, o.name, m.role
     FROM memberships m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = $1
     ORDER BY o.id`,
    [userId],
  );
  return result.rows;
}

// bookingSlug is the public booking link's name, or null when the page is
// off. contactPhone and contactEmail are what customers are shown, or null
// when the owner has not given them.
export type Organization = {
  id: string;
  name: string;
  bookingSlug: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
};

const ORGANIZATION_COLUMNS = `id, name, booking_slug AS "bookingSlug",
  contact_phone AS "contactPhone", contact_email AS "contactEmail"`;

export async function getOrganization(
  orgId: string,
): Promise<Organization | null> {
  // Here the organization's ID column is `id`; other tables use `org_id`.
  const result = await pool.query<Organization>(
    `SELECT ${ORGANIZATION_COLUMNS} FROM organizations WHERE id = $1`,
    [orgId],
  );
  return result.rows[0] ?? null;
}

// What a request may change. A key left out stays as it is; null clears it.
export type OrganizationChanges = {
  bookingSlug?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
};

export type UpdateResult =
  | { status: 'updated'; organization: Organization }
  | { status: 'needsPhone' }
  | { status: 'pageIsOn' }
  | { status: 'notFound' };

// Changes the booking link and the contact details together. A page that is
// on must have a phone, so the row is locked, the result is worked out, and
// only a result that follows the rule is written. The lock makes two
// requests at once (turn on, clear the phone) run one after the other, so
// the second sees the first's result and one of them is refused.
//
// A page that was on before phones existed stays on without one, so the
// rule only looks at a request that sets a link or clears the phone. A link
// another business has fails on the unique constraint, which the error
// handler turns into a 409.
export async function updateOrganization(
  orgId: string,
  changes: OrganizationChanges,
): Promise<UpdateResult> {
  return withTransaction(async (client) => {
    const current = await client.query<Organization>(
      `SELECT ${ORGANIZATION_COLUMNS} FROM organizations WHERE id = $1 FOR UPDATE`,
      [orgId],
    );
    if (current.rows[0] === undefined) return { status: 'notFound' };
    const next = { ...current.rows[0], ...changes };

    if (next.bookingSlug !== null && next.contactPhone === null) {
      if (typeof changes.bookingSlug === 'string') {
        return { status: 'needsPhone' };
      }
      if (changes.contactPhone === null) return { status: 'pageIsOn' };
    }

    const result = await client.query<Organization>(
      `UPDATE organizations
       SET booking_slug = $2, contact_phone = $3, contact_email = $4
       WHERE id = $1
       RETURNING ${ORGANIZATION_COLUMNS}`,
      [orgId, next.bookingSlug, next.contactPhone, next.contactEmail],
    );
    return { status: 'updated', organization: result.rows[0]! };
  });
}

// The business whose page is on at this link, or null: what the public page
// may show, listed by name. A turned-off page has a null slug, so it's never
// found.
export type PublicOrganization = {
  id: string;
  name: string;
  contactPhone: string | null;
  contactEmail: string | null;
};

export async function findOrganizationBySlug(
  bookingSlug: string,
): Promise<PublicOrganization | null> {
  const result = await pool.query<PublicOrganization>(
    `SELECT id, name, contact_phone AS "contactPhone",
       contact_email AS "contactEmail"
     FROM organizations WHERE booking_slug = $1`,
    [bookingSlug],
  );
  return result.rows[0] ?? null;
}
