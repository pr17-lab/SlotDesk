import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { lookupPatient } from '../data/patients.js';
import { notFoundHandler, sendValidationError } from '../middleware/errors.js';
import { phoneSchema } from '../phone.js';

// Strict, so a misspelt key is a 400.
const lookupSchema = z.strictObject({ phone: phoneSchema });

// No mergeParams: the organization comes from res.locals.membership.
export const patientsRouter = Router();

// What this business knows about one phone number: the names booked under it
// and its bookings, newest first. Owner and staff both. A POST with the
// number in the body, not a GET with it in the address, so it stays out of
// URLs, browser history and logs. It changes nothing, so the write limit
// skips it (see skipWriteLimit).
patientsRouter.post(
  '/lookup',
  async (req: Request, res: Response): Promise<void> => {
    const parsed = lookupSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const patient = await lookupPatient(
      res.locals.membership.orgId,
      parsed.data.phone,
    );
    if (patient === null) {
      notFoundHandler(req, res);
      return;
    }
    res.status(200).json(patient);
  },
);
