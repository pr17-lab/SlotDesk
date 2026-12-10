import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Booking, type Org } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const room = { id: 'r1', name: 'Dr Mehta', timeZone: 'Asia/Kolkata' };
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };
const windows = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1020,
}));

// Monday 5 January 2099, 12:00 PM in India.
const NOW = '2099-01-05T06:30:00Z';

// An instant from an India (UTC+5:30) time on that Monday.
function india(time: string, plusMinutes = 0) {
  const [hour, minute] = time.split(':').map(Number);
  const utc = Date.UTC(2099, 0, 5, hour, minute + plusMinutes);
  return new Date(utc - 330 * 60000).toISOString();
}

function bookingAt(
  id: string,
  time: string,
  customerName: string,
  changes: Partial<Booking> = {},
): Booking {
  return {
    id,
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: india(time),
    endsAt: india(time, 30),
    status: 'confirmed',
    customerName,
    customerPhone: '98765 43210',
    customerEmail: null,
    createdAt: '2099-01-01T00:00:00.000Z',
    ...changes,
  };
}

// Started 10:00 AM, starting 1:00 PM (in one hour), starting 4:00 PM (in four).
const past = bookingAt('b1', '10:00', 'Priya');
const soon = bookingAt('b2', '13:00', 'Asha Rao');
const later = bookingAt('b3', '16:00', 'Dev');

function open(path: string, given: { org?: Org; bookings?: Booking[] } = {}) {
  const api = fakeApi({
    orgs: [given.org ?? owner],
    resources: [room],
    services: [consultation],
    windows,
    // Copies: the fake changes a booking's visit in place.
    bookings: (given.bookings ?? [past, soon, later]).map((b) => ({ ...b })),
  });
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
  return api;
}

const openToday = (given: Parameters<typeof open>[1] = {}) =>
  open('/orgs/o1', given);

// The list item of one patient on the Today section.
async function patient(name: string) {
  const today = await screen.findByRole('region', { name: 'Today' });
  const item = within(today)
    .getAllByRole('listitem')
    .find((li) => li.textContent?.includes(name) && !li.querySelector('li'));
  if (!item) throw new Error(`No row for ${name}`);
  return within(item);
}

const visitPath = (id: string) => `/api/orgs/o1/bookings/${id}/visit`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('offers Arrived from two hours before the start and No-show only after it', async () => {
  openToday();

  // Started two hours ago: both.
  const started = await patient('Priya');
  expect(started.getByRole('button', { name: 'Arrived: Priya' })).toBeTruthy();
  expect(started.getByRole('button', { name: 'No-show: Priya' })).toBeTruthy();
  // Starts in an hour: Arrived, but it is too early to be a no-show.
  const upcoming = await patient('Asha Rao');
  expect(
    upcoming.getByRole('button', { name: 'Arrived: Asha Rao' }),
  ).toBeTruthy();
  expect(upcoming.queryByRole('button', { name: /No-show/ })).toBeNull();
  // Starts in four hours: nothing yet, and no label.
  const far = await patient('Dev');
  expect(far.queryByRole('button')).toBeNull();
  expect(far.queryByText(/Waiting|Seen|No-show/)).toBeNull();
});

it('marks a patient as arrived, then seen, with Undo each time', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const api = openToday();

  await user.click(
    (await patient('Asha Rao')).getByRole('button', {
      name: 'Arrived: Asha Rao',
    }),
  );
  expect(api.callsTo('PUT', visitPath('b2'))[0]!.body).toEqual({
    visit: 'arrived',
  });
  // The list is read again; Arrived gives way to Done and Undo.
  const waiting = await patient('Asha Rao');
  await waitFor(() => expect(waiting.getByText('Waiting')).toBeTruthy());
  expect(waiting.queryByRole('button', { name: /^Arrived/ })).toBeNull();

  await user.click(waiting.getByRole('button', { name: 'Done: Asha Rao' }));
  expect(api.callsTo('PUT', visitPath('b2'))[1]!.body).toEqual({
    visit: 'done',
  });
  const seen = await patient('Asha Rao');
  await waitFor(() => expect(seen.getByText('Seen')).toBeTruthy());
  expect(seen.queryByRole('button', { name: /^Done/ })).toBeNull();

  await user.click(seen.getByRole('button', { name: 'Undo: Asha Rao' }));
  expect(api.callsTo('PUT', visitPath('b2'))[2]!.body).toEqual({
    visit: 'arrived',
  });
});

