// IST to UTC, free slots, the booking start check and the booking list's
// IST-day range. Unit tests, no database.
import { describe, expect, it } from 'vitest';
import {
  addDays,
  availableSlots,
  bookableSlot,
  bookingSearchRange,
  datesInRange,
  daysInRange,
  localDaysToUtcRange,
  localToday,
  walkInSlot,
} from '../src/availability.js';

// Slots. Expected values were computed with temporal-polyfill and
// cross-checked with Python's zoneinfo.

const LONG_AGO = new Date('2000-01-01T00:00:00Z');
type Window = { weekday: number; startMinute: number; endMinute: number };
type Booking = { startsAt: Date; endsAt: Date };

// availableSlots with now set long ago and no bookings, unless a case gives
// them, so each case names only what it changes.
function slots(input: {
  windows: Window[];
  durationMinutes: number;
  from: string;
  to: string;
  now?: Date;
  bookings?: Booking[];
  closedDays?: string[];
}) {
  return availableSlots({
    ...input,
    now: input.now ?? LONG_AGO,
    bookings: input.bookings ?? [],
    closedDays: input.closedDays ?? [],
  });
}

const starts = (result: Array<{ startsAt: string }>) =>
  result.map((slot) => slot.startsAt);

const INDIA_MONDAY_MORNING = { weekday: 1, startMinute: 540, endMinute: 600 };
const INDIA_THREE_SLOTS = [
  { startsAt: '2026-11-23T03:30:00Z', endsAt: '2026-11-23T04:00:00Z' },
  { startsAt: '2026-11-23T03:45:00Z', endsAt: '2026-11-23T04:15:00Z' },
  { startsAt: '2026-11-23T04:00:00Z', endsAt: '2026-11-23T04:30:00Z' },
];

// India, Monday 2026-11-23, 09:00 to 10:00, a 30-minute service.
const indiaMonday = (extra: { now?: Date; bookings?: Booking[] } = {}) =>
  slots({
    windows: [INDIA_MONDAY_MORNING],
    durationMinutes: 30,
    from: '2026-11-23',
    to: '2026-11-23',
    ...extra,
  });

describe('availableSlots: IST', () => {
  it('gives three 30-minute slots in a 09:00 to 10:00 Monday window', () => {
    expect(indiaMonday()).toEqual(INDIA_THREE_SLOTS);
  });

  it('handles a window ending at 1440 (midnight)', () => {
    const result = slots({
      windows: [{ weekday: 1, startMinute: 1380, endMinute: 1440 }],
      durationMinutes: 60,
      from: '2026-11-23',
      to: '2026-11-23',
    });
    expect(result).toEqual([
      { startsAt: '2026-11-23T17:30:00Z', endsAt: '2026-11-23T18:30:00Z' },
    ]);
  });

  it('offers a service that fits exactly, and nothing for one too long', () => {
    const base = {
      windows: [INDIA_MONDAY_MORNING],
      from: '2026-11-23',
      to: '2026-11-23',
    };
    expect(slots({ ...base, durationMinutes: 60 })).toEqual([
      { startsAt: '2026-11-23T03:30:00Z', endsAt: '2026-11-23T04:30:00Z' },
    ]);
    expect(slots({ ...base, durationMinutes: 75 })).toEqual([]);
  });

  it('uses only the matching weekday over a whole week', () => {
    const week = { from: '2026-11-23', to: '2026-11-29' };
    expect(
      slots({
        windows: [INDIA_MONDAY_MORNING],
        durationMinutes: 30,
        ...week,
      }),
    ).toEqual(INDIA_THREE_SLOTS);
    // Weekday 7 is Sunday (ISO).
    expect(
      slots({
        windows: [{ weekday: 7, startMinute: 540, endMinute: 570 }],
        durationMinutes: 30,
        ...week,
      }),
    ).toEqual([
      { startsAt: '2026-11-29T03:30:00Z', endsAt: '2026-11-29T04:00:00Z' },
    ]);
  });

  it('gives [] with no windows', () => {
    expect(
      slots({
        windows: [],
        durationMinutes: 30,
        from: '2026-11-23',
        to: '2026-11-29',
      }),
    ).toEqual([]);
  });
});

describe('availableSlots: now', () => {
  it.each([
    ['leaves out starts before now', '2026-11-23T03:40:00Z'],
    ['offers a start exactly at now', '2026-11-23T03:45:00Z'],
  ])('%s', (_label, now) => {
    const result = indiaMonday({ now: new Date(now) });
    expect(starts(result)).toEqual([
      '2026-11-23T03:45:00Z',
      '2026-11-23T04:00:00Z',
    ]);
  });
});

