import type pg from 'pg';
import {
  bookableSlot,
  bookingSearchRange,
  localToday,
  walkInSlot,
} from '../availability.js';
import { pool, withTransaction } from '../db.js';
import { hashToken } from '../tokens.js';
import { changeVisit, type Visit, type VisitChange } from '../visit.js';
import { readClosedDaysForBooking } from './closed-days.js';
import { SELECT_WORKING_HOURS, type WorkingWindow } from './working-hours.js';

// pg returns timestamptz columns as JavaScript Date objects.
export type BookedRange = { startsAt: Date; endsAt: Date };

// A booking as the API returns it. IDs are strings because they're bigints;
// the Dates turn into UTC ISO strings in JSON.
export type Booking = {
  id: string;
  resourceId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  status: 'confirmed' | 'cancelled';
  // What happened at the visit. Separate from status: a booking that has
  // been marked arrived, done or no-show is still confirmed.
  visit: Visit;
  customerName: string;
  // Null on bookings made before phones were asked for.
  customerPhone: string | null;
  customerEmail: string | null;
  // Who made it: staff, or a customer on the public booking page.
  source: 'staff' | 'public';
  createdAt: Date;
};

// The columns of a Booking with the API's names, shared by every query here
// so they all return the same shape. The double quotes keep the capitals;
// without them PostgreSQL would return "resourceid", "startsat" and so on.
const BOOKING_COLUMNS = `id, resource_id AS "resourceId", service_id AS "serviceId",
  starts_at AS "startsAt", ends_at AS "endsAt", status, visit,
  customer_name AS "customerName", customer_phone AS "customerPhone",
  customer_email AS "customerEmail", source, created_at AS "createdAt"`;

// The route answers each failure differently: 404 for a resource or service
// not in this organization, 400 for a start that isn't offered, 429 when the
// room's online bookings for the day are used up, 422 when a key comes back
// with different details. The names come back so the public page can
// confirm what was booked.
export type CreateBookingResult =
  | {
      status: 'created';
      booking: Booking;
      resourceName: string;
      serviceName: string;
      timeZone: string;
    }
  | { status: 'notFound' }
  | { status: 'notOffered' }
  | { status: 'capReached' }
  | { status: 'keyReused' };

// Extra rules for a booking from the public page: it must start before
// latestStart, and the room takes at most dailyCap online bookings created
// in any 24 hours.
export type OnlineRules = { latestStart: Date; dailyCap: number };

