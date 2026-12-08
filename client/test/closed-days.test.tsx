import { fireEvent, render, screen, within } from '@testing-library/react';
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
const closedPath = '/api/orgs/o1/resources/r1/closed-days';

// An instant from an India (UTC+5:30) date and time.
function india(day: string, time: string, plusMinutes = 0) {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const utc = Date.UTC(year, month - 1, date, hour, minute + plusMinutes);
  return new Date(utc - 330 * 60000).toISOString();
}

function bookingAt(
  id: string,
  day: string,
  time: string,
  changes: Partial<Booking> = {},
): Booking {
  return {
    id,
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: india(day, time),
    endsAt: india(day, time, 30),
    status: 'confirmed',
    customerName: 'Ravi',
    customerPhone: '98765 43210',
    customerEmail: null,
    createdAt: '2099-01-01T00:00:00.000Z',
    ...changes,
  };
}

// Monday 5 January 2099, 12:00 PM in India.
const NOW = '2099-01-05T06:30:00Z';

function open(
  given: { org?: Org; closedDays?: string[]; bookings?: Booking[] } = {},
) {
  const api = fakeApi({
    orgs: [given.org ?? owner],
    resources: [room],
    services: [consultation],
    windows,
    closedDays: given.closedDays,
    bookings: given.bookings,
  });
  render(
    <RouterProvider
      router={createMemoryRouter(routes, {
        initialEntries: ['/orgs/o1/resources/r1?from=2099-01-05'],
      })}
    />,
  );
  return api;
}

const card = (title: string) =>
  within(screen.getByRole('region', { name: title }));
const dayColumn = (header: string) =>
  within(
    screen
      .getByRole('heading', { level: 3, name: new RegExp(`^${header}`) })
      .closest('li') as HTMLElement, // the header sits inside its day's <li>
  );
const waitForPage = () => screen.findByRole('heading', { name: 'Dr Mehta' });
const setDate = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows the Days off card to the owner and to staff', async () => {
  open({ org: staff });

  await waitForPage();
  expect(
    card('Days off').getByRole('button', { name: 'Close these days' }),
  ).toBeTruthy();
  // The weekly hours stay owner-only.
  expect(
    screen.queryByRole('button', { name: 'Save working hours' }),
  ).toBeNull();
});

it('says so when no days off are coming up', async () => {
  open();

  await waitForPage();
  expect(card('Days off').getByText('No days off coming up.')).toBeTruthy();
});

it('lists the coming closed days, each with a Reopen button', async () => {
  open({ closedDays: ['2099-01-06', '2099-02-10'] });

  await waitForPage();
  const days = card('Days off');
  expect(days.getByText('Tue 6 Jan')).toBeTruthy();
  expect(days.getByText('Tue 10 Feb')).toBeTruthy();
  expect(days.getByRole('button', { name: 'Reopen Tue 6 Jan' })).toBeTruthy();
});

it('closes one day when To is left empty, and lists it', async () => {
  const api = open();

  await waitForPage();
  setDate('From', '2099-01-07');
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Close these days' }),
  );

  expect(await card('Days off').findByText('Closed Wed 7 Jan')).toBeTruthy();
  expect(api.callsTo('POST', closedPath)[0].body).toEqual({
    from: '2099-01-07',
    to: '2099-01-07',
  });
  expect(card('Days off').getByText('Wed 7 Jan')).toBeTruthy();
});

it('closes a range of days', async () => {
  const api = open();

  await waitForPage();
  setDate('From', '2099-01-07');
  setDate('To (leave empty for one day)', '2099-01-09');
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Close these days' }),
  );

  expect(
    await card('Days off').findByText('Closed Wed 7 Jan to Fri 9 Jan'),
  ).toBeTruthy();
  expect(api.callsTo('POST', closedPath)[0].body).toEqual({
    from: '2099-01-07',
    to: '2099-01-09',
  });
});

it('keeps the date fields inside the days the server accepts', async () => {
  open();

  await waitForPage();
  const from = screen.getByLabelText('From') as HTMLInputElement;
  // Today in India is 5 Jan 2099; the server allows 365 days ahead.
  expect(from.min).toBe('2099-01-05');
  expect(from.max).toBe('2100-01-05');
  expect(from.required).toBe(true);
});

