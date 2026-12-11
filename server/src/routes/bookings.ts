import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { localDaysToUtcRange } from '../availability.js';
import {
  cancelBooking,
  createBooking,
  createWalkIn,
  getBooking,
  listBookings,
  setVisit,
} from '../data/bookings.js';
import { getResource } from '../data/resources.js';
import { isValidId } from '../ids.js';
import { notFoundHandler, sendValidationError } from '../middleware/errors.js';
import { phoneSchema } from '../phone.js';
import { ARRIVED_EARLY_MINUTES, VISITS, type Visit } from '../visit.js';
import { localDate, withDateRangeRules } from './date-range.js';

// Body IDs get the same check as URL IDs, but a bad one is a 400 here
// because it's input, not a path.
const idSchema = z.string().refine(isValidId, { message: 'Not a valid id' });

// An exact instant with an offset or Z, like 2099-01-05T09:00:00+05:30. A
// time with no offset doesn't pin down an instant, so we refuse it.
//
// Years are kept to 2000-2099, like availability dates: a booking late on
// 9999-12-31 would end in year 10000, which PostgreSQL refuses. `abort: true`
// makes the format check run first, so slicing the year is safe.
const startsAtSchema = z.iso
  .datetime({ offset: true, abort: true })
  .refine(
    (value) => value.slice(0, 4) >= '2000' && value.slice(0, 4) <= '2099',
    { message: 'Year must be between 2000 and 2099' },
  );

// Every name a person types (business, room, service, invite label,
// customer) follows one rule, with our own words for what a person can fix.
export const nameSchema = z
  .string({ error: 'Enter a name' })
  .trim()
  .min(1, { error: 'Enter a name' })
  .max(100, { error: 'This name is too long. Use at most 100 characters.' });

// Trim first, then check: z.email().trim() would check the format before
// trimming and refuse " guest@example.com ". 254 is the longest address
// email allows. A business's contact email is checked the same way.
const EMAIL_MESSAGE = 'Enter an email address, like name@example.com';
export const customerEmailSchema = z
  .string({ error: EMAIL_MESSAGE })
  .trim()
  .pipe(
    z.email({ error: EMAIL_MESSAGE }).max(254, {
      error: 'This email is too long. Use at most 254 characters.',
    }),
  );

// Strict, so a misspelt key is a 400. The organization never comes from the
// body. The public page takes the same fields.
export const createBookingSchema = z.strictObject({
  resourceId: idSchema,
  serviceId: idSchema,
  startsAt: startsAtSchema,
  customerName: nameSchema,
  customerPhone: phoneSchema,
  // Left out or null means the customer gave no email.
  customerEmail: customerEmailSchema.nullable().optional(),
});

// A walk-in names no start (the server picks it) and takes no email.
const walkInSchema = createBookingSchema.omit({
  startsAt: true,
  customerEmail: true,
});

const NO_FREE_TIME = `No free time in the next ${ARRIVED_EARLY_MINUTES / 60} hours`;

// resourceId is required because from and to are local dates in that
// resource's time zone. The date rules are shared with availability.
const listBookingsQuerySchema = withDateRangeRules(
  z.strictObject({
    resourceId: idSchema,
    from: localDate,
    to: localDate,
  }),
);

// The Idempotency-Key header, written as the IETF draft writes it: one
// quoted string. Ours must be a UUID. undefined means no header, which is
// fine; null means a header we can't use.
export function readIdempotencyKey(req: Request): string | undefined | null {
  const header = req.get('Idempotency-Key');
  if (header === undefined) return undefined;
  const inside = /^"(.*)"$/.exec(header)?.[1];
  return inside !== undefined && z.uuid().safeParse(inside).success
    ? inside
    : null;
}

export function sendBadIdempotencyKey(res: Response): void {
  res.status(400).json({
    error: 'Bad Request',
    details: [{ path: 'Idempotency-Key', message: 'Must be a quoted UUID' }],
  });
}

// The key was used for a booking with other details. We don't say which.
export function sendKeyReused(res: Response): void {
  res.status(422).json({ error: 'Idempotency key reused' });
}

// Shaped like a validation error, with its own message so a client can tell
// it apart from a malformed start.
export function sendNotOffered(res: Response): void {
  res.status(400).json({
    error: 'Bad Request',
    details: [{ path: 'startsAt', message: 'This start time is not offered' }],
  });
}

// No mergeParams: the organization comes from res.locals.membership.
export const bookingsRouter = Router();