// Books one guest into one slot in a single transaction: lock the resource
// row, read the service, working hours and closed days, check the start,
// insert (D-012).
//
// With an idempotency key, a booking already made with that key is answered
// again instead of booking twice. The lookup comes right after the lock:
// copies of one request name the same room, so the second waits for the
// first to commit and then finds its booking. It comes before every other
// check, so a repeat still gets its booking once the start has passed or the
// day's cap is used up, and never counts towards the cap again.
//
// The lock doesn't decide who wins; the bookings_no_overlap constraint does.
// An overlap makes the INSERT fail with 23P01, which becomes a 409. The lock
// just makes requests for the same resource wait their turn instead of
// deadlocking. Saving working hours and closing days take the same lock, so
// the hours and closed days can't change under us between the read and the
// insert.
//
// With `online` set, the booking is stored as 'public'. The same lock makes
// the daily count exact: two online bookings for one room can't both count
// 19 and both get in, because the second counts only after the first
// commits.
//
// An online booking also stores the hash of its cancel link's secret. The
// page makes the secret, so a repeat still has it; a repeat with another
// secret counts as different details. A secret already in use breaks the
// UNIQUE and becomes a 409.
export async function createBooking(
  orgId: string,
  request: {
    resourceId: string;
    serviceId: string;
    startsAt: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string | null;
    idempotencyKey?: string;
    manageToken?: string;
  },
  now: Date,
  online?: OnlineRules,
): Promise<CreateBookingResult> {
  return withTransaction(async (client) => {
    const resource = await lockResource(client, orgId, request.resourceId);
    if (resource === null) {
      // Nothing was written, so committing here is harmless.
      return { status: 'notFound' };
    }

    if (request.idempotencyKey !== undefined) {
      const earlier = await client.query<
        Booking & { serviceName: string; manageTokenHash: Buffer | null }
      >(
        `SELECT ${BOOKING_COLUMNS}, manage_token_hash AS "manageTokenHash",
           (SELECT name FROM services
            WHERE org_id = bookings.org_id AND id = bookings.service_id) AS "serviceName"
         FROM bookings WHERE org_id = $1 AND idempotency_key = $2`,
        [orgId, request.idempotencyKey],
      );
      if (earlier.rowCount !== 0) {
        const { serviceName, manageTokenHash, ...booking } = earlier.rows[0];
        if (
          !sameRequest(booking, request, online === undefined) ||
          !sameSecret(manageTokenHash, request.manageToken)
        ) {
          return { status: 'keyReused' };
        }
        return {
          status: 'created',
          booking,
          resourceName: resource.name,
          serviceName,
          timeZone: resource.timeZone,
        };
      }
    }
    const rules = await readBookingRules(
      client,
      orgId,
      request.resourceId,
      request.serviceId,
      now,
    );
    if (rules === null) {
      return { status: 'notFound' };
    }

    const slot = bookableSlot({
      timeZone: resource.timeZone,
      windows: rules.windows,
      durationMinutes: rules.durationMinutes,
      closedDays: rules.closedDays,
      startsAt: request.startsAt,
      now,
    });
    if (slot === null) {
      return { status: 'notOffered' };
    }

    if (online !== undefined) {
      // Past the horizon counts as not offered, same as the public page's
      // free times.
      if (Date.parse(slot.startsAt) >= online.latestStart.getTime()) {
        return { status: 'notOffered' };
      }
      // Cancelled ones count too: the cap limits how many rows a stranger
      // can create in a day, and so how many staff might have to clean up.
      const recent = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM bookings
         WHERE org_id = $1 AND resource_id = $2 AND source = 'public'
           AND created_at > now() - interval '24 hours'`,
        [orgId, request.resourceId],
      );
      if (recent.rows[0].count >= online.dailyCap) {
        return { status: 'capReached' };
      }
    }

    // Store the slot's times, not the request's: the end is always the
    // start plus the service's duration.
    const booking = await insertBooking(client, {
      orgId,
      resourceId: request.resourceId,
      serviceId: request.serviceId,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      customerName: request.customerName,
      customerPhone: request.customerPhone,
      customerEmail: request.customerEmail ?? null,
      source: online === undefined ? 'staff' : 'public',
      visit: 'expected',
      idempotencyKey: request.idempotencyKey ?? null,
      manageTokenHash:
        request.manageToken === undefined
          ? null
          : hashToken(request.manageToken),
    });
    return {
      status: 'created',
      booking,
      resourceName: resource.name,
      serviceName: rules.serviceName,
      timeZone: resource.timeZone,
    };
  });
}

export type CreateWalkInResult =
  | { status: 'created'; booking: Booking }
  | { status: 'notFound' }
  | { status: 'noFreeTime' };

// Books a patient who is standing at the desk into the doctor's earliest free
// start from now, already marked arrived, in one transaction: lock the doctor,
// read the rules and today's bookings, pick the start, insert. Nothing is
// saved unless all of it happens, so a half-finished walk-in can't exist.
//
// The bookings are read after the lock. Every way of adding a booking takes
// the same lock first, so none can commit between our read and our insert,
// and the walk-in picks a start that is really free. The bookings_no_overlap
// constraint is still the final guard: if it ever fired, the error handler
// answers 409.
//
// The time is the database's now(), the start of this transaction (see
// lockResource).
export async function createWalkIn(
  orgId: string,
  request: {
    resourceId: string;
    serviceId: string;
    customerName: string;
    customerPhone: string;
  },
): Promise<CreateWalkInResult> {
  return withTransaction(async (client) => {
    const resource = await lockResource(client, orgId, request.resourceId);
    if (resource === null) {
      return { status: 'notFound' };
    }
    const now = resource.dbNow;
    const rules = await readBookingRules(
      client,
      orgId,
      request.resourceId,
      request.serviceId,
      now,
    );
    if (rules === null) {
      return { status: 'notFound' };
    }
    // The wide range, not just today's hours: a booking that started before
    // midnight can still run into an early slot.
    const today = localToday(resource.timeZone, now);
    const range = bookingSearchRange(today, today);
    const bookings = await listConfirmedBookings(
      orgId,
      request.resourceId,
      range.start,
      range.end,
      client,
    );
    const slot = walkInSlot({
      timeZone: resource.timeZone,
      windows: rules.windows,
      durationMinutes: rules.durationMinutes,
      bookings,
      closedDays: rules.closedDays,
      now,
    });
    if (slot === null) {
      return { status: 'noFreeTime' };
    }
    const booking = await insertBooking(client, {
      orgId,
      resourceId: request.resourceId,
      serviceId: request.serviceId,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      customerName: request.customerName,
      customerPhone: request.customerPhone,
      customerEmail: null,
      source: 'staff',
      visit: 'arrived',
      idempotencyKey: null,
      manageTokenHash: null,
    });
    return { status: 'created', booking };
  });
}

// The three steps booking and walk-in share, so neither has its own copy.

// Locks the resource row and returns its name and time zone, or null if it
// isn't in this organization. Every write that adds a booking for a resource
// takes this lock first, so they queue up one after another.
//
// dbNow is the database's now(), which is when this transaction started. A
// request that waited for the lock gets a slightly earlier time than the real
// one. Only createWalkIn uses it; createBooking keeps the `now` it is given.
async function lockResource(
  client: pg.PoolClient,
  orgId: string,
  resourceId: string,
): Promise<{ name: string; timeZone: string; dbNow: Date } | null> {
  const result = await client.query<{
    name: string;
    timeZone: string;
    dbNow: Date;
  }>(
    `SELECT name, time_zone AS "timeZone", now() AS "dbNow" FROM resources
     WHERE org_id = $1 AND id = $2 FOR UPDATE`,
    [orgId, resourceId],
  );
  return result.rows[0] ?? null;
}

// What a start is checked against: the service, the resource's working hours
// and its closed days. Null if the service isn't in this organization. Call it
// after lockResource, on the same client, so a save of hours or closed days
// that committed first is seen and one that is waiting runs after us.
async function readBookingRules(
  client: pg.PoolClient,
  orgId: string,
  resourceId: string,
  serviceId: string,
  now: Date,
): Promise<{
  serviceName: string;
  durationMinutes: number;
  windows: WorkingWindow[];
  closedDays: string[];
} | null> {
  const service = await client.query<{
    name: string;
    durationMinutes: number;
  }>(
    `SELECT name, duration_minutes AS "durationMinutes" FROM services
     WHERE org_id = $1 AND id = $2`,
    [orgId, serviceId],
  );
  if (service.rowCount === 0) {
    return null;
  }
  const windows = await client.query<WorkingWindow>(SELECT_WORKING_HOURS, [
    orgId,
    resourceId,
  ]);
  const closedDays = await readClosedDaysForBooking(
    client,
    orgId,
    resourceId,
    now,
  );
  return {
    serviceName: service.rows[0].name,
    durationMinutes: service.rows[0].durationMinutes,
    windows: windows.rows,
    closedDays,
  };
}

// Stores one booking. The caller has already checked the slot, so `endsAt`
// is the start plus the service's duration.
async function insertBooking(
  client: pg.PoolClient,
  booking: {
    orgId: string;
    resourceId: string;
    serviceId: string;
    startsAt: string;
    endsAt: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    source: 'staff' | 'public';
    visit: Visit;
    idempotencyKey: string | null;
    manageTokenHash: Buffer | null;
  },
): Promise<Booking> {
  const inserted = await client.query<Booking>(
    `INSERT INTO bookings
       (org_id, resource_id, service_id, starts_at, ends_at, customer_name, customer_phone, customer_email, source, visit, idempotency_key, manage_token_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING ${BOOKING_COLUMNS}`,
    [
      booking.orgId,
      booking.resourceId,
      booking.serviceId,
      booking.startsAt,
      booking.endsAt,
      booking.customerName,
      booking.customerPhone,
      booking.customerEmail,
      booking.source,
      booking.visit,
      booking.idempotencyKey,
      booking.manageTokenHash,
    ],
  );
  return inserted.rows[0];
}

// True if a repeat asks for exactly the booking that was made with its key.
// The start is compared as an instant, so +05:30 and Z spellings match.
function sameRequest(
  booking: Booking,
  request: {
    resourceId: string;
    serviceId: string;
    startsAt: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string | null;
  },
  byStaff: boolean,
): boolean {
  return (
    booking.resourceId === request.resourceId &&
    booking.serviceId === request.serviceId &&
    booking.startsAt.getTime() === Date.parse(request.startsAt) &&
    booking.customerName === request.customerName &&
    booking.customerPhone === request.customerPhone &&
    // No email is NULL when stored and may be left out of a request.
    (booking.customerEmail ?? null) === (request.customerEmail ?? null) &&
    booking.source === (byStaff ? 'staff' : 'public')
  );
}

// True if a repeat brings the cancel secret the booking was stored with, or
// neither has one.
function sameSecret(stored: Buffer | null, token: string | undefined) {
  if (stored === null || token === undefined) {
    return stored === null && token === undefined;
  }
  return stored.equals(hashToken(token));
}

// The confirmed bookings that overlap [start, end), for the availability
// route. Cancelled bookings don't block a slot, same as in the constraint.
//
// A walk-in passes its own client, so the read runs inside its transaction,
// after the lock.
export async function listConfirmedBookings(
  orgId: string,
  resourceId: string,
  start: string,
  end: string,
  db: Pick<pg.Pool, 'query'> = pool,
): Promise<BookedRange[]> {
  const result = await db.query<BookedRange>(
    `SELECT starts_at AS "startsAt", ends_at AS "endsAt"
     FROM bookings
     WHERE org_id = $1 AND resource_id = $2 AND status = 'confirmed'
       AND starts_at < $4 AND ends_at > $3`,
    [orgId, resourceId, start, end],
  );
  return result.rows;
}

// The bookings of one resource that start inside [start, end), confirmed
// and cancelled, oldest first. The route has already checked the resource
// belongs to this organization; we filter on org_id anyway, like every
// tenant query.
//
// id breaks ties: a cancelled booking and a newer confirmed one can start at
// the same instant, and we want a stable order.
export async function listBookings(
  orgId: string,
  resourceId: string,
  start: string,
  end: string,
): Promise<Booking[]> {
  const result = await pool.query<Booking>(
    `SELECT ${BOOKING_COLUMNS}
     FROM bookings
     WHERE org_id = $1 AND resource_id = $2
       AND starts_at >= $3 AND starts_at < $4
     ORDER BY starts_at, id`,
    [orgId, resourceId, start, end],
  );
  return result.rows;
}

// One booking, or null if it's not in this organization. The filter is just
// org_id and id, so if org_id ever went missing the isolation test would
// catch it.
export async function getBooking(
  orgId: string,
  bookingId: string,
): Promise<Booking | null> {
  const result = await pool.query<Booking>(
    `SELECT ${BOOKING_COLUMNS} FROM bookings WHERE org_id = $1 AND id = $2`,
    [orgId, bookingId],
  );
  return result.rows[0] ?? null;
}

export type CancelResult =
  | { status: 'cancelled'; booking: Booking }
  | { status: 'notFound' }
  // The visit has been marked (arrived, done or no-show). Undo it first.
  | { status: 'visitMarked' };

// Cancels one booking, unless its visit has been marked. No lock needed:
// cancelling can never create an overlap. Cancelling twice just returns the
// booking again, so a retry is safe. One UPDATE locks the row and, if a
// visit change got there first, PostgreSQL re-checks the WHERE against the
// new row, so a cancel and an Arrived press never both win (and the CHECK
// on bookings refuses "cancelled and marked" even if a path forgot).
export async function cancelBooking(
  orgId: string,
  bookingId: string,
): Promise<CancelResult> {
  const result = await pool.query<Booking>(
    `UPDATE bookings SET status = 'cancelled'
     WHERE org_id = $1 AND id = $2 AND (status = 'cancelled' OR visit = 'expected')
     RETURNING ${BOOKING_COLUMNS}`,
    [orgId, bookingId],
  );
  if (result.rows[0] !== undefined) {
    return { status: 'cancelled', booking: result.rows[0] };
  }
  // Changed nothing: no such booking here, or its visit is marked. If the
  // visit was undone in between, the answer is a harmless 409; try again.
  const booking = await getBooking(orgId, bookingId);
  return booking === null ? { status: 'notFound' } : { status: 'visitMarked' };
}

export type SetVisitResult =
  | { status: 'changed'; booking: Booking }
  | { status: 'notFound' }
  | {
      status: 'refused';
      reason: Extract<VisitChange, { result: 'refused' }>['reason'];
    };

// Records what happened at a visit. The row is locked first, then checked
// against the state machine with the database's own clock (now(), the start
// of this transaction, the same clock as the cancel link), then written. So
// two presses on the same booking, or a press racing a cancel, run one after
// the other and the second sees the first one's result. Setting the state it
// already has changes nothing and answers like success.
export async function setVisit(
  orgId: string,
  bookingId: string,
  target: Visit,
): Promise<SetVisitResult> {
  return withTransaction(async (client) => {
    const found = await client.query<Booking & { dbNow: Date }>(
      `SELECT ${BOOKING_COLUMNS}, now() AS "dbNow" FROM bookings
       WHERE org_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, bookingId],
    );
    const row = found.rows[0];
    if (row === undefined) return { status: 'notFound' };
    const { dbNow, ...booking } = row;
    const change = changeVisit(booking, target, dbNow);
    if (change.result === 'refused') {
      return { status: 'refused', reason: change.reason };
    }
    if (change.result === 'same') return { status: 'changed', booking };
    const updated = await client.query<Booking>(
      `UPDATE bookings SET visit = $3 WHERE org_id = $1 AND id = $2
       RETURNING ${BOOKING_COLUMNS}`,
      [orgId, bookingId, target],
    );
    return { status: 'changed', booking: updated.rows[0]! };
  });
}

