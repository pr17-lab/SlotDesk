import type { ReactNode } from 'react';
import { useFetcher } from 'react-router';
import type { Booking, Visit } from '../api';
import { Badge, FormMessage, SecondaryButton } from '../ui';
import type { organizationAction } from './Organization';

// Arrived is offered this long before the start. The server has the same rule
// and is the one that decides; this only hides buttons that would be refused.
const ARRIVED_EARLY_MS = 2 * 60 * 60 * 1000;

// What the desk calls each visit state. A visit that is only expected has no
// label: most of the day's bookings are that.
const LABELS: Record<Visit, string | null> = {
  expected: null,
  arrived: 'Waiting',
  done: 'Seen',
  no_show: 'No-show',
};

export const visitLabel = (visit: Visit) => LABELS[visit];

// "Waiting", "Seen" or "No-show" as a small badge; nothing when expected.
export function VisitBadge({ visit }: { visit: Visit }) {
  const label = visitLabel(visit);
  return (
    label && (
      <Badge tone={visit === 'arrived' ? 'accent' : 'neutral'}>{label}</Badge>
    )
  );
}

// The buttons for one booking: the next step, a No-show once the time has
// passed, and Undo for the step before. Pressing one asks the server to move
// the visit; the page then reads the list again.
export function VisitControls({
  booking,
  now,
}: {
  booking: Booking;
  now: number;
}) {
  const fetcher = useFetcher<typeof organizationAction>();
  const start = Date.parse(booking.startsAt);
  const { visit } = booking;

  // `slot` is the button's place in the row, so the one that comes after a
  // press takes over the place (and the keyboard focus) of the one pressed.
  const button = (
    slot: 'main' | 'second',
    target: Visit,
    label: string,
    previous = false,
  ) => (
    <fetcher.Form method="post" key={slot}>
      <input type="hidden" name="intent" value="set-visit" />
      <input type="hidden" name="bookingId" value={booking.id} />
      <input type="hidden" name="visit" value={target} />
      <SecondaryButton
        small
        type="submit"
        aria-label={`${label}: ${booking.customerName}`}
        className={previous ? 'text-muted-foreground' : undefined}
      >
        {label}
      </SecondaryButton>
    </fetcher.Form>
  );

  const buttons: Record<Visit, ReactNode[]> = {
    expected: [
      now >= start - ARRIVED_EARLY_MS && button('main', 'arrived', 'Arrived'),
      now >= start && button('second', 'no_show', 'No-show'),
    ],
    arrived: [
      button('main', 'done', 'Done'),
      button('second', 'expected', 'Undo', true),
    ],
    done: [button('main', 'arrived', 'Undo', true)],
    no_show: [button('main', 'expected', 'Undo', true)],
  };

  return (
    // `relative` lifts the buttons above the room link that covers the row.
    <div className="relative flex flex-wrap items-center gap-2">
      <span role="status">
        <VisitBadge visit={visit} />
      </span>
      {buttons[visit]}
      <FormMessage result={fetcher.data} />
    </div>
  );
}