describe('availableSlots: bookings', () => {
  const booking = (startsAt: string, endsAt: string) => ({
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
  });

  it('a booking that ends when a slot starts leaves that slot free', () => {
    const result = indiaMonday({
      bookings: [booking('2026-11-23T03:30:00Z', '2026-11-23T03:45:00Z')],
    });
    expect(starts(result)).toEqual([
      '2026-11-23T03:45:00Z',
      '2026-11-23T04:00:00Z',
    ]);
  });

  it('a booking that starts when the last slot ends leaves all three', () => {
    const result = indiaMonday({
      bookings: [booking('2026-11-23T04:30:00Z', '2026-11-23T05:00:00Z')],
    });
    expect(result).toEqual(INDIA_THREE_SLOTS);
  });

  it('a booking one minute inside the last slot removes it', () => {
    const result = indiaMonday({
      bookings: [booking('2026-11-23T04:29:00Z', '2026-11-23T05:00:00Z')],
    });
    expect(starts(result)).toEqual([
      '2026-11-23T03:30:00Z',
      '2026-11-23T03:45:00Z',
    ]);
  });
});

describe('daysInRange', () => {
  it.each([
    ['2026-11-17', '2026-11-30', 14],
    ['2026-11-17', '2026-11-17', 1],
    ['2026-11-18', '2026-11-17', 0],
    ['2026-02-25', '2026-03-10', 14],
    // A leap year: 29 February adds one day.
    ['2028-02-25', '2028-03-10', 15],
  ])('%s to %s is %i', (from, to, expected) => {
    expect(daysInRange(from, to)).toBe(expected);
  });
});

describe('bookingSearchRange', () => {
  it('runs from UTC midnight the day before to UTC midnight two days after', () => {
    expect(bookingSearchRange('2026-11-17', '2026-11-30')).toEqual({
      start: '2026-11-16T00:00:00Z',
      end: '2026-12-02T00:00:00Z',
    });
  });
});

// localDaysToUtcRange: the exact UTC range [start, end) of the IST dates
// from `from` to `to`. IST is +05:30 all year, so an IST day starts at
// 18:30Z the UTC day before.
describe('localDaysToUtcRange', () => {
  it.each([
    [
      'one day',
      '2099-01-05',
      '2099-01-05',
      '2099-01-04T18:30:00Z',
      '2099-01-05T18:30:00Z',
    ],
    // 14 days, both included: the end is the start of the day after `to`.
    [
      '14 days',
      '2026-11-17',
      '2026-11-30',
      '2026-11-16T18:30:00Z',
      '2026-11-30T18:30:00Z',
    ],
    // The two ends of the allowed years. Both are inside PostgreSQL's range.
    [
      'the first allowed day',
      '2000-01-01',
      '2000-01-01',
      '1999-12-31T18:30:00Z',
      '2000-01-01T18:30:00Z',
    ],
    [
      'the last allowed day',
      '2099-12-31',
      '2099-12-31',
      '2099-12-30T18:30:00Z',
      '2099-12-31T18:30:00Z',
    ],
  ])('%s', (_label, from, to, start, end) => {
    expect(localDaysToUtcRange(from, to)).toEqual({ start, end });
  });
});

// bookableSlot: a start is accepted exactly when availableSlots would offer it,
// with no bookings. Expected instants cross-checked with Python's zoneinfo.
function bookable(input: {
  windows: Window[];
  durationMinutes: number;
  startsAt: string;
  now?: Date;
  closedDays?: string[];
}) {
  return bookableSlot({
    ...input,
    now: input.now ?? LONG_AGO,
    closedDays: input.closedDays ?? [],
  });
}

