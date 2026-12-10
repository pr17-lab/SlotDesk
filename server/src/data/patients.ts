import { pool } from '../db.js';

// How many bookings one lookup returns, newest first. The totals are over
// all of them.
export const PATIENT_BOOKINGS_LIMIT = 100;
// A number typed with many different names is still a short answer.
const PATIENT_NAMES_LIMIT = 20;

export type PatientBooking = {
  id: string;
  resourceId: string;
  resourceName: string;
  serviceId: string;
  serviceName: string;
  startsAt: Date;
  status: 'confirmed' | 'cancelled';
  visit: 'expected' | 'arrived' | 'done' | 'no_show';
  source: 'staff' | 'public';
  // As typed on that booking.
  customerName: string;
};

export type PatientLookup = {
  // Every name booked under this number, the most recent first.
  names: string[];
  // Over all of this number's bookings in the business, not just the ones
  // returned.
  total: number;
  done: number;
  noShow: number;
  // True when total is more than the bookings returned.
  truncated: boolean;
  bookings: PatientBooking[];
};

type Row = PatientBooking & {
  total: number;
  done: number;
  noShow: number;
};

// A "patient" is every booking in this business whose phone has the same
// key (phone_key in the database). Null when there is none. org_id comes
// from the membership, never the request, and every query filters on it.
//
// shortcut: two queries (the list with its totals, then the names) so a
// booking made between them can show in one and not the other; both only
// feed a display, so it is left as is
export async function lookupPatient(
  orgId: string,
  phone: string,
): Promise<PatientLookup | null> {
  // The window counts run over every match before LIMIT cuts the list.
  const list = await pool.query<Row>(
    `SELECT b.id, b.resource_id AS "resourceId", r.name AS "resourceName",
            b.service_id AS "serviceId", s.name AS "serviceName",
            b.starts_at AS "startsAt", b.status, b.visit, b.source,
            b.customer_name AS "customerName",
            count(*) OVER ()::int AS total,
            (count(*) FILTER (WHERE b.visit = 'done') OVER ())::int AS done,
            (count(*) FILTER (WHERE b.visit = 'no_show') OVER ())::int
              AS "noShow"
     FROM bookings b
     JOIN resources r ON r.org_id = b.org_id AND r.id = b.resource_id
     JOIN services s ON s.org_id = b.org_id AND s.id = b.service_id
     WHERE b.org_id = $1 AND b.customer_phone_key = phone_key($2)
     ORDER BY b.starts_at DESC, b.id DESC
     LIMIT ${PATIENT_BOOKINGS_LIMIT}`,
    [orgId, phone],
  );
  const first = list.rows[0];
  if (first === undefined) return null;

  const names = await pool.query<{ customerName: string }>(
    `SELECT customer_name AS "customerName"
     FROM bookings
     WHERE org_id = $1 AND customer_phone_key = phone_key($2)
     GROUP BY customer_name
     ORDER BY max(starts_at) DESC, customer_name
     LIMIT ${PATIENT_NAMES_LIMIT}`,
    [orgId, phone],
  );

  return {
    names: names.rows.map((row) => row.customerName),
    total: first.total,
    done: first.done,
    noShow: first.noShow,
    truncated: first.total > list.rows.length,
    bookings: list.rows.map((row) => ({
      id: row.id,
      resourceId: row.resourceId,
      resourceName: row.resourceName,
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      startsAt: row.startsAt,
      status: row.status,
      visit: row.visit,
      source: row.source,
      customerName: row.customerName,
    })),
  };
}
