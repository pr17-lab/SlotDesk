import { useRef, useState } from 'react';
import { Link, useFetcher } from 'react-router';
import { buttonVariants } from '@/components/ui/button';
import type { Service } from '../api';
import { TimeZonePicker } from '../TimeZonePicker';
import { durationLabel, localDate, localTime, weekdayOf } from '../time';
import {
  AddButton,
  FormMessage,
  InlineFormButtons,
  SecondaryButton,
  Section,
  TextField,
  focusStyle,
  inlineFormStyle,
  useInlineForm,
  useResetOnSuccess,
} from '../ui';
import type { organizationAction, Room } from './Organization';
import { VisitControls } from './VisitControls';
import { WalkInDialog } from './WalkInDialog';

// The form that adds a room or staff member. It stays open after a save, so
// several can be added in a row.
export function AddRoomForm({ onClose }: { onClose: () => void }) {
  const fetcher = useFetcher<typeof organizationAction>();
  const form = useRef<HTMLFormElement>(null);
  useResetOnSuccess(fetcher.data, form);
  const saved = Boolean(fetcher.data && 'notice' in fetcher.data);

  return (
    <fetcher.Form
      method="post"
      ref={form}
      className={`${inlineFormStyle} max-w-2xl`}
    >
      <input type="hidden" name="intent" value="add-resource" />
      <TextField
        label="Doctor's name"
        name="name"
        required
        maxLength={100}
        hint="For example: Dr. Mehta"
      />
      <TimeZonePicker hint="The time zone can't be changed later" />
      <InlineFormButtons
        submitLabel="Add doctor"
        saving={fetcher.state !== 'idle'}
        saved={saved}
        onClose={onClose}
      />
      <FormMessage result={fetcher.data} />
    </fetcher.Form>
  );
}

// Minutes the room is open on that weekday, all its windows together.
function openMinutes(room: Room, weekday: number) {
  return room.windows
    .filter((window) => window.weekday === weekday)
    .reduce(
      (total, window) => total + window.endMinute - window.startMinute,
      0,
    );
}

// How many of a room's coming bookings are listed; the schedule has the rest.
const SHOWN = 5;
// How many finished bookings stay listed, muted, so the morning does not vanish.
const EARLIER_SHOWN = 3;

