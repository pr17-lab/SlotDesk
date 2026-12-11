import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { WARNING_DELAY_MS } from '../src/pages/PatientWarning';
import { fakeApi, type Booking, type Org } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const mehta = { id: 'r1', name: 'Dr. Mehta', timeZone: 'Asia/Kolkata' };
const rao = { id: 'r2', name: 'Dr. Rao', timeZone: 'Asia/Kolkata' };
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };
const checkup = { id: 's2', name: 'Check-up', durationMinutes: 15 };
const windows = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1020,
}));

// Monday 5 January 2099, 12:00 PM in India.
const NOW = '2099-01-05T06:30:00Z';
// 12:15 PM in India, the start the fake gives a walk-in.
const WALK_IN_START = '2099-01-05T06:45:00Z';
const WALK_IN = '/api/orgs/o1/bookings/walk-in';

const earlier: Booking = {
  id: 'b1',
  resourceId: 'r1',
  serviceId: 's1',
  startsAt: '2099-01-05T04:30:00Z',
  endsAt: '2099-01-05T05:00:00Z',
  status: 'confirmed',
  visit: 'done',
  customerName: 'Asha Rao',
  customerPhone: '98765 43210',
  customerEmail: null,
  source: 'staff',
  createdAt: '2099-01-01T00:00:00.000Z',
};

function open(given: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    orgs: [owner],
    resources: [mehta, rao],
    services: [consultation],
    windows,
    walkInStart: WALK_IN_START,
    ...given,
  });
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: ['/orgs/o1'] })}
    />,
  );
  return api;
}

const todayRegion = () => screen.findByRole('region', { name: 'Today' });

async function openDialog(doctor = 'Dr. Mehta') {
  await userEvent.click(
    await screen.findByRole('button', { name: `Walk-in: ${doctor}` }),
  );
  return screen.findByRole('dialog', { name: `Walk-in for ${doctor}` });
}

async function fillAndBook(dialog: HTMLElement) {
  await userEvent.type(
    within(dialog).getByLabelText("Patient's name"),
    'Asha Rao',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Book walk-in' }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('gives every doctor a Walk-in button, to owner and staff alike', async () => {
  open({ orgs: [staff] });

  expect(
    await screen.findByRole('button', { name: 'Walk-in: Dr. Mehta' }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Walk-in: Dr. Rao' })).toBeTruthy();
});

it('offers no Walk-in on a day off, on a day with no hours, or with no service', async () => {
  open({ closedDays: ['2099-01-05'], windowsByResource: { r2: [] } });
  await todayRegion();
  expect(screen.queryByRole('button', { name: /^Walk-in/ })).toBeNull();
});

it('offers no Walk-in before a service is added', async () => {
  open({ services: [] });
  await todayRegion();
  expect(screen.queryByRole('button', { name: /^Walk-in/ })).toBeNull();
});

it('books the walk-in in one request and says the time it got', async () => {
  const api = open();
  const dialog = await openDialog();

  // The only service is already chosen.
  const service = within(dialog).getByLabelText('Service') as HTMLSelectElement;
  expect(service.value).toBe('s1');

  await fillAndBook(dialog);

  expect(
    await screen.findByText('Walk-in booked: Asha Rao, 12:15 PM'),
  ).toBeTruthy();
  // One request, with no start time: the server picks it.
  expect(api.callsTo('POST', WALK_IN)).toHaveLength(1);
  expect(api.callsTo('POST', WALK_IN)[0]!.body).toEqual({
    resourceId: 'r1',
    serviceId: 's1',
    customerName: 'Asha Rao',
    customerPhone: '98765 43210',
  });
  // The dialog is gone and the list shows the patient as waiting.
  expect(screen.queryByRole('dialog')).toBeNull();
  const today = await todayRegion();
  await waitFor(() => expect(within(today).getByText('Waiting')).toBeTruthy());
});

it('asks which service when there are several', async () => {
  const api = open({ services: [consultation, checkup] });
  const dialog = await openDialog();

  const service = within(dialog).getByLabelText('Service') as HTMLSelectElement;
  expect(service.value).toBe('');
  await userEvent.selectOptions(service, 's2');
  await fillAndBook(dialog);

  await screen.findByText('Walk-in booked: Asha Rao, 12:15 PM');
  expect(api.callsTo('POST', WALK_IN)[0]!.body).toMatchObject({
    serviceId: 's2',
  });
});

it('says so in plain words when the doctor has no free time', async () => {
  const api = open({ walkInStart: undefined });
  const dialog = await openDialog('Dr. Rao');

  await fillAndBook(dialog);

  expect(
    await within(dialog).findByText(
      'Dr. Rao has no free time in the next 2 hours',
    ),
  ).toBeTruthy();
  // Still open, ready to try again; nothing was booked.
  expect(
    (
      within(dialog).getByRole('button', {
        name: 'Book walk-in',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  expect(screen.queryByText(/Walk-in booked/)).toBeNull();
  expect(api.callsTo('POST', WALK_IN)).toHaveLength(1);
});

it('tells the desk to try again when the time was just taken', async () => {
  const api = open();
  api.failNext('POST', WALK_IN, 409, { error: 'Conflict' });
  const dialog = await openDialog();

  await fillAndBook(dialog);

  expect(
    await within(dialog).findByText('That time was just taken. Try again.'),
  ).toBeTruthy();
});

it("shows a field message from the server's 400", async () => {
  const api = open();
  api.failNext('POST', WALK_IN, 400, {
    error: 'Bad Request',
    details: [
      { path: 'customerPhone', message: 'Enter a 10-digit mobile number' },
    ],
  });
  const dialog = await openDialog();

  await fillAndBook(dialog);

  expect(
    await within(dialog).findByText('Enter a 10-digit mobile number'),
  ).toBeTruthy();
});

it('disables the button and says Booking… while the request runs', async () => {
  const api = open();
  const release = api.hold('POST', WALK_IN);
  const dialog = await openDialog();

  await fillAndBook(dialog);

  const button = await within(dialog).findByRole('button', {
    name: 'Booking…',
  });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  release();
  await screen.findByText('Walk-in booked: Asha Rao, 12:15 PM');
});

it('shows the "booked before" note for a known number', async () => {
  open({ bookings: [earlier] });
  const dialog = await openDialog();

  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );

  expect(
    await within(dialog).findByText(
      'This number has booked before as Asha Rao · 1 visit',
      {},
      { timeout: WARNING_DELAY_MS + 2000 },
    ),
  ).toBeTruthy();
});

it('starts a new walk-in with a clean dialog after a booking', async () => {
  open();
  await fillAndBook(await openDialog());
  await screen.findByText('Walk-in booked: Asha Rao, 12:15 PM');

  const again = await openDialog();

  expect(within(again).queryByText(/Walk-in booked/)).toBeNull();
  expect(
    (within(again).getByLabelText("Patient's name") as HTMLInputElement).value,
  ).toBe('');
});