// Owner and staff can both book; staff run the front desk.
bookingsRouter.post('/', async (req: Request, res: Response): Promise<void> => {
  // safeParse, because a missing body must be a 400, not a 500.
  const parsed = createBookingSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error);
    return;
  }
  const idempotencyKey = readIdempotencyKey(req);
  if (idempotencyKey === null) {
    sendBadIdempotencyKey(res);
    return;
  }
  const result = await createBooking(
    res.locals.membership.orgId,
    { ...parsed.data, idempotencyKey },
    new Date(),
  );
  if (result.status === 'notFound') {
    // Same 404 whether it doesn't exist or belongs to another organization.
    notFoundHandler(req, res);
    return;
  }
  if (result.status === 'notOffered') {
    sendNotOffered(res);
    return;
  }
  if (result.status === 'capReached') {
    // The cap is only for online bookings, which never come through here.
    throw new Error('Daily cap applied to a staff booking');
  }
  if (result.status === 'keyReused') {
    sendKeyReused(res);
    return;
  }
  res.status(201).json(result.booking);
});

// A patient at the desk with no appointment: books the doctor's earliest free
// start from now and marks the visit arrived, all in one transaction. Owner
// and staff both. The route is declared before the /:bookingId ones, though
// none of those match a path with a different shape.
bookingsRouter.post(
  '/walk-in',
  async (req: Request, res: Response): Promise<void> => {
    const parsed = walkInSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const result = await createWalkIn(res.locals.membership.orgId, parsed.data);
    if (result.status === 'notFound') {
      notFoundHandler(req, res);
      return;
    }
    if (result.status === 'noFreeTime') {
      res.status(409).json({ error: NO_FREE_TIME });
      return;
    }
    res.status(201).json(result.booking);
  },
);

// A resource's bookings that start on the local dates `from` to `to`,
// confirmed and cancelled, oldest first.
bookingsRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  // shortcut: no pagination on the booking list; the 14-day limit keeps it small, add pagination if a resource can have hundreds of bookings in two weeks
  const parsed = listBookingsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error);
    return;
  }
  const { resourceId, from, to } = parsed.data;
  const orgId = res.locals.membership.orgId;

  // This lookup keeps other organizations out (it filters on org_id) and
  // gives us the time zone.
  const resource = await getResource(orgId, resourceId);
  if (resource === null) {
    notFoundHandler(req, res);
    return;
  }
  const range = localDaysToUtcRange(from, to, resource.timeZone);
  const bookings = await listBookings(
    orgId,
    resourceId,
    range.start,
    range.end,
  );
  res.status(200).json(bookings);
});

// One booking. Bad, unknown and other-organization IDs all get the same 404.
bookingsRouter.get(
  '/:bookingId',
  async (req: Request, res: Response): Promise<void> => {
    const bookingId = req.params.bookingId;
    // No point querying for a malformed ID.
    if (!isValidId(bookingId)) {
      notFoundHandler(req, res);
      return;
    }
    const booking = await getBooking(res.locals.membership.orgId, bookingId);
    if (booking === null) {
      notFoundHandler(req, res);
      return;
    }
    res.status(200).json(booking);
  },
);

// Cancels a booking and returns it. POST, not DELETE, because the row stays
// (it's still listed, as cancelled). Cancelling twice is fine. There's no
// un-cancel; just book the slot again.
bookingsRouter.post(
  '/:bookingId/cancel',
  async (req: Request, res: Response): Promise<void> => {
    const bookingId = req.params.bookingId;
    if (!isValidId(bookingId)) {
      notFoundHandler(req, res);
      return;
    }
    const result = await cancelBooking(res.locals.membership.orgId, bookingId);
    if (result.status === 'notFound') {
      notFoundHandler(req, res);
      return;
    }
    if (result.status === 'visitMarked') {
      res.status(409).json({ error: 'Undo the visit first' });
      return;
    }
    res.status(200).json(result.booking);
  },
);

// Strict, so a misspelt key is a 400.
const setVisitSchema = z.strictObject({ visit: z.enum(VISITS) });

// Our words for each refusal; the status is always 409.
const VISIT_REFUSALS: Record<
  'cancelled' | 'tooEarlyArrived' | 'tooEarlyNoShow' | 'notAllowed',
  string
> = {
  cancelled: 'This booking is cancelled',
  tooEarlyArrived: 'Too early to mark arrived',
  tooEarlyNoShow: 'Too early to mark no-show',
  notAllowed: 'Not possible from the current state. Undo the last change first',
};

// Marks what happened at a visit: arrived, done, no-show, or back to
// expected (undo). Owner and staff both; patients never see it. Setting the
// state it already has is fine (200), so a double press is safe.
bookingsRouter.put(
  '/:bookingId/visit',
  async (req: Request, res: Response): Promise<void> => {
    const bookingId = req.params.bookingId;
    if (!isValidId(bookingId)) {
      notFoundHandler(req, res);
      return;
    }
    const parsed = setVisitSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const target: Visit = parsed.data.visit;
    const result = await setVisit(
      res.locals.membership.orgId,
      bookingId,
      target,
    );
    if (result.status === 'notFound') {
      notFoundHandler(req, res);
      return;
    }
    if (result.status === 'refused') {
      res.status(409).json({ error: VISIT_REFUSALS[result.reason] });
      return;
    }
    res.status(200).json(result.booking);
  },
);
