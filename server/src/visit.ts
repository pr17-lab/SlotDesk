// The visit state machine: what the front desk may record about a confirmed
// booking. Pure, so every move can be tested without a database. The caller
// supplies the clock (the database's now()).

export const VISITS = ['expected', 'arrived', 'done', 'no_show'] as const;
export type Visit = (typeof VISITS)[number];

// Arrived may be pressed this long before the start: early patients, and a
// walk-in booked into the next free slot.
export const ARRIVED_EARLY_MINUTES = 120;

export type VisitChange =
  | { result: 'ok' }
  // Already in that state: a retry or a double press, answered like success.
  | { result: 'same' }
  | {
      result: 'refused';
      reason: 'cancelled' | 'tooEarlyArrived' | 'tooEarlyNoShow' | 'notAllowed';
    };

// The moves, and nothing else. Undo is the move back.
const ALLOWED: Record<Visit, readonly Visit[]> = {
  expected: ['arrived', 'no_show'],
  arrived: ['done', 'expected'],
  done: ['arrived'],
  no_show: ['expected'],
};

export function changeVisit(
  booking: { status: 'confirmed' | 'cancelled'; visit: Visit; startsAt: Date },
  target: Visit,
  now: Date,
): VisitChange {
  if (booking.status !== 'confirmed') {
    return { result: 'refused', reason: 'cancelled' };
  }
  if (booking.visit === target) return { result: 'same' };
  if (!ALLOWED[booking.visit].includes(target)) {
    return { result: 'refused', reason: 'notAllowed' };
  }
  // Only the two moves out of 'expected' depend on the clock.
  if (booking.visit === 'expected') {
    const start = booking.startsAt.getTime();
    if (
      target === 'arrived' &&
      now.getTime() < start - ARRIVED_EARLY_MINUTES * 60_000
    ) {
      return { result: 'refused', reason: 'tooEarlyArrived' };
    }
    if (target === 'no_show' && now.getTime() < start) {
      return { result: 'refused', reason: 'tooEarlyNoShow' };
    }
  }
  return { result: 'ok' };
}