describe('bookableSlot: IST', () => {
  // Monday 2099-01-05, two touching windows, 09:00 to 13:00 and 13:00 to
  // 17:00, and a 60-minute service.
  const india = (startsAt: string, now?: Date) =>
    bookable({
      windows: [
        { weekday: 1, startMinute: 540, endMinute: 780 },
        { weekday: 1, startMinute: 780, endMinute: 1020 },
      ],
      durationMinutes: 60,
      startsAt,
      now,
    });

  it('accepts an offered start and sets the end from the duration', () => {
    expect(india('2099-01-05T03:30:00Z')).toEqual({
      startsAt: '2099-01-05T03:30:00Z',
      endsAt: '2099-01-05T04:30:00Z',
    });
  });

  // The same instant written four ways; the slot is always written in UTC.
  it.each([
    '2099-01-05T09:00:00+05:30',
    '2099-01-05T03:30:00.000Z',
    '2099-01-05T03:30:00-00:00',
  ])('accepts %s as the 03:30Z slot', (startsAt) => {
    expect(india(startsAt)?.startsAt).toBe('2099-01-05T03:30:00Z');
  });

  it('accepts the last start that fits (16:00 IST)', () => {
    expect(india('2099-01-05T10:30:00Z')?.endsAt).toBe('2099-01-05T11:30:00Z');
  });

  it.each([
    ['one millisecond after an offered start', '2099-01-05T03:30:00.001Z'],
    ['an off-grid start (09:05 IST)', '2099-01-05T03:35:00Z'],
    ['a start too late to fit (16:15 IST)', '2099-01-05T10:45:00Z'],
    ['a start before the hours (08:45 IST)', '2099-01-05T03:15:00Z'],
    // 12:30 to 13:30 would run across the two touching windows (D-033).
    ['a booking across two touching windows', '2099-01-05T07:00:00Z'],
    ['a Tuesday (no hours)', '2099-01-06T03:30:00Z'],
  ])('refuses %s', (_label, startsAt) => {
    expect(india(startsAt)).toBeNull();
  });

  // Zod accepts ten or more fractional digits; Temporal cannot read them and
  // throws a RangeError. This fails if bookableSlot stops catching it.
  it('refuses a start with ten fractional digits instead of throwing', () => {
    expect(india('2099-01-05T03:30:00.1234567891Z')).toBeNull();
  });

  it('accepts a start exactly at now', () => {
    const now = new Date('2099-01-05T03:30:00Z');
    expect(india('2099-01-05T03:30:00Z', now)).not.toBeNull();
  });

  it('refuses a start one millisecond in the past', () => {
    const now = new Date('2099-01-05T03:30:00.001Z');
    expect(india('2099-01-05T03:30:00Z', now)).toBeNull();
  });
});

describe('closed days: availableSlots', () => {
  // Monday 2026-11-23 and Monday 2026-11-30, India, 09:00 to 10:00.
  const twoMondays = (closedDays: string[]) =>
    slots({
      windows: [INDIA_MONDAY_MORNING],
      durationMinutes: 30,
      from: '2026-11-23',
      to: '2026-11-30',
      closedDays,
    });

  it('offers both Mondays when nothing is closed', () => {
    expect(twoMondays([])).toHaveLength(6);
  });

  it('offers nothing on a closed date and leaves the next Monday alone', () => {
    const result = twoMondays(['2026-11-23']);
    expect(starts(result)).toEqual([
      '2026-11-30T03:30:00Z',
      '2026-11-30T03:45:00Z',
      '2026-11-30T04:00:00Z',
    ]);
  });

  it('ignores a closed date outside the asked range', () => {
    expect(twoMondays(['2026-12-07', '2026-11-22'])).toHaveLength(6);
  });
});

describe('localToday, addDays, datesInRange', () => {
  it('gives the IST date, not the UTC date', () => {
    // The IST date turns at 18:30Z.
    expect(localToday(new Date('2026-11-23T18:29:59Z'))).toBe('2026-11-23');
    expect(localToday(new Date('2026-11-23T18:30:00Z'))).toBe('2026-11-24');
  });

  it('moves a date across a month end and back', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-01', -2)).toBe('2026-11-29');
  });

  it('lists every date, both ends included', () => {
    expect(datesInRange('2026-02-27', '2026-03-02')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
    expect(datesInRange('2026-11-23', '2026-11-23')).toEqual(['2026-11-23']);
  });
});

