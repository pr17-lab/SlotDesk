import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { WARNING_DELAY_MS } from '../src/pages/PatientWarning';
import { routes } from '../src/routes';
import { fakeApi, type Booking, type Org, type Slot } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const room = { id: 'r1', name: 'Consultation room', timeZone: 'Asia/Kolkata' };
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };
const windows = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1020,
}));
// 09:00 on Monday 5 January 2099 in India.
const nineOClock: Slot = {
  startsAt: '2099-01-05T03:30:00Z',
  endsAt: '2099-01-05T04:00:00Z',
};
const LOOKUP = '/api/orgs/o1/patients/lookup';

function booking(id: string, changes: Partial<Booking> = {}): Booking {
  return {
    id,
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: '2098-03-02T03:30:00.000Z',
    endsAt: '2098-03-02T04:00:00.000Z',
    status: 'confirmed',
    customerName: 'Asha Rao',
    customerPhone: '98765 43210',
    customerEmail: null,
    createdAt: '2098-01-01T00:00:00.000Z',
    ...changes,
  };
}

function openAt(path: string, given: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    orgs: [owner],
    resources: [room],
    services: [consultation],
    windows,
    slots: [nineOClock],
    ...given,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return { api, router };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// The phone box in the booking dialog, with the dialog open.
async function openBookDialog(given: Parameters<typeof fakeApi>[0] = {}) {
  const opened = openAt('/orgs/o1/resources/r1?from=2099-01-05', given);
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  return { ...opened, dialog, phone: dialog.getByLabelText('Phone number') };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lookups = (api: ReturnType<typeof fakeApi>) =>
  api.callsTo('POST', LOOKUP);

// ---- the Patients page ----

async function search(phone: string) {
  await userEvent.type(await screen.findByLabelText('Phone number'), phone);
  await userEvent.click(screen.getByRole('button', { name: 'Look up' }));
}

it.each([
  ['owner', owner],
  ['staff', staff],
])('lets %s open the Patients page from the business page', async (_n, org) => {
  openAt('/orgs/o1', { orgs: [org] });

  await userEvent.click(
    await screen.findByRole('link', { name: 'Look up a patient' }),
  );

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Patients' }),
  ).toBeTruthy();
});

it('shows the history for a number, newest first, and keeps the number out of the address', async () => {
  const { api, router } = openAt('/orgs/o1/patients', {
    bookings: [
      booking('b1', { visit: 'done' }),
      booking('b2', {
        startsAt: '2098-04-06T03:30:00.000Z',
        endsAt: '2098-04-06T04:00:00.000Z',
        visit: 'no_show',
        source: 'public',
      }),
      booking('b3', {
        startsAt: '2098-05-04T03:30:00.000Z',
        endsAt: '2098-05-04T04:00:00.000Z',
        status: 'cancelled',
      }),
      booking('b9', { customerPhone: '91234 56789', customerName: 'Other' }),
    ],
  });

  await search('+91 98765 43210');

  const card = within(
    await screen.findByRole('region', { name: 'Bookings for +91 98765 43210' }),
  );
  expect(
    card.getByText('Asha Rao · 3 bookings · 1 visit · 1 no-show'),
  ).toBeTruthy();
  const rows = card.getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  // Newest first, in the room's own zone, with the year.
  expect(within(rows[0]).getByText(/Sun 4 May 2098, 9:00 AM IST/)).toBeTruthy();
  expect(within(rows[0]).getByText('Cancelled')).toBeTruthy();
  expect(within(rows[1]).getByText('No-show')).toBeTruthy();
  expect(within(rows[1]).getByText('Online')).toBeTruthy();
  expect(within(rows[2]).getByText('Seen')).toBeTruthy();
  expect(
    within(rows[2]).getByText('Consultation · Consultation room · Asha Rao'),
  ).toBeTruthy();
  expect(screen.queryByText('Other')).toBeNull();

  expect(lookups(api)).toHaveLength(1);
  expect(lookups(api)[0].body).toEqual({ phone: '+91 98765 43210' });
  // The number never reached the address bar.
  expect(router.state.location.pathname).toBe('/orgs/o1/patients');
  expect(router.state.location.search).toBe('');
});

it('says so when there are no bookings for a number', async () => {
  openAt('/orgs/o1/patients', { bookings: [booking('b1')] });

  await search('91234 56789');

  expect(
    await screen.findByText('No bookings found for this number.'),
  ).toBeTruthy();
  expect(screen.queryByRole('region', { name: /Bookings for/ })).toBeNull();
});

it("shows the server's words when the number is refused", async () => {
  const { api } = openAt('/orgs/o1/patients');
  api.failNext('POST', LOOKUP, 400, {
    error: 'Bad Request',
    details: [
      { path: 'phone', message: 'Enter a 10-digit Indian phone number.' },
    ],
  });

  await search('12345');

  expect(
    await screen.findByText('Enter a 10-digit Indian phone number.'),
  ).toBeTruthy();
});

it('lists every name under a shared number', async () => {
  openAt('/orgs/o1/patients', {
    bookings: [
      booking('b1', { customerName: 'Ravi Rao' }),
      booking('b2', {
        customerName: 'Asha Rao',
        startsAt: '2098-04-06T03:30:00.000Z',
        endsAt: '2098-04-06T04:00:00.000Z',
      }),
    ],
  });

  await search('9876543210');

  expect(
    await screen.findByText(
      'Asha Rao, Ravi Rao · 2 bookings · 0 visits · 0 no-shows',
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      '2 names are booked under this number. It may be shared by a family.',
    ),
  ).toBeTruthy();
});

it('says when it shows only the latest 100', async () => {
  const many = Array.from({ length: 101 }, (_, i) =>
    booking(`b${i}`, {
      startsAt: new Date(
        Date.UTC(2098, 0, 1, 3, 30) + i * 86_400_000,
      ).toISOString(),
      endsAt: new Date(
        Date.UTC(2098, 0, 1, 4, 0) + i * 86_400_000,
      ).toISOString(),
    }),
  );
  openAt('/orgs/o1/patients', { bookings: many });

  await search('9876543210');

  expect(
    await screen.findByText('Showing the latest 100 of 101.'),
  ).toBeTruthy();
  expect(
    within(screen.getByRole('region', { name: /Bookings for/ })).getAllByRole(
      'listitem',
    ),
  ).toHaveLength(100);
});

it('does not say "showing the latest" when everything is shown', async () => {
  openAt('/orgs/o1/patients', { bookings: [booking('b1')] });

  await search('9876543210');

  await screen.findByRole('region', { name: /Bookings for/ });
  expect(screen.queryByText(/Showing the latest/)).toBeNull();
});

// ---- the warning in the booking dialog ----

const WARNING = /This number has booked before as/;

it('warns once the number is complete, with every name and the counts', async () => {
  const { api, phone } = await openBookDialog({
    bookings: [
      booking('b1', { visit: 'done' }),
      booking('b2', { visit: 'done', customerName: 'Ravi Rao' }),
      booking('b3', { visit: 'done' }),
      booking('b4', { visit: 'no_show' }),
    ],
  });

  await userEvent.type(phone, '98765 43210');

  expect(
    await screen.findByText(
      'This number has booked before as Asha Rao, Ravi Rao · 3 visits, 1 no-show',
    ),
  ).toBeTruthy();
  // One request, with the number's last 10 digits.
  expect(lookups(api)).toHaveLength(1);
  expect(lookups(api)[0].body).toEqual({ phone: '9876543210' });
});

it.each([
  ['visits only', [{ visit: 'done' as const }], 'as Asha Rao · 1 visit'],
  [
    'a no-show only',
    [{ visit: 'no_show' as const }],
    'as Asha Rao · 1 no-show',
  ],
  ['nothing marked yet', [{}], 'as Asha Rao'],
])('words the counts for %s', async (_label, changes, text) => {
  const { phone } = await openBookDialog({
    bookings: changes.map((change, i) => booking(`b${i}`, change)),
  });

  await userEvent.type(phone, '9876543210');

  const note = await screen.findByText(WARNING);
  expect(note.textContent).toBe(`This number has booked before ${text}`);
});

it('finds the patient however the number is written', async () => {
  const { phone } = await openBookDialog({
    bookings: [booking('b1', { customerPhone: '098765-43210' })],
  });

  await userEvent.type(phone, '+91 98765 43210');

  expect(await screen.findByText(WARNING)).toBeTruthy();
});

it('looks nothing up for an incomplete number', async () => {
  const { api, phone } = await openBookDialog({ bookings: [booking('b1')] });

  await userEvent.type(phone, '98765 4321');
  await wait(WARNING_DELAY_MS + 200);

  expect(lookups(api)).toHaveLength(0);
  expect(screen.queryByText(WARNING)).toBeNull();
});

it('waits until typing stops: a number that passes through complete is not looked up', async () => {
  const { api, phone } = await openBookDialog({ bookings: [booking('b1')] });

  // The tenth digit makes a complete number, the eleventh breaks it again.
  await userEvent.type(phone, '98765432109');
  await wait(WARNING_DELAY_MS + 200);

  expect(lookups(api)).toHaveLength(0);
  expect(screen.queryByText(WARNING)).toBeNull();
});

it('keeps a polite live region on the page so the note is announced', async () => {
  const { phone } = await openBookDialog({ bookings: [booking('b1')] });
  const region = document.querySelector('[aria-live="polite"]');
  expect(region?.textContent).toBe('');

  await userEvent.type(phone, '9876543210');

  await screen.findByText(WARNING);
  expect(region?.textContent).toMatch(WARNING);
});

it('hides the note as soon as the number stops being complete', async () => {
  const { phone } = await openBookDialog({ bookings: [booking('b1')] });
  await userEvent.type(phone, '9876543210');
  await screen.findByText(WARNING);

  await userEvent.type(phone, '{Backspace}');

  expect(screen.queryByText(WARNING)).toBeNull();
});

it("does not show one number's note while the next number is still being looked up", async () => {
  const { api, phone } = await openBookDialog({
    bookings: [
      booking('b1', {
        customerName: 'First Patient',
        customerPhone: '98765 43210',
      }),
      booking('b2', {
        customerName: 'Second Patient',
        customerPhone: '91234 56789',
      }),
    ],
  });
  await userEvent.type(phone, '9876543210');
  await screen.findByText(/as First Patient/);
  const release = api.hold('POST', LOOKUP);

  await userEvent.clear(phone);
  await userEvent.type(phone, '91234 56789');
  await waitFor(() => expect(lookups(api)).toHaveLength(2));

  // The second answer is on its way: the first note must be gone.
  expect(screen.queryByText(/as First Patient/)).toBeNull();
  release();
  expect(await screen.findByText(/as Second Patient/)).toBeTruthy();
});

it('says nothing for a new number', async () => {
  const { api, phone } = await openBookDialog({ bookings: [booking('b1')] });

  await userEvent.type(phone, '91234 56789');
  await waitFor(() => expect(lookups(api)).toHaveLength(1));
  await wait(100);

  expect(screen.queryByText(WARNING)).toBeNull();
});

it.each([
  [500, { error: 'Internal Server Error' }],
  [429, { error: 'Too Many Requests' }],
])(
  'stays quiet, and still books, when the lookup fails with %s',
  async (status, body) => {
    const { api, dialog, phone } = await openBookDialog({
      bookings: [booking('b1')],
    });
    api.failNext('POST', LOOKUP, status, body);

    await userEvent.type(phone, '9876543210');
    await waitFor(() => expect(lookups(api)).toHaveLength(1));
    await wait(100);

    expect(screen.queryByText(WARNING)).toBeNull();
    expect(dialog.queryByRole('alert')).toBeNull();
    await userEvent.type(dialog.getByLabelText("Patient's name"), 'Asha Rao');
    await userEvent.click(dialog.getByRole('button', { name: 'Book' }));
    expect(
      await screen.findByText('Booked: Asha Rao, Mon 5 Jan, 9:00 AM'),
    ).toBeTruthy();
  },
);

it('never delays the Book button: a slow lookup does not block booking', async () => {
  const { api, dialog, phone } = await openBookDialog({
    bookings: [booking('b1')],
  });
  const release = api.hold('POST', LOOKUP);

  await userEvent.type(phone, '9876543210');
  await waitFor(() => expect(lookups(api)).toHaveLength(1));
  const book = dialog.getByRole('button', {
    name: 'Book',
  }) as HTMLButtonElement;
  expect(book.disabled).toBe(false);
  await userEvent.type(dialog.getByLabelText("Patient's name"), 'Asha Rao');
  await userEvent.click(book);

  expect(
    await screen.findByText('Booked: Asha Rao, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
  release();
});

it('ignores a slow answer for an earlier number', async () => {
  const { dialog, phone } = await openBookDialog({
    bookings: [
      booking('b1', {
        customerName: 'First Patient',
        customerPhone: '98765 43210',
      }),
      booking('b2', {
        customerName: 'Second Patient',
        customerPhone: '91234 56789',
      }),
    ],
  });
  // The answer for the first number is held back until the second is shown.
  const realFetch = fetch;
  const asked: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/patients/lookup')) {
      const sent = JSON.parse(String(init?.body)).phone as string;
      asked.push(sent);
      if (sent === '9876543210') await gate;
    }
    return realFetch(path, init);
  });

  await userEvent.type(phone, '9876543210');
  await waitFor(() => expect(asked).toEqual(['9876543210']));
  await userEvent.clear(phone);
  await userEvent.type(phone, '91234 56789');
  expect(await screen.findByText(/as Second Patient/)).toBeTruthy();
  release();
  await wait(100);

  expect(screen.getByText(/as Second Patient/)).toBeTruthy();
  // The schedule behind the dialog also lists names, so look in the dialog.
  expect(dialog.queryByText(/First Patient/)).toBeNull();
});

it('never looks a number up on the public booking page', async () => {
  const { api } = openAt('/book/northside', {
    orgs: [{ ...owner, bookingSlug: 'northside', contactPhone: '98765 43210' }],
    bookings: [booking('b1')],
  });
  await screen.findByRole('heading', { level: 1 });

  await wait(WARNING_DELAY_MS + 200);

  expect(lookups(api)).toHaveLength(0);
  expect(api.calls.some((call) => call.path.includes('/patients/'))).toBe(
    false,
  );
});
