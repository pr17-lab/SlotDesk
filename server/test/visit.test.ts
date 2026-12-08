// The visit state machine, every move, no database. The clock is passed in.
import { describe, expect, it } from 'vitest';
import {
  ARRIVED_EARLY_MINUTES,
  changeVisit,
  VISITS,
  type Visit,
  type VisitChange,
} from '../src/visit.js';

const START = new Date('2099-01-05T10:00:00Z');
const minutes = (m: number) => new Date(START.getTime() + m * 60_000);

const booking = (
  visit: Visit,
  status: 'confirmed' | 'cancelled' = 'confirmed',
) => ({
  status,
  visit,
  startsAt: START,
});

// The six moves the front desk may make, and no others.
const ALLOWED = new Set([
  'expected>arrived',
  'expected>no_show',
  'arrived>done',
  'arrived>expected',
  'done>arrived',
  'no_show>expected',
]);

describe('changeVisit: every pair, with the clock far past the start', () => {
  const late = minutes(600);
  const pairs = VISITS.flatMap((from) =>
    VISITS.map((to) => [from, to] as const),
  );

  it.each(pairs)('%s to %s', (from, to) => {
    const change = changeVisit(booking(from), to, late);
    if (from === to) {
      expect(change).toEqual({ result: 'same' });
    } else if (ALLOWED.has(`${from}>${to}`)) {
      expect(change).toEqual({ result: 'ok' });
    } else {
      expect(change).toEqual({ result: 'refused', reason: 'notAllowed' });
    }
  });
});

describe('changeVisit: the clock', () => {
  it('allows arrived exactly 2 hours before the start', () => {
    expect(ARRIVED_EARLY_MINUTES).toBe(120);
    expect(changeVisit(booking('expected'), 'arrived', minutes(-120))).toEqual({
      result: 'ok',
    });
  });

  it('refuses arrived one millisecond earlier than that', () => {
    const now = new Date(minutes(-120).getTime() - 1);
    expect(changeVisit(booking('expected'), 'arrived', now)).toEqual({
      result: 'refused',
      reason: 'tooEarlyArrived',
    });
  });

  it('allows no-show exactly at the start', () => {
    expect(changeVisit(booking('expected'), 'no_show', minutes(0))).toEqual({
      result: 'ok',
    });
  });

  it('refuses no-show one millisecond before the start', () => {
    const now = new Date(START.getTime() - 1);
    expect(changeVisit(booking('expected'), 'no_show', now)).toEqual({
      result: 'refused',
      reason: 'tooEarlyNoShow',
    });
  });

  it('has no upper limit: a visit can be marked a day later', () => {
    expect(
      changeVisit(booking('expected'), 'no_show', minutes(24 * 60)),
    ).toEqual({ result: 'ok' });
  });

  it('lets every undo and the done step ignore the clock', () => {
    const early = minutes(-60 * 24 * 30);
    for (const [from, to] of [
      ['arrived', 'done'],
      ['arrived', 'expected'],
      ['done', 'arrived'],
      ['no_show', 'expected'],
    ] as const) {
      expect(changeVisit(booking(from), to, early)).toEqual({ result: 'ok' });
    }
  });
});

describe('changeVisit: a cancelled booking', () => {
  it.each(VISITS)('refuses every move to %s', (to) => {
    const change: VisitChange = changeVisit(
      booking('expected', 'cancelled'),
      to,
      minutes(600),
    );
    expect(change).toEqual({ result: 'refused', reason: 'cancelled' });
  });
});
