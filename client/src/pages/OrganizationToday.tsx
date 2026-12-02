import { useRef } from 'react';
import { Link, useFetcher } from 'react-router';
import { buttonVariants } from '@/components/ui/button';
import { TimeZonePicker } from '../TimeZonePicker';
import { durationLabel, localDate, localTime, weekdayOf } from '../time';
import {
  AddButton,
  FormMessage,
  InlineFormButtons,
  Section,
  TextField,
  focusStyle,
  inlineFormStyle,
  useInlineForm,
  useResetOnSuccess,
} from '../ui';
import type { organizationAction, Room } from './Organization';

// The form that adds a room or staff member. It stays open after a save, so
// several can be added in a row.
export function AddRoomForm({ onClose }: { onClose: () => void }) {
  const fetcher = useFetcher<typeof organizationAction>();
  const form = useRef<HTMLFormElement>(null);
  useResetOnSuccess(fetcher.data, form);
  const saved = Boolean(fetcher.data && 'notice' in fetcher.data);

  return (
    <fetcher.Form method="post" ref={form} className={inlineFormStyle}>
      <input type="hidden" name="intent" value="add-resource" />
      <TextField label="Name" name="name" required maxLength={100} />
      <TimeZonePicker hint="The time zone can't be changed later" />
      <InlineFormButtons
        submitLabel="Add room"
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

function TodayRow({
  orgId,
  room,
  now,
}: {
  orgId: string;
  room: Room;
  now: number;
}) {
  const weekday = weekdayOf(localDate(new Date(now), room.timeZone));
  const open = openMinutes(room, weekday);
  const confirmed = room.bookings.filter(
    (booking) => booking.status === 'confirmed',
  );
  const booked = confirmed.reduce(
    (total, booking) =>
      total +
      (Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60000,
    0,
  );
  // The server lists bookings oldest first, so the first that has not ended.
  const next = confirmed.find((booking) => Date.parse(booking.endsAt) > now);

  let line = 'No more bookings today';
  if (room.windows.length === 0) {
    line = 'No working hours yet. Set them to start taking bookings.';
  } else if (open === 0) {
    line = 'Closed today';
  } else if (next) {
    line = `Next: ${localTime(next.startsAt, room.timeZone)}, ${next.customerName}`;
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
        <p className="text-muted-foreground text-sm">{line}</p>
        {open > 0 && (
          <p className="text-muted-foreground text-sm">
            {`${durationLabel(booked)} booked of ${durationLabel(open)}`}
          </p>
        )}
      </div>
      <span aria-hidden="true" className="text-muted-foreground">
        ›
      </span>
    </li>
  );
}

// One row per room or staff member: what is next today and how full the day
// is. With a single room and setup done, "Open schedule" is the page's one
// solid button.
export function Today({
  orgId,
  rooms,
  now,
  isOwner,
  solidLink,
}: {
  orgId: string;
  rooms: Room[];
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
          No rooms or staff members yet. Ask the owner to add one.
        </p>
      ) : (
        <ul className="divide-border mt-4 divide-y">
          {rooms.map((room) => (
            <TodayRow key={room.id} orgId={orgId} room={room} now={now} />
          ))}
        </ul>
      )}
      {isOwner && (
        <div className="mt-3">
          {add.isOpen ? (
            <AddRoomForm onClose={add.close} />
          ) : (
            <AddButton onClick={add.open}>Add a room or staff member</AddButton>
          )}
        </div>
      )}
    </Section>
  );
}
