import { expect, it } from 'vitest';
import { durationLabel, expiresIn, weekdayOf, zoneName } from '../src/time';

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

it('names a time zone in full words', () => {
  expect(zoneName('Asia/Kolkata')).toBe('India Standard Time');
  expect(zoneName('UTC')).toBe('Coordinated Universal Time');
});