// ---- The customer's cancel link ----

// Online cancelling closes this long before the start. Staff can cancel any
// time.
export const CANCEL_NOTICE_HOURS = 24;
// The link keeps working this long after the start, then stops.
export const MANAGE_LINK_DAYS_AFTER_START = 30;

// The part of the answer that stays after the start: who to contact and where
// to book again.
type ManagedBusiness = {
  businessName: string;
  // How to reach the business, as the owner typed it; null when not given.
  contactPhone: string | null;
  contactEmail: string | null;
  // Null when the business has online booking off.
  bookingSlug: string | null;
  status: 'confirmed' | 'cancelled';
};

type ManagedVisit = {
  serviceName: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  cancelBefore: Date;
};

// What the cancel link shows: never who booked, and no IDs. Once the booking
// has started it drops the visit too, because a service name can be sensitive
// and the link may have been forwarded.
export type ManagedBooking = ManagedBusiness &
  (({ started: false } & ManagedVisit) | { started: true });

// Shared by lookup and cancel. `b` is the bookings table or the rows the
// cancel just changed. $2 is CANCEL_NOTICE_HOURS.
const MANAGED_COLUMNS = `o.name AS "businessName", s.name AS "serviceName",
  r.name AS "resourceName", b.starts_at AS "startsAt", b.ends_at AS "endsAt",
  r.time_zone AS "timeZone", b.status,
  b.starts_at - make_interval(hours => $2) AS "cancelBefore",
  o.contact_phone AS "contactPhone", o.contact_email AS "contactEmail",
  o.booking_slug AS "bookingSlug", b.starts_at <= now() AS started`;
