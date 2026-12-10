import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { Button } from '@/components/ui/button';
import {
  api,
  errorToData,
  lookupPatient,
  pathParam,
  type Org,
  type PatientBooking,
} from '../api';
import { Page } from '../Page';
import { requireUser } from '../session';
import { dayLabel, localDate, localTime, zoneAbbreviation } from '../time';
import { Badge, Breadcrumb, Card, FormMessage, TextField } from '../ui';
import { VisitBadge } from './VisitControls';

type Resource = { id: string; name: string; timeZone: string };

export async function patientsLoader({ params }: LoaderFunctionArgs) {
  await requireUser();
  const orgId = pathParam(params, 'orgId');
  const [org, resources] = await Promise.all([
    api<Org>(`/orgs/${orgId}`),
    api<Resource[]>(`/orgs/${orgId}/resources`),
  ]);
  // Each booking is shown in its own room's zone.
  const zones: Record<string, string> = {};
  for (const resource of resources) zones[resource.id] = resource.timeZone;
  return { org, zones };
}

// A form post, not a link with the number in it, so the number stays out of
// the address bar and the browser history.
export async function patientsAction({ params, request }: ActionFunctionArgs) {
  await requireUser();
  const orgId = pathParam(params, 'orgId');
  const phone = String((await request.formData()).get('phone') ?? '').trim();
  try {
    const patient = await lookupPatient(orgId, phone);
    return patient ? { phone, patient } : { phone, notFound: true as const };
  } catch (error) {
    return errorToData(error);
  }
}

function History({
  bookings,
  zones,
}: {
  bookings: PatientBooking[];
  zones: Record<string, string>;
}) {
  return (
    <ul className="mt-4">
      {bookings.map((booking) => {
        const zone = zones[booking.resourceId] ?? 'UTC';
        const date = localDate(booking.startsAt, zone);
        return (
          <li
            key={booking.id}
            className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-3 first:border-t-0"
          >
            <div>
              <p className="font-medium">
                {`${dayLabel(date)} ${date.slice(0, 4)}, ${localTime(booking.startsAt, zone)} ${zoneAbbreviation(booking.startsAt, zone)}`}
              </p>
              <p className="text-muted-foreground text-sm">
                {`${booking.serviceName} · ${booking.resourceName} · ${booking.customerName}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {booking.status === 'cancelled' ? (
                <Badge>Cancelled</Badge>
              ) : (
                <VisitBadge visit={booking.visit} />
              )}
              {booking.source === 'public' && <Badge>Online</Badge>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function Patients() {
  const { org, zones } = useLoaderData<typeof patientsLoader>();
  const data = useActionData<typeof patientsAction>();
  const looking = useNavigation().state !== 'idle';
  // The action's answers are written out as variants; this reads them flat.
  const result = data && 'phone' in data ? data : undefined;
  const patient = result?.patient;

  return (
    <Page title="Patients">
      <Breadcrumb
        items={[
          { label: 'Your businesses', to: '/' },
          { label: org.name, to: `/orgs/${org.id}` },
          { label: 'Patients' },
        ]}
      />
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">Patients</h1>
      <p className="text-muted-foreground mt-1">
        Find a patient by phone number and see their past bookings here.
      </p>

      <Form method="post" className="mt-6 max-w-sm space-y-4">
        <TextField
          label="Phone number"
          name="phone"
          type="tel"
          required
          maxLength={20}
          hint="10-digit mobile number"
        />
        <FormMessage result={data && 'error' in data ? data : undefined} />
        <Button type="submit" disabled={looking}>
          {looking ? 'Looking…' : 'Look up'}
        </Button>
      </Form>

      {result?.notFound && (
        <p role="status" className="mt-6">
          No bookings found for this number.
        </p>
      )}

      {result && patient && (
        <div className="mt-6" role="status">
          <Card title={`Bookings for ${result.phone}`}>
            <p className="mt-2">
              {[
                patient.names.join(', '),
                plural(patient.total, 'booking', 'bookings'),
                plural(patient.done, 'visit', 'visits'),
                plural(patient.noShow, 'no-show', 'no-shows'),
              ].join(' · ')}
            </p>
            {patient.names.length > 1 && (
              <p className="text-muted-foreground mt-1 text-sm">
                {`${patient.names.length} names are booked under this number. It may be shared by a family.`}
              </p>
            )}
            {patient.truncated && (
              <p className="text-muted-foreground mt-1 text-sm">
                {`Showing the latest ${patient.bookings.length} of ${patient.total}.`}
              </p>
            )}
            <History bookings={patient.bookings} zones={zones} />
          </Card>
        </div>
      )}
    </Page>
  );
}
