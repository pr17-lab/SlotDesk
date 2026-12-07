import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { addDays, daysInRange, localToday } from '../availability.js';
import {
  closeDays,
  listClosedDaysFrom,
  reopenDay,
} from '../data/closed-days.js';
import { getResource } from '../data/resources.js';
import { isValidId } from '../ids.js';
import { notFoundHandler, sendValidationError } from '../middleware/errors.js';
import { localDate } from './date-range.js';

// One close covers at most this many days, and none further ahead than this
// many days from today (on the room's calendar). That keeps the list of
// upcoming closed days small, so GET needs no paging.
const MAX_CLOSE_DAYS = 31;
const MAX_DAYS_AHEAD = 365;

// Strict, so a misspelt key is a 400 instead of being quietly dropped.
const closeSchema = z
  .strictObject({ from: localDate, to: localDate })
  .refine((body) => body.from <= body.to, {
    message: 'from must not be after to',
    path: ['to'],
  })
  .refine((body) => daysInRange(body.from, body.to) <= MAX_CLOSE_DAYS, {
    message: `The range must be at most ${MAX_CLOSE_DAYS} days`,
    path: ['to'],
  });

// The dates that depend on today are checked once the room's time zone is
// known. Same body as sendValidationError sends.
function sendLimitError(res: Response, path: string, message: string): void {
  res.status(400).json({ error: 'Bad Request', details: [{ path, message }] });
}

// mergeParams, because :resourceId is in the mount path in resources.ts.
// The organization still comes only from res.locals.membership. No
// requireOwner: owner and staff can close and reopen days, like they can
// book and cancel. Only the weekly hours stay owner-only.
export const closedDaysRouter = Router({ mergeParams: true });

closedDaysRouter.get(
  '/',
  async (req: Request, res: Response): Promise<void> => {
    const resourceId = req.params.resourceId;
    if (!isValidId(resourceId)) {
      notFoundHandler(req, res);
      return;
    }
    const orgId = res.locals.membership.orgId;
    const resource = await getResource(orgId, resourceId);
    if (resource === null) {
      notFoundHandler(req, res);
      return;
    }
    const today = localToday(resource.timeZone, new Date());
    const closedDays = await listClosedDaysFrom(orgId, resourceId, today);
    res.status(200).json({ closedDays });
  },
);

closedDaysRouter.post(
  '/',
  async (req: Request, res: Response): Promise<void> => {
    const resourceId = req.params.resourceId;
    if (!isValidId(resourceId)) {
      notFoundHandler(req, res);
      return;
    }
    // safeParse, because a missing body must be a 400, not a 500.
    const parsed = closeSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const orgId = res.locals.membership.orgId;
    const resource = await getResource(orgId, resourceId);
    if (resource === null) {
      notFoundHandler(req, res);
      return;
    }
    const { from, to } = parsed.data;
    const today = localToday(resource.timeZone, new Date());
    if (from < today) {
      sendLimitError(res, 'from', 'from must not be before today');
      return;
    }
    if (to > addDays(today, MAX_DAYS_AHEAD)) {
      sendLimitError(
        res,
        'to',
        `to must be at most ${MAX_DAYS_AHEAD} days from today`,
      );
      return;
    }
    const days = await closeDays(
      orgId,
      resourceId,
      resource.timeZone,
      from,
      to,
    );
    if (days === null) {
      notFoundHandler(req, res);
      return;
    }
    res.status(200).json({ days });
  },
);

// Any date can be reopened, past ones included. Reopening a date that isn't
// closed is a 204 too, so a retry is safe.
closedDaysRouter.delete(
  '/:date',
  async (req: Request, res: Response): Promise<void> => {
    const resourceId = req.params.resourceId;
    if (!isValidId(resourceId)) {
      notFoundHandler(req, res);
      return;
    }
    const parsed = localDate.safeParse(req.params.date);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const orgId = res.locals.membership.orgId;
    const resource = await getResource(orgId, resourceId);
    if (resource === null) {
      notFoundHandler(req, res);
      return;
    }
    await reopenDay(orgId, resourceId, parsed.data);
    res.status(204).end();
  },
);
