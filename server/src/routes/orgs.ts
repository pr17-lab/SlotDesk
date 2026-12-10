import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  createOrganizationWithOwner,
  getOrganization,
  listOrganizationsForUser,
  updateOrganization,
} from '../data/organizations.js';
import { notFoundHandler, sendValidationError } from '../middleware/errors.js';
import { requireMembership } from '../middleware/membership.js';
import { requireTrustedOrigin } from '../middleware/origin.js';
import { requireOwner } from '../middleware/role.js';
import { requireSession } from '../middleware/session.js';
import { phoneSchema } from '../phone.js';
import { bookingsRouter, customerEmailSchema, nameSchema } from './bookings.js';
import { orgInvitationsRouter } from './invitations.js';
import { membersRouter } from './members.js';
import { patientsRouter } from './patients.js';
import { bookingSlugSchema } from './public.js';
import { resourcesRouter } from './resources.js';
import { sampleDataRouter } from './sample-data.js';
import { servicesRouter } from './services.js';

const createOrgSchema = z.object({ name: nameSchema });

// Each key is optional and a key left out stays as it is. null turns the
// booking page off, or clears a contact detail. Strict, so nothing else can
// be changed through this route yet.
const updateOrgSchema = z
  .strictObject({
    bookingSlug: bookingSlugSchema.nullable().optional(),
    contactPhone: phoneSchema.nullable().optional(),
    contactEmail: customerEmailSchema.nullable().optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    message: 'Send at least one thing to change',
  });

export const orgsRouter = Router();
orgsRouter.use(requireTrustedOrigin, requireSession);

orgsRouter.post('/', async (req: Request, res: Response): Promise<void> => {
  // safeParse, because a missing body must be a 400, not a 500.
  const parsed = createOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error);
    return;
  }
  const org = await createOrganizationWithOwner(
    res.locals.userId,
    parsed.data.name,
  );
  res.status(201).json(org);
});

orgsRouter.get('/', async (_req: Request, res: Response): Promise<void> => {
  // shortcut: no pagination on GET /api/orgs, add it if a user can belong to many organizations
  const orgs = await listOrganizationsForUser(res.locals.userId);
  res.status(200).json(orgs);
});

// mergeParams, because requireMembership reads :orgId from the parent's
// mount path.
const orgRouter = Router({ mergeParams: true });
orgRouter.use(requireMembership);
orgRouter.use('/members', membersRouter);
orgRouter.use('/invitations', orgInvitationsRouter);
orgRouter.use('/resources', resourcesRouter);
orgRouter.use('/services', servicesRouter);
orgRouter.use('/bookings', bookingsRouter);
orgRouter.use('/patients', patientsRouter);
orgRouter.use('/sample-data', sampleDataRouter);

orgRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  // The organization comes from the membership check, never the params or
  // the body.
  const { orgId, role } = res.locals.membership;
  const org = await getOrganization(orgId);
  if (org === null) {
    notFoundHandler(req, res);
    return;
  }
  res.status(200).json({ ...org, role });
});

// Only the owner turns online booking on or off, changes the link, or edits
// the contact details. The data layer enforces that a page that is on has a
// phone; the 400 here names the field so the form can show it.
orgRouter.patch(
  '/',
  requireOwner,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = updateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const { orgId, role } = res.locals.membership;
    const result = await updateOrganization(orgId, parsed.data);
    if (result.status === 'notFound') {
      notFoundHandler(req, res);
      return;
    }
    if (result.status === 'needsPhone' || result.status === 'pageIsOn') {
      res.status(400).json({
        error: 'Bad Request',
        details: [
          {
            path: 'contactPhone',
            message:
              result.status === 'needsPhone'
                ? 'Add a phone number before turning online booking on'
                : 'Turn the booking page off before removing the phone number',
          },
        ],
      });
      return;
    }
    res.status(200).json({ ...result.organization, role });
  },
);

orgsRouter.use('/:orgId', orgRouter);
