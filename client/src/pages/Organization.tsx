import {
  useLoaderData,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import {
  api,
  ApiError,
  errorToData,
  pathParam,
  type Booking,
  type Invitation,
  type Member,
  type Org,
  type Service,
} from '../api';
import { Page } from '../Page';
import { requireUser } from '../session';
import { localDate, localTime, zoneName } from '../time';
import { Breadcrumb, SecondaryLink, Section } from '../ui';
import { BookingPage } from './OrganizationBookingPage';
import { Checklist } from './OrganizationChecklist';
import { Services } from './OrganizationServices';
import { Team } from './OrganizationTeam';
import { Today } from './OrganizationToday';

export type WorkingWindow = {
  weekday: number;
  startMinute: number;
  endMinute: number;
};

// A room or staff member, with its hours and the bookings of its own today.
export type Room = {
  id: string;
  name: string;
  timeZone: string;
  windows: WorkingWindow[];
  bookings: Booking[];
  // Today is one of the room's closed days.
  closedToday: boolean;
};

type Resource = { id: string; name: string; timeZone: string };

export async function organizationLoader({ params }: LoaderFunctionArgs) {
  await requireUser();
  const orgId = pathParam(params, 'orgId');
  // The clock is read once, so every part of the page agrees on "now".
  const now = Date.now();
  const [org, resources, services] = await Promise.all([
    api<Org>(`/orgs/${orgId}`),
    api<Resource[]>(`/orgs/${orgId}/resources`),
    api<Service[]>(`/orgs/${orgId}/services`),
  ]);

  // Each room's hours and its bookings for today, where "today" is the date
  // in that room's own time zone.
  const rooms: Room[] = await Promise.all(
    resources.map(async (resource) => {
      const today = localDate(new Date(now), resource.timeZone);
      const [hours, closed, bookings] = await Promise.all([
        api<{ windows: WorkingWindow[] }>(
          `/orgs/${orgId}/resources/${resource.id}/working-hours`,
        ),
        api<{ closedDays: string[] }>(
          `/orgs/${orgId}/resources/${resource.id}/closed-days`,
        ),
        api<Booking[]>(
          `/orgs/${orgId}/bookings?` +
            new URLSearchParams({
              resourceId: resource.id,
              from: today,
              to: today,
            }),
        ),
      ]);
      return {
        ...resource,
        windows: hours.windows,
        closedToday: closed.closedDays.includes(today),
        bookings,
      };
    }),
  );

  // Only the owner sees the Team section, so only the owner loads its lists.
  const team =
    org.role === 'owner'
      ? await Promise.all([
          api<Member[]>(`/orgs/${orgId}/members`),
          api<Invitation[]>(`/orgs/${orgId}/invitations`),
        ])
      : null;
  return {
    now,
    org,
    rooms,
    services,
    team: team && { members: team[0], invitations: team[1] },
  };
}

const DURATION_ERROR = 'Duration must be 5 to 480 minutes, in steps of 5';

// The length a service form picked: a chip, or the typed minutes for Other.
// null when it is not 5 to 480 in steps of 5. Checked here so the person gets
// a clear message before any request.
function durationFrom(form: FormData) {
  const length = String(form.get('length'));
  const text = String(
    length === 'other' ? form.get('otherMinutes') : length,
  ).trim();
  const minutes = Number(text);
  const valid =
    /^\d+$/.test(text) && minutes >= 5 && minutes <= 480 && minutes % 5 === 0;
  return valid ? minutes : null;
}

// A blank field means "none": the server clears the detail, or says a phone
// is needed.
const blankToNull = (value: FormDataEntryValue | null) =>
  String(value ?? '').trim() || null;

const contactFrom = (form: FormData) => ({
  contactPhone: blankToNull(form.get('contactPhone')),
  contactEmail: blankToNull(form.get('contactEmail')),
});

const TOO_MANY_INVITES =
  'You have 20 invites waiting. Cancel one to make another.';

// What the server says when a walk-in finds no start within 2 hours.
const NO_FREE_TIME = 'No free time in the next 2 hours';

// The server picks the time; the notice reads it back.
async function bookWalkIn(orgId: string, form: FormData) {
  const doctor = String(form.get('doctorName'));
  try {
    const created = await api<Booking>(`/orgs/${orgId}/bookings/walk-in`, {
      method: 'POST',
      body: {
        resourceId: String(form.get('resourceId')),
        serviceId: String(form.get('serviceId')),
        customerName: String(form.get('customerName')),
        customerPhone: String(form.get('customerPhone')),
      },
    });
    const time = localTime(created.startsAt, String(form.get('timeZone')));
    return { notice: `Walk-in booked: ${created.customerName}, ${time}` };
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      return {
        error:
          error.serverError === NO_FREE_TIME
            ? `${doctor} has no free time in the next 2 hours`
            : 'That time was just taken. Try again.',
      };
    }
    if (error instanceof ApiError && error.status === 404) {
      return { error: 'That doctor or service is no longer there' };
    }
    return errorToData(error);
  }
}