const MANAGED_JOINS = `JOIN organizations o ON o.id = b.org_id
  JOIN resources r ON r.org_id = b.org_id AND r.id = b.resource_id
  JOIN services s ON s.org_id = b.org_id AND s.id = b.service_id`;

// One row of MANAGED_COLUMNS, before we know which answer it becomes.
type ManagedRow = ManagedBusiness & ManagedVisit & { started: boolean };

// The booking behind a cancel link, until 30 days after it starts; null after
// that or for an unknown secret. A staff booking has no hash, so no secret
// finds one. The database's clock decides whether it has started.
export async function findByManageToken(
  token: string,
): Promise<ManagedBooking | null> {
  const result = await pool.query<ManagedRow>(
    `SELECT ${MANAGED_COLUMNS} FROM bookings b ${MANAGED_JOINS}
     WHERE b.manage_token_hash = $1
       AND b.starts_at > now() - make_interval(days => $3)`,
    [hashToken(token), CANCEL_NOTICE_HOURS, MANAGE_LINK_DAYS_AFTER_START],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  if (!row.started) return { ...row, started: false };
  // Name every field: spreading the row would send the visit too, and the
  // type wouldn't complain.
  return {
    started: true,
    businessName: row.businessName,
    contactPhone: row.contactPhone,
    contactEmail: row.contactEmail,
    bookingSlug: row.bookingSlug,
    status: row.status,
  };
}

export type ManageCancelResult =
  | { status: 'cancelled'; booking: ManagedBooking }
  | { status: 'tooLate' }
  | { status: 'notFound' };

// Cancels the booking behind a cancel link, while more than
// CANCEL_NOTICE_HOURS are left. The database's clock decides, like every
// other time rule here.
//
// The cancel is one UPDATE, so PostgreSQL locks the row: two cancels, or a
// customer's and a staff one, run one after the other and both succeed.
// Only when it changes nothing do we read the booking to pick the answer.
// The read never writes and a start never changes, so the only thing that
// can happen in between is a staff cancel, and then "cancelled" is true.
export async function cancelByManageToken(
  token: string,
): Promise<ManageCancelResult> {
  // Only an upcoming booking can match, so started is false in these rows.
  const result = await pool.query<ManagedRow & { started: false }>(
    `WITH b AS (
       UPDATE bookings SET status = 'cancelled'
       WHERE manage_token_hash = $1 AND visit = 'expected'
         AND starts_at > now() + make_interval(hours => $2)
       RETURNING org_id, resource_id, service_id, starts_at, ends_at, status
     )
     SELECT ${MANAGED_COLUMNS} FROM b ${MANAGED_JOINS}`,
    [hashToken(token), CANCEL_NOTICE_HOURS],
  );
  if (result.rows[0] !== undefined) {
    return { status: 'cancelled', booking: result.rows[0] };
  }
  const booking = await findByManageToken(token);
  if (booking === null) return { status: 'notFound' };
  if (booking.status === 'cancelled') return { status: 'cancelled', booking };
  return { status: 'tooLate' };
}
