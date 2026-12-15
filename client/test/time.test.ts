import { expect, it } from 'vitest';
import {
  durationLabel,
  emptyDayReason,
  expiresIn,
  localDate,
  localMinutes,
  localTime,
  timeRange,
  weekdayOf,
} from '../src/time';

it.each([
  [5, '5 min'],
  [30, '30 min'],
  [60, '1 h'],
  [90, '1 h 30 min'],
  [540, '9 h'],
  [0, '0 min'],
])('writes %i minutes as "%s"', (minutes, text) => {
  expect(durationLabel(minutes)).toBe(text);
});

const HOUR = 60 * 60 * 1000;
const now = Date.parse('2099-01-01T12:00:00Z');

it.each([
  [30 * 60 * 1000, 'expires in less than an hour'],
  [HOUR, 'expires in 1 hour'],
  [12 * HOUR, 'expires in 12 hours'],
  [47 * HOUR, 'expires in 47 hours'],
  [48 * HOUR, 'expires in 2 days'],
  [7 * 24 * HOUR, 'expires in 7 days'],
  [-HOUR, 'expired'],
])('says an invite %i ms from its end "%s"', (ahead, text) => {
  expect(expiresIn(new Date(now + ahead).toISOString(), now)).toBe(text);
});

it('numbers weekdays from Monday as 1 to Sunday as 7, like working hours', () => {
  expect(weekdayOf('2099-01-05')).toBe(1);
  expect(weekdayOf('2099-01-09')).toBe(5);
  expect(weekdayOf('2099-01-11')).toBe(7);
});

// Always IST, whatever zone the computer running the test is set to. CI runs
// this file with TZ set to India, UTC and New York.
it('shows an instant in IST, not in the computer zone', () => {
  // 19:00Z on the 4th is 00:30 IST on the 5th.
  expect(localDate('2099-01-04T19:00:00Z')).toBe('2099-01-05');
  expect(localTime('2099-01-04T19:00:00Z')).toBe('12:30 AM');
  expect(localMinutes('2099-01-04T19:00:00Z')).toBe(30);
  expect(timeRange('2099-01-05T03:30:00Z', '2099-01-05T04:00:00Z')).toBe(
    '9:00–9:30 AM',
  );
});

// Open Monday to Friday; today is Wednesday 7 January 2099.
it.each([
  ['a closed day, even today', '2099-01-10', '2099-01-10', false, 'Closed'],
  ['a closed past day', '2099-01-04', '2099-01-07', true, 'Closed'],
  ['a past open day', '2099-01-06', '2099-01-07', true, 'Already passed'],
  [
    'today, booked or not',
    '2099-01-07',
    '2099-01-07',
    true,
    'No more times today',
  ],
  [
    'a later day with bookings',
    '2099-01-08',
    '2099-01-07',
    true,
    'Fully booked',
  ],
  [
    'a later day with no bookings',
    '2099-01-08',
    '2099-01-07',
    false,
    'No free times for this service',
  ],
])('says why %s has no free time', (_, day, today, hasBookings, reason) => {
  const openWeekdays = [1, 2, 3, 4, 5];
  expect(emptyDayReason({ day, today, openWeekdays, hasBookings })).toBe(
    reason,
  );
});