// One action for the page's forms; each says which with `intent`.
export async function organizationAction({
  request,
  params,
}: ActionFunctionArgs) {
  const orgId = pathParam(params, 'orgId');
  const form = await request.formData();
  const intent = form.get('intent');
  const name = String(form.get('name')).trim();

  if (intent === 'walk-in') return bookWalkIn(orgId, form);

  try {
    if (intent === 'add-resource') {
      const timeZone = String(form.get('timeZone'));
      await api(`/orgs/${orgId}/resources`, {
        method: 'POST',
        body: { name, timeZone },
      });
      return { notice: 'Doctor added' };
    }

    if (intent === 'add-service' || intent === 'edit-service') {
      const durationMinutes = durationFrom(form);
      if (durationMinutes === null) return { error: DURATION_ERROR };
      if (intent === 'add-service') {
        await api(`/orgs/${orgId}/services`, {
          method: 'POST',
          body: { name, durationMinutes },
        });
        return { notice: 'Service added' };
      }
      await api(`/orgs/${orgId}/services/${String(form.get('id'))}`, {
        method: 'PATCH',
        body: { name, durationMinutes },
      });
      return { notice: 'Service saved' };
    }

    // The server trims and lowercases the address; null turns the page off.
    // Turning on also saves the contact details typed beside the address.
    if (
      intent === 'booking-on' ||
      intent === 'booking-address' ||
      intent === 'booking-off'
    ) {
      const bookingSlug =
        intent === 'booking-off' ? null : String(form.get('bookingSlug'));
      await api(`/orgs/${orgId}`, {
        method: 'PATCH',
        body: {
          bookingSlug,
          ...(intent === 'booking-on' ? contactFrom(form) : {}),
        },
      });
      const notices = {
        'booking-on': 'Booking page turned on',
        'booking-address': 'Booking page address saved',
        'booking-off': 'Booking page turned off',
      };
      return { notice: notices[intent] };
    }

    if (intent === 'contact-details') {
      await api(`/orgs/${orgId}`, { method: 'PATCH', body: contactFrom(form) });
      return { notice: 'Contact details saved' };
    }

    if (intent === 'invite') {
      const created = await api<{ token: string }>(
        `/orgs/${orgId}/invitations`,
        { method: 'POST', body: { label: String(form.get('label')) } },
      );
      return { notice: 'Invite link ready', token: created.token };
    }

    // A new link for a waiting invite: make the new one first, then cancel
    // the old one, so there is never a moment without a working link.
    if (intent === 'renew-invite') {
      const created = await api<{ token: string }>(
        `/orgs/${orgId}/invitations`,
        { method: 'POST', body: { label: String(form.get('label')) } },
      );
      try {
        await api(`/orgs/${orgId}/invitations/${String(form.get('id'))}`, {
          method: 'DELETE',
        });
      } catch (error) {
        // 404: already gone, which is what we wanted.
        if (!(error instanceof ApiError)) throw error;
        if (error.status !== 404) {
          return {
            notice: 'Invite link ready',
            token: created.token,
            warning:
              "The new link works, but the old one couldn't be cancelled. Cancel it from the list.",
          };
        }
      }
      return { notice: 'Invite link ready', token: created.token };
    }

    if (intent === 'cancel-invite') {
      await api(`/orgs/${orgId}/invitations/${String(form.get('id'))}`, {
        method: 'DELETE',
      });
      return { notice: 'Invite cancelled' };
    }

    // The server says why a move is refused ("Too early to mark arrived").
    if (intent === 'set-visit') {
      await api(
        `/orgs/${orgId}/bookings/${String(form.get('bookingId'))}/visit`,
        { method: 'PUT', body: { visit: String(form.get('visit')) } },
      );
      return null;
    }

    if (intent === 'remove-member') {
      await api(`/orgs/${orgId}/members/${String(form.get('userId'))}`, {
        method: 'DELETE',
      });
      return { notice: 'Removed' };
    }
  } catch (error) {
    if (
      (intent === 'invite' || intent === 'renew-invite') &&
      error instanceof ApiError &&
      error.status === 409
    ) {
      return { error: TOO_MANY_INVITES };
    }
    // Already gone (cancelled or removed elsewhere): the lists just reload.
    if (
      (intent === 'cancel-invite' || intent === 'remove-member') &&
      error instanceof ApiError &&
      error.status === 404
    ) {
      return null;
    }
    if (intent === 'set-visit' && error instanceof ApiError) {
      if (error.status === 409) {
        return { error: error.serverError ?? error.message };
      }
      if (error.status === 404) {
        return { error: 'That booking is no longer there' };
      }
    }
    if (
      (intent === 'booking-on' || intent === 'booking-address') &&
      error instanceof ApiError &&
      error.status === 409
    ) {
      return { error: 'That address is taken. Try another.' };
    }
    return errorToData(error);
  }
  return { error: 'Something went wrong' };
}