function TodayRow({
  orgId,
  room,
  services,
  now,
}: {
  orgId: string;
  room: Room;
  services: Service[];
  now: number;
}) {
  const weekday = weekdayOf(localDate(new Date(now), room.timeZone));
  const open = openMinutes(room, weekday);
  // A new key for every opened dialog, so it never starts with the last
  // result. The dialog is hidden while a notice shows; the next one to open
  // replaces the notice.
  const [walkIn, setWalkIn] = useState({ attempt: 0, open: false });
  const fetcher = useFetcher<typeof organizationAction>({
    key: `walk-in-${room.id}-${walkIn.attempt}`,
  });
  // Shown once the list has been read again, so the new booking is on screen
  // beside it.
  const notice =
    fetcher.state === 'idle' && fetcher.data && 'notice' in fetcher.data
      ? fetcher.data.notice
      : undefined;
  // Nothing to offer on a day off or a day with no hours, or with no service.
  const canWalkIn = services.length > 0 && !room.closedToday && open > 0;
  const confirmed = room.bookings.filter(
    (booking) => booking.status === 'confirmed',
  );
  const booked = confirmed.reduce(
    (total, booking) =>
      total +
      (Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60000,
    0,
  );
  // Those that have not ended; the server lists bookings oldest first.
  const coming = confirmed.filter(
    (booking) => Date.parse(booking.endsAt) > now,
  );
  const more = coming.length - SHOWN;
  // Those that have ended; the newest few are kept on screen.
  const earlier = confirmed.filter(
    (booking) => Date.parse(booking.endsAt) <= now,
  );
  const earlierMore = earlier.length - EARLIER_SHOWN;
  // "1:00 PM · Asha Rao · Consultation"
  const describe = (booking: Room['bookings'][number]) =>
    [
      localTime(booking.startsAt, room.timeZone),
      booking.customerName,
      services.find((service) => service.id === booking.serviceId)?.name,
    ]
      .filter(Boolean)
      .join(' · ');

  // A day off keeps its bookings, so they stay listed with a warning. Only a
  // day off with nothing still to come says just "Closed today", below.
  const dayOffWarning =
    room.closedToday && coming.length > 0
      ? `Closed today. ${
          coming.length === 1
            ? '1 booking is still on this day: call this patient, then cancel it.'
            : `${coming.length} bookings are still on this day: call these patients, then cancel them.`
        }`
      : null;

  // Why there is nothing to list, or null when there are bookings to show.
  let message: string | null = null;
  if (room.closedToday) {
    if (coming.length === 0) message = 'Closed today';
  } else if (room.windows.length === 0) {
    message = 'No working hours yet. Set them to start taking bookings.';
  } else if (open === 0) {
    message = 'Closed today';
  } else if (coming.length === 0) {
    message = 'No more bookings today';
  }

  return (
    <li className="hover:bg-card relative -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors">
      <div className="min-w-0">
        <Link
          to={`/orgs/${orgId}/resources/${room.id}`}
          className={`text-primary rounded-lg font-medium after:absolute after:inset-0 hover:underline ${focusStyle}`}
        >
          {room.name}
        </Link>
        {earlier.length > 0 && (
          <ul className="text-muted-foreground text-sm wrap-break-word">
            {earlierMore > 0 && <li>{`and ${earlierMore} earlier`}</li>}
            {earlier.slice(-EARLIER_SHOWN).map((booking) => (
              <li key={booking.id} className="py-0.5">
                <span className="sr-only">Earlier:</span>
                <span className="text-muted-foreground">
                  {describe(booking)}
                </span>
                <VisitControls booking={booking} now={now} />
              </li>
            ))}
          </ul>
        )}
        {dayOffWarning && (
          <p className="text-destructive text-sm font-medium">
            {dayOffWarning}
          </p>
        )}
        {message ? (
          <p className="text-muted-foreground text-sm">{message}</p>
        ) : (
          <ul className="text-sm wrap-break-word">
            {coming.slice(0, SHOWN).map((booking) => (
              <li key={booking.id} className="py-0.5">
                <span>{describe(booking)}</span>
                <VisitControls booking={booking} now={now} />
              </li>
            ))}
          </ul>
        )}
        {!message && more > 0 && (
          <p className="text-muted-foreground text-sm">{`and ${more} more`}</p>
        )}
        {open > 0 && !room.closedToday && (
          <p className="text-muted-foreground text-sm">
            {`${durationLabel(booked)} booked of ${durationLabel(open)}`}
          </p>
        )}
        {/* `relative` lifts these above the doctor link that covers the row. */}
        {canWalkIn && (
          <div className="relative mt-2">
            <SecondaryButton
              small
              type="button"
              aria-label={`Walk-in: ${room.name}`}
              onClick={() =>
                setWalkIn((last) => ({ attempt: last.attempt + 1, open: true }))
              }
            >
              Walk-in
            </SecondaryButton>
            <FormMessage result={{ notice }} focus={Boolean(notice)} />
          </div>
        )}
        {walkIn.open && !notice && (
          <WalkInDialog
            orgId={orgId}
            room={room}
            services={services}
            fetcher={fetcher}
            onClose={() => setWalkIn((last) => ({ ...last, open: false }))}
          />
        )}
      </div>
      <span aria-hidden="true" className="text-muted-foreground">
        ›
      </span>
    </li>
  );
}

// One row per room or staff member: who is still coming today and how full the
// day is. With a single room and setup done, "Open schedule" is the page's one
// solid button.
export function Today({
  orgId,
  rooms,
  services,
  now,
  isOwner,
  solidLink,
}: {
  orgId: string;
  rooms: Room[];
  services: Service[];
  now: number;
  isOwner: boolean;
  solidLink: boolean;
}) {
  const add = useInlineForm();
  const [only] = rooms;

  return (
    <Section
      title="Today"
      action={
        solidLink &&
        only &&
        rooms.length === 1 && (
          <Link
            to={`/orgs/${orgId}/resources/${only.id}`}
            className={buttonVariants()}
          >
            Open schedule
          </Link>
        )
      }
    >
      {rooms.length === 0 ? (
        <p className="text-muted-foreground mt-4">
          No doctors yet. Ask the owner to add one.
        </p>
      ) : (
        <ul className="divide-border mt-4 divide-y">
          {rooms.map((room) => (
            <TodayRow
              key={room.id}
              orgId={orgId}
              room={room}
              services={services}
              now={now}
            />
          ))}
        </ul>
      )}
      {isOwner && (
        <div className="mt-3">
          {add.isOpen ? (
            <AddRoomForm onClose={add.close} />
          ) : (
            <AddButton onClick={add.open}>Add a doctor</AddButton>
          )}
        </div>
      )}
    </Section>
  );
}
