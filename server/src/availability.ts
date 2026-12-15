// Every conversion between IST and UTC lives here, and nowhere else (D-032).
// No database, no clock: callers pass the time in. We use temporal-polyfill
// because Intl's time zone list on Node 24 is missing Asia/Kolkata.
import { Temporal } from 'temporal-polyfill';
import { TIME_ZONE } from './config.js';
// Type-only imports, so this file still loads no database code.
import type { BookedRange } from './data/bookings.js';
import type { WorkingWindow } from './data/working-hours.js';
import { ARRIVED_EARLY_MINUTES } from './visit.js';

// Slots start every 15 real minutes from the start of a window.
export const SLOT_STEP_MINUTES = 15;
// The longest range one availability request may ask for, in days.
export const MAX_RANGE_DAYS = 14;

// How many local dates from `from` to `to`, both included (0 or less when
// `to` is before `from`).
export function daysInRange(from: string, to: string): number {
  return Temporal.PlainDate.from(from).until(to).days + 1;
}

// A deliberately wide UTC range to fetch bookings in: from the day before
// `from` to two days after `to`, so every IST day in the request fits inside
// it. Fetching a few extra bookings is harmless; each slot is still checked
// against them.
export function bookingSearchRange(
  from: string,
  to: string,
): { start: string; end: string } {
  return {
    start: Temporal.PlainDate.from(from)
      .subtract({ days: 1 })
      .toZonedDateTime('UTC')
      .toInstant()
      .toString(),
    end: Temporal.PlainDate.from(to)
      .add({ days: 2 })
      .toZonedDateTime('UTC')
      .toInstant()
      .toString(),
  };
}

// Today's date in IST, as YYYY-MM-DD. `now` is passed in, like everywhere
// else here.
export function localToday(now: Date): string {
  return Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate()
    .toString();
}

// `date` moved by `days` (negative goes back), as YYYY-MM-DD.
export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

// Every local date from `from` to `to`, both included, as YYYY-MM-DD.
export function datesInRange(from: string, to: string): string[] {
  const dates: string[] = [];
  const last = Temporal.PlainDate.from(to);
  for (
    let date = Temporal.PlainDate.from(from);
    Temporal.PlainDate.compare(date, last) <= 0;
    date = date.add({ days: 1 })
  ) {
    dates.push(date.toString());
  }
  return dates;
}

// The exact UTC range [start, end) covering the IST dates `from` to `to`.
// An IST day starts at 18:30Z the day before.
export function localDaysToUtcRange(
  from: string,
  to: string,
): { start: string; end: string } {
  return {
    start: Temporal.PlainDate.from(from)
      .toZonedDateTime(TIME_ZONE)
      .toInstant()
      .toString(),
    end: Temporal.PlainDate.from(to)
      .add({ days: 1 })
      .toZonedDateTime(TIME_ZONE)
      .toInstant()
      .toString(),
  };
}

// The exact instant of `minute` (minutes since IST midnight) on `date`.
// Minute 1440 means midnight at the start of the next day.
function toInstant(date: Temporal.PlainDate, minute: number): Temporal.Instant {
  const wallClock =
    minute === 1440
      ? date.add({ days: 1 }).toPlainDateTime()
      : date.toPlainDateTime({
          hour: Math.floor(minute / 60),
          minute: minute % 60,
        });
  return wallClock.toZonedDateTime(TIME_ZONE).toInstant();
}

export type Slot = { startsAt: string; endsAt: string };