it('warns, per day, about bookings still on a day that was just closed', async () => {
  open({
    bookings: [
      bookingAt('b1', '2099-01-06', '10:00'),
      bookingAt('b2', '2099-01-06', '11:00', { customerName: 'Asha' }),
      bookingAt('b3', '2099-01-07', '10:00'),
      // Cancelled ones are not counted by the server.
      bookingAt('b4', '2099-01-08', '10:00', { status: 'cancelled' }),
    ],
  });

  await waitForPage();
  setDate('From', '2099-01-06');
  setDate('To (leave empty for one day)', '2099-01-08');
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Close these days' }),
  );

  const days = card('Days off');
  expect(
    await days.findByText(
      '2 bookings are still on Tue 6 Jan. Call these patients, then cancel them.',
    ),
  ).toBeTruthy();
  expect(
    days.getByText(
      '1 booking is still on Wed 7 Jan. Call this patient, then cancel it.',
    ),
  ).toBeTruthy();
  expect(days.queryByText(/Thu 8 Jan\./)).toBeNull();
  const link = days.getByRole('link', {
    name: 'Show Tue 6 Jan on the schedule',
  });
  expect(link.getAttribute('href')).toBe(
    '/orgs/o1/resources/r1?from=2099-01-06',
  );
});

it('reopens a day and tells the person', async () => {
  const api = open({ closedDays: ['2099-01-06'] });

  await waitForPage();
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Reopen Tue 6 Jan' }),
  );

  expect(await card('Days off').findByText('Reopened Tue 6 Jan')).toBeTruthy();
  expect(api.callsTo('DELETE', `${closedPath}/2099-01-06`)).toHaveLength(1);
  expect(
    card('Days off').queryByRole('button', { name: 'Reopen Tue 6 Jan' }),
  ).toBeNull();
});

it('lets staff close and reopen days too', async () => {
  const api = open({ org: staff, closedDays: ['2099-01-06'] });

  await waitForPage();
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Reopen Tue 6 Jan' }),
  );

  expect(await card('Days off').findByText('Reopened Tue 6 Jan')).toBeTruthy();
  expect(api.callsTo('DELETE', `${closedPath}/2099-01-06`)).toHaveLength(1);
});

it('explains a refused close in plain words', async () => {
  const api = open();
  api.failNext('POST', closedPath, 400, {
    error: 'Bad Request',
    details: [{ path: 'to', message: 'The range must be at most 31 days' }],
  });

  await waitForPage();
  setDate('From', '2099-01-07');
  await userEvent.click(
    card('Days off').getByRole('button', { name: 'Close these days' }),
  );

  expect((await card('Days off').findByRole('alert')).textContent).toBe(
    'Pick dates from today onwards, at most 31 days in a row and within the next year.',
  );
});

it('marks a closed day in the schedule and keeps its bookings, flagged', async () => {
  open({
    closedDays: ['2099-01-06'],
    bookings: [
      bookingAt('b1', '2099-01-06', '10:00'),
      bookingAt('b2', '2099-01-06', '11:00', {
        customerName: 'Asha',
        status: 'cancelled',
      }),
    ],
  });

  await waitForPage();
  const tuesday = dayColumn('Tue 6 Jan');
  expect(tuesday.getByText('Closed')).toBeTruthy();
  expect(tuesday.getByText('Booked 10:00–10:30 AM, Ravi')).toBeTruthy();
  expect(tuesday.getByText('Day closed')).toBeTruthy();
  // An open day shows no such flag.
  expect(dayColumn('Wed 7 Jan').queryByText('Day closed')).toBeNull();
});

it('flags only confirmed bookings on a closed day in the week list', async () => {
  open({
    closedDays: ['2099-01-06'],
    bookings: [
      bookingAt('b1', '2099-01-06', '10:00'),
      bookingAt('b2', '2099-01-06', '11:00', {
        customerName: 'Asha',
        status: 'cancelled',
      }),
      bookingAt('b3', '2099-01-07', '10:00', { customerName: 'Dev' }),
    ],
  });

  await waitForPage();
  const list = card('All bookings this week');
  expect(list.getAllByText('Day closed')).toHaveLength(1);
  const ravi = list.getByText('Ravi').closest('li') as HTMLElement; // the name sits in its row's <li>
  expect(within(ravi).getByText('Day closed')).toBeTruthy();
});