// "Owner · India Standard Time · Online booking is on". The zone is the
// rooms' own; with no rooms there is none to name.
function statusLine(org: Org, rooms: Room[]) {
  const zones = [...new Set(rooms.map((room) => room.timeZone))];
  const [only] = zones;
  const zone = !only
    ? null
    : zones.length === 1
      ? zoneName(only)
      : `Doctors in ${zones.length} time zones`;
  return [
    org.role === 'owner' ? 'Owner' : 'Staff',
    zone,
    `Online booking is ${org.bookingSlug ? 'on' : 'off'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Organization() {
  const { now, org, rooms, services, team } =
    useLoaderData<typeof organizationLoader>();
  const isOwner = org.role === 'owner';
  // The owner is guided until there is a room with hours and a service. After
  // that the checklist never comes back, whatever is added later.
  const setUp =
    rooms.some((room) => room.windows.length > 0) && services.length > 0;
  const showChecklist = isOwner && !setUp;

  return (
    <Page title={org.name} wide>
      <Breadcrumb
        items={[{ label: 'Your clinics', to: '/' }, { label: org.name }]}
      />
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{org.name}</h1>
      <p className="text-muted-foreground mt-1">{statusLine(org, rooms)}</p>

      {showChecklist && (
        <Checklist org={org} rooms={rooms} services={services} />
      )}
      {/* While the checklist shows, a section with nothing in it stays hidden. */}
      {(rooms.length > 0 || !showChecklist) && (
        <Today
          orgId={org.id}
          rooms={rooms}
          services={services}
          now={now}
          isOwner={isOwner}
          solidLink={!showChecklist}
        />
      )}
      {(services.length > 0 || !showChecklist) && (
        <Services services={services} isOwner={isOwner} />
      )}
      {!showChecklist && (
        <Section
          title="Patients"
          action={
            <SecondaryLink to={`/orgs/${org.id}/patients`} small>
              Look up a patient
            </SecondaryLink>
          }
        >
          <p className="text-muted-foreground mt-4">
            Find a patient by phone number and see their past bookings.
          </p>
        </Section>
      )}
      {(org.bookingSlug || (isOwner && !showChecklist)) && (
        <BookingPage org={org} isOwner={isOwner} />
      )}
      {team && (
        <Team members={team.members} invitations={team.invitations} now={now} />
      )}
    </Page>
  );
}
