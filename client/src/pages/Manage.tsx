import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Button, buttonVariants } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { api, ApiError } from '../api';
import { Page } from '../Page';
import { dayLabel, localDate, localTime, zoneAbbreviation } from '../time';
import {
  Card,
  ContactLines,
  FormMessage,
  Modal,
  SecondaryButton,
  Section,
} from '../ui';

// /manage#<secret>: the customer's cancel link. No account and no session.
// The secret stays in the address, because the link is meant to be saved
// and opened again; it never goes to the server except in a request body.

// Once the booking has started, the server sends nothing about the visit.
type Managed = {
  businessName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  bookingSlug: string | null;
  status: 'confirmed' | 'cancelled';
} & (
  | {
      started: false;
      serviceName: string;
      resourceName: string;
      startsAt: string;
      endsAt: string;
      timeZone: string;
      cancelBefore: string;
    }
  | { started: true }
);

type View =
  | { kind: 'loading' }
  | { kind: 'broken' }
  | { kind: 'failed'; message: string }
  | { kind: 'shown'; booking: Managed };

const ask = (action: 'lookup' | 'cancel', token: string) =>
  api<Managed>(`/manage/${action}`, { method: 'POST', body: { token } });

export function Manage() {
  const { hash } = useLocation();
  // A new secret in the address starts over.
  return <ManageLink key={hash} token={hash.slice(1)} />;
}

function ManageLink({ token }: { token: string }) {
  const [view, setView] = useState<View>(
    token ? { kind: 'loading' } : { kind: 'broken' },
  );

  useEffect(() => {
    if (!token) return;
    let stopped = false;
    ask('lookup', token).then(
      (booking) => {
        if (!stopped) setView({ kind: 'shown', booking });
      },
      (error: unknown) => {
        if (stopped) return;
        // Unknown, broken and long past all get the same 404.
        if (error instanceof ApiError && error.status === 404) {
          setView({ kind: 'broken' });
        } else {
          setView({
            kind: 'failed',
            message:
              error instanceof ApiError
                ? error.message
                : 'Something went wrong',
          });
        }
      },
    );
    return () => {
      stopped = true;
    };
  }, [token]);

  if (view.kind === 'loading') {
    return (
      <Page title="Your booking">
        <p role="status" className="text-muted-foreground">
          Loading your booking…
        </p>
      </Page>
    );
  }
  if (view.kind === 'broken') {
    return (
      <Page title="This link doesn't work">
        <Card title="This link doesn't work">
          <p className="mt-2">
            To change or cancel a booking, contact the business.
          </p>
        </Card>
      </Page>
    );
  }
  if (view.kind === 'failed') {
    return (
      <Page title="Your booking couldn't be loaded">
        <Card title="Your booking couldn't be loaded">
          <p className="text-destructive mt-2">{view.message}</p>
        </Card>
      </Page>
    );
  }
  return <ManagedBooking token={token} initial={view.booking} />;
}

const when = (instant: string, timeZone: string) =>
  `${dayLabel(localDate(instant, timeZone))}, ${localTime(instant, timeZone)} ${zoneAbbreviation(instant, timeZone)}`;

function ManagedBooking({
  token,
  initial,
}: {
  token: string;
  initial: Managed;
}) {
  const [booking, setBooking] = useState(initial);
  const [justCancelled, setJustCancelled] = useState(false);
  const [tooLate, setTooLate] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  // Read once, when the page opens. If it stays open past the cut-off, the
  // server answers 409 and the page says so.
  const [openedAt] = useState(Date.now);
  const upcoming = booking.started ? null : booking;
  // The server decides; the browser's clock only picks what to show.
  const canCancel =
    upcoming !== null &&
    upcoming.status === 'confirmed' &&
    !tooLate &&
    openedAt < Date.parse(upcoming.cancelBefore);
  const isOver = booking.status === 'cancelled' || booking.started;

  async function cancel() {
    setSending(true);
    setError(undefined);
    try {
      setBooking(await ask('cancel', token));
      setJustCancelled(true);
    } catch (caught) {
      if (!(caught instanceof ApiError)) throw caught;
      if (caught.status === 409) setTooLate(true);
      else setError(caught.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <Page title="Your booking" brand={booking.businessName}>
      <h1 className="text-3xl font-semibold tracking-tight">Your booking</h1>
      {upcoming && (
        <dl className="divide-border mt-4 divide-y">
          {[
            ['Service', upcoming.serviceName],
            ['With', upcoming.resourceName],
            ['When', when(upcoming.startsAt, upcoming.timeZone)],
          ].map(([label, value]) => (
            <div key={label} className="flex gap-4 py-2">
              <dt className="text-muted-foreground w-20 shrink-0">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* The order matters: a cancelled booking that has also started says
          cancelled. */}
      {justCancelled ? (
        <FormMessage
          result={{ notice: 'Booking cancelled. The time is free again.' }}
          focus
        />
      ) : booking.status === 'cancelled' ? (
        <p className="mt-4">This booking is cancelled.</p>
      ) : booking.started ? (
        <p className="mt-4">This booking has already taken place.</p>
      ) : canCancel ? (
        <>
          <p className="mt-4">{`You can cancel online until ${when(upcoming.cancelBefore, upcoming.timeZone)}.`}</p>
          <Button
            type="button"
            variant="destructive"
            className="mt-4 h-11 px-4"
            onClick={() => setConfirming(true)}
          >
            Cancel booking
          </Button>
        </>
      ) : (
        <p className="mt-4">
          Online cancelling closed 24 hours before your booking. To cancel,
          contact the business.
        </p>
      )}
      {isOver && booking.bookingSlug && (
        <Link
          to={`/book/${booking.bookingSlug}`}
          className={cn(buttonVariants(), 'mt-4 h-11 px-4')}
        >
          Book another time
        </Link>
      )}

      <Section title="Contact the business">
        {/* Tall enough to tap on a phone. */}
        <div className="mt-2 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
          <ContactLines
            phone={booking.contactPhone}
            email={booking.contactEmail}
          />
        </div>
      </Section>

      {confirming && canCancel && (
        <Modal
          title="Cancel this booking?"
          onClose={() => setConfirming(false)}
        >
          <p className="mt-2">
            {`${upcoming.serviceName}, ${when(upcoming.startsAt, upcoming.timeZone)}. The time becomes free for others.`}
          </p>
          <div className="mt-4 space-y-4">
            <FormMessage result={error ? { error } : null} />
            <div className="flex flex-wrap gap-3">
              <DialogClose
                render={<SecondaryButton type="button" className="h-11 px-4" />}
              >
                Keep booking
              </DialogClose>
              <Button
                type="button"
                variant="destructive"
                className="h-11 px-4"
                disabled={sending}
                onClick={cancel}
              >
                {sending ? 'Cancelling…' : 'Cancel booking'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}