describe('walkInSlot: India, Monday 2026-11-23, open 09:00 to 17:00', () => {
  // 11:07 India is 05:37Z. Slots are every 15 minutes from 09:00.
  const MONDAY_AND_TUESDAY = [
    { weekday: 1, startMinute: 540, endMinute: 1020 },
    { weekday: 2, startMinute: 540, endMinute: 1020 },
  ];
  const pick = (
    now: string,
    extra: { bookings?: Booking[]; closedDays?: string[] } = {},
  ) =>
    walkInSlot({
      windows: MONDAY_AND_TUESDAY,
      durationMinutes: 30,
      bookings: extra.bookings ?? [],
      closedDays: extra.closedDays ?? [],
      now: new Date(now),
    })?.startsAt ?? null;
  const booked = (startsAt: string, endsAt: string): Booking => ({
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
  });

  it('picks the next start on the grid, never one in the past', () => {
    expect(pick('2026-11-23T05:37:00Z')).toBe('2026-11-23T05:45:00Z');
  });

  it('takes a start exactly at now', () => {
    expect(pick('2026-11-23T05:45:00Z')).toBe('2026-11-23T05:45:00Z');
  });

  it('skips a booked start and takes the next free one', () => {
    const result = pick('2026-11-23T05:37:00Z', {
      bookings: [booked('2026-11-23T05:45:00Z', '2026-11-23T06:15:00Z')],
    });
    expect(result).toBe('2026-11-23T06:15:00Z');
  });

  it('sees a booking that started before the window and runs into it', () => {
    // 08:30 to 09:30 India: the 09:00 and 09:15 starts are taken.
    const result = pick('2026-11-23T03:20:00Z', {
      bookings: [booked('2026-11-23T03:00:00Z', '2026-11-23T04:00:00Z')],
    });
    expect(result).toBe('2026-11-23T04:00:00Z');
  });

  it('offers a start exactly 2 hours away but not one later', () => {
    // Now is 11:15 India. Bookings fill 11:15 to 13:15.
    const now = '2026-11-23T05:45:00Z';
    const fill = booked('2026-11-23T05:45:00Z', '2026-11-23T07:45:00Z');
    expect(pick(now, { bookings: [fill] })).toBe('2026-11-23T07:45:00Z');
    const more = booked('2026-11-23T07:45:00Z', '2026-11-23T08:15:00Z');
    expect(pick(now, { bookings: [fill, more] })).toBeNull();
  });

  it('is null on a closed day', () => {
    expect(
      pick('2026-11-23T05:37:00Z', { closedDays: ['2026-11-23'] }),
    ).toBeNull();
  });

  it('is null after closing time, even though tomorrow is open', () => {
    // 16:50 India: the last start was 16:30.
    expect(pick('2026-11-23T11:20:00Z')).toBeNull();
  });

  it('is null before opening when opening is more than 2 hours away', () => {
    // 06:00 India: 09:00 is 3 hours off.
    expect(pick('2026-11-23T00:30:00Z')).toBeNull();
  });

  it('takes the first start of the day when opening is exactly 2 hours away', () => {
    // 07:00 India.
    expect(pick('2026-11-23T01:30:00Z')).toBe('2026-11-23T03:30:00Z');
  });

  it('is null on a day with no hours', () => {
    // Wednesday has no window.
    expect(pick('2026-11-25T05:37:00Z')).toBeNull();
  });
});

// The IST rules in one place. 2026-12-15 is a Tuesday; ISO weekday 2.
describe('India time (IST)', () => {
  const TUESDAY = 2;

  it('offers 09:00 IST on a working day as 03:30Z', () => {
    const result = slots({
      windows: [{ weekday: TUESDAY, startMinute: 540, endMinute: 570 }],
      durationMinutes: 30,
      from: '2026-12-15',
      to: '2026-12-15',
    });
    expect(result).toEqual([
      { startsAt: '2026-12-15T03:30:00Z', endsAt: '2026-12-15T04:00:00Z' },
    ]);
  });

  it('runs the IST day 2026-12-15 from 18:30Z the day before', () => {
    expect(localDaysToUtcRange('2026-12-15', '2026-12-15')).toEqual({
      start: '2026-12-14T18:30:00Z',
      end: '2026-12-15T18:30:00Z',
    });
  });

  // 00:30 IST on Tuesday is 19:00Z on Monday. The early-morning window
  // decides, by its IST date.
  const earlyMorning = (weekday: number, closedDays: string[] = []) =>
    bookable({
      windows: [{ weekday, startMinute: 0, endMinute: 120 }],
      durationMinutes: 30,
      startsAt: '2026-12-15T00:30:00+05:30',
      closedDays,
    });

  it("books 00:30 IST by that IST date's hours, not the UTC date's", () => {
    expect(earlyMorning(TUESDAY)).toEqual({
      startsAt: '2026-12-14T19:00:00Z',
      endsAt: '2026-12-14T19:30:00Z',
    });
    // Monday is its UTC date, and Monday's hours don't count.
    expect(earlyMorning(1)).toBeNull();
  });

  it('closes the right IST date, including 00:00 to 05:30 IST', () => {
    // Closing Tuesday blocks the 00:30 IST start; closing Monday, its UTC
    // date, does not.
    expect(earlyMorning(TUESDAY, ['2026-12-15'])).toBeNull();
    expect(earlyMorning(TUESDAY, ['2026-12-14'])).not.toBeNull();
    // And the whole early morning of a closed Tuesday offers nothing.
    const closed = slots({
      windows: [{ weekday: TUESDAY, startMinute: 0, endMinute: 330 }],
      durationMinutes: 30,
      from: '2026-12-14',
      to: '2026-12-16',
      closedDays: ['2026-12-15'],
    });
    expect(closed).toEqual([]);
  });

  it('treats a +05:30 start and the same instant in Z as one slot', () => {
    const windows = [{ weekday: TUESDAY, startMinute: 540, endMinute: 600 }];
    const ist = bookable({
      windows,
      durationMinutes: 30,
      startsAt: '2026-12-15T09:00:00+05:30',
    });
    const utc = bookable({
      windows,
      durationMinutes: 30,
      startsAt: '2026-12-15T03:30:00Z',
    });
    expect(ist).not.toBeNull();
    expect(ist).toEqual(utc);
  });
});