// The free UTC slots for one service on one resource, for each IST date
// from `from` to `to`. `now` is passed in so tests can control the clock.
export function availableSlots(input: {
  windows: WorkingWindow[];
  durationMinutes: number;
  bookings: BookedRange[];
  // IST dates (YYYY-MM-DD) the resource is closed on; none are offered.
  closedDays: string[];
  from: string;
  to: string;
  now: Date;
}): Slot[] {
  const { windows, durationMinutes, from, to } = input;
  const closed = new Set(input.closedDays);
  const now = Temporal.Instant.fromEpochMilliseconds(input.now.getTime());
  const bookings = input.bookings.map((booking) => ({
    startsAt: Temporal.Instant.fromEpochMilliseconds(
      booking.startsAt.getTime(),
    ),
    endsAt: Temporal.Instant.fromEpochMilliseconds(booking.endsAt.getTime()),
  }));

  const starts: Temporal.Instant[] = [];
  const lastDate = Temporal.PlainDate.from(to);
  for (
    let date = Temporal.PlainDate.from(from);
    Temporal.PlainDate.compare(date, lastDate) <= 0;
    date = date.add({ days: 1 })
  ) {
    // A closed day offers nothing, whatever the weekly hours say.
    if (closed.has(date.toString())) {
      continue;
    }
    for (const window of windows) {
      // Both are ISO weekdays: 1 is Monday, 7 is Sunday.
      if (window.weekday !== date.dayOfWeek) {
        continue;
      }
      const windowEnd = toInstant(date, window.endMinute);
      for (
        let start = toInstant(date, window.startMinute);
        Temporal.Instant.compare(
          start.add({ minutes: durationMinutes }),
          windowEnd,
        ) <= 0;
        start = start.add({ minutes: SLOT_STEP_MINUTES })
      ) {
        // A start exactly at `now` is still offered.
        if (Temporal.Instant.compare(start, now) < 0) {
          continue;
        }
        const slotEnd = start.add({ minutes: durationMinutes });
        // Half-open ranges, like tstzrange: back-to-back is not an overlap.
        let overlaps = false;
        for (const booking of bookings) {
          if (
            Temporal.Instant.compare(start, booking.endsAt) < 0 &&
            Temporal.Instant.compare(booking.startsAt, slotEnd) < 0
          ) {
            overlaps = true;
            break;
          }
        }
        if (!overlaps) {
          starts.push(start);
        }
      }
    }
  }

  // Windows may come in any order. They never overlap, so no duplicates.
  starts.sort(Temporal.Instant.compare);
  return starts.map((start) => ({
    startsAt: start.toString(),
    endsAt: start.add({ minutes: durationMinutes }).toString(),
  }));
}

// The slot starting at exactly `startsAt`, if availableSlots would offer it,
// otherwise null. Bookable means offered (D-033). We pass no bookings on
// purpose: the bookings_no_overlap constraint alone decides overlaps. The
// end comes from the service's duration, so the server sets it, not the
// client.
//
// We use the working hours and closed days of the start's IST date, not its
// UTC date: a Tuesday 00:30 IST start is still Monday in UTC.
//
// Zod lets through ten or more fractional digits, which Temporal can't read.
// Such a start is never on the grid anyway, so it's just "not offered".
export function bookableSlot(input: {
  windows: WorkingWindow[];
  durationMinutes: number;
  closedDays: string[];
  startsAt: string;
  now: Date;
}): Slot | null {
  let start: Temporal.Instant;
  try {
    start = Temporal.Instant.from(input.startsAt);
  } catch (err) {
    if (err instanceof RangeError) {
      return null;
    }
    throw err;
  }
  const localDate = start
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate()
    .toString();
  const slots = availableSlots({
    windows: input.windows,
    durationMinutes: input.durationMinutes,
    bookings: [],
    closedDays: input.closedDays,
    from: localDate,
    to: localDate,
    now: input.now,
  });
  // Compare instants, so 03:30:00Z and 09:00:00+05:30 match the same slot.
  return (
    slots.find((slot) => Temporal.Instant.from(slot.startsAt).equals(start)) ??
    null
  );
}

// The earliest free start for a walk-in, or null. It only picks from what
// availableSlots offers on today's IST date, so it follows the same
// hours, closed days, bookings and 15-minute grid as any booking, and never
// picks a start in the past. A start more than ARRIVED_EARLY_MINUTES from now
// is too far off for someone standing at the desk, and it is also the limit
// the visit rules give for pressing Arrived, so a walk-in is never saved in a
// state they would refuse.
export function walkInSlot(input: {
  windows: WorkingWindow[];
  durationMinutes: number;
  bookings: BookedRange[];
  closedDays: string[];
  now: Date;
}): Slot | null {
  const today = localToday(input.now);
  const [first] = availableSlots({ ...input, from: today, to: today });
  if (first === undefined) {
    return null;
  }
  const latest = input.now.getTime() + ARRIVED_EARLY_MINUTES * 60_000;
  return Date.parse(first.startsAt) <= latest ? first : null;
}