it('marks a no-show and undoes it back to expected', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const api = openToday();

  await user.click(
    (await patient('Priya')).getByRole('button', { name: 'No-show: Priya' }),
  );
  expect(api.callsTo('PUT', visitPath('b1'))[0]!.body).toEqual({
    visit: 'no_show',
  });
  const marked = await patient('Priya');
  await waitFor(() =>
    expect(marked.getByRole('button', { name: 'Undo: Priya' })).toBeTruthy(),
  );
  expect(marked.getByText('No-show')).toBeTruthy();
  expect(marked.queryByRole('button', { name: /^Arrived/ })).toBeNull();

  await user.click(marked.getByRole('button', { name: 'Undo: Priya' }));
  expect(api.callsTo('PUT', visitPath('b1'))[1]!.body).toEqual({
    visit: 'expected',
  });
  const again = await patient('Priya');
  await waitFor(() =>
    expect(again.getByRole('button', { name: 'Arrived: Priya' })).toBeTruthy(),
  );
});

it("shows the server's reason when it refuses the change", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const api = openToday();
  api.failNext('PUT', visitPath('b2'), 409, {
    error: 'Too early to mark arrived',
  });

  await user.click(
    (await patient('Asha Rao')).getByRole('button', {
      name: 'Arrived: Asha Rao',
    }),
  );
  expect(await screen.findByText('Too early to mark arrived')).toBeTruthy();
  // Nothing changed: Arrived is still offered.
  expect(
    (await patient('Asha Rao')).getByRole('button', {
      name: 'Arrived: Asha Rao',
    }),
  ).toBeTruthy();
});

it('lets staff mark visits too', async () => {
  openToday({ org: staff });

  expect(
    (await patient('Asha Rao')).getByRole('button', {
      name: 'Arrived: Asha Rao',
    }),
  ).toBeTruthy();
});

it('keeps the buttons above the row link, so a press does not open the room', async () => {
  openToday();

  const button = (await patient('Asha Rao')).getByRole('button', {
    name: 'Arrived: Asha Rao',
  });
  expect(button.closest('div')!.className).toContain('relative');
});

it('shows the label on the schedule list, with no buttons, and hides Cancel once marked', async () => {
  open('/orgs/o1/resources/r1?from=2099-01-05', {
    bookings: [
      { ...past, visit: 'done' },
      { ...soon, visit: 'arrived' },
      { ...later, visit: 'no_show' },
      bookingAt('b4', '17:00', 'Meera'),
    ],
  });

  const list = within(
    await screen.findByRole('region', { name: 'All bookings this week' }),
  );
  const row = (name: string) =>
    within(
      list.getByText(name).closest('li') as HTMLElement, // the booking's row
    );
  expect(row('Priya').getByText('Seen')).toBeTruthy();
  expect(row('Asha Rao').getByText('Waiting')).toBeTruthy();
  expect(row('Dev').getByText('No-show')).toBeTruthy();
  // A marked visit can't be cancelled until it is undone.
  for (const name of ['Priya', 'Asha Rao', 'Dev']) {
    expect(row(name).queryByRole('button', { name: /^Cancel/ })).toBeNull();
  }
  // An expected one shows no label and can still be cancelled.
  expect(row('Meera').queryByText(/Waiting|Seen|No-show/)).toBeNull();
  expect(row('Meera').getByRole('button', { name: /^Cancel/ })).toBeTruthy();
  expect(
    list.queryByRole('button', { name: /^(Arrived|Done|Undo)/ }),
  ).toBeNull();
});
