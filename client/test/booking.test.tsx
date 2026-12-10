import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Booking, type Org, type Slot } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const room = { id: 'r1', name: 'Consultation room', timeZone: 'Asia/Kolkata' };
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };
const longVisit = { id: 's2', name: 'Long visit', durationMinutes: 60 };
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

function booking(changes: Partial<Booking> = {}): Booking {
  return {
    id: 'b1',
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: '2099-01-05T03:30:00.000Z',
    endsAt: '2099-01-05T04:00:00.000Z',
    status: 'confirmed',
    customerName: 'Ravi',
    customerPhone: '98765 43210',
    customerEmail: 'ravi@example.com',
    createdAt: '2099-01-01T00:00:00.000Z',
    ...changes,
  };
}

function open(
  given: {
    org?: Org;
    services?: (typeof consultation)[];
    bookings?: Booking[];
    slots?: Slot[];
  } = {},
  query = '?from=2099-01-05',
) {
  const api = fakeApi({
    orgs: [given.org ?? owner],
    resources: [room],
    services: given.services ?? [consultation, longVisit],
    windows,
    bookings: given.bookings,
    slots: given.slots,
  });
  render(
    <RouterProvider
      router={createMemoryRouter(routes, {
        initialEntries: [`/orgs/o1/resources/r1${query}`],
      })}
    />,
  );
  return api;
}

const card = (title: string) =>
  within(screen.getByRole('region', { name: title }));

// One day's column in the grid, found by its header.
const column = (header: string) =>
  within(
    screen
      .getByRole('heading', { level: 3, name: new RegExp(`^${header}`) })
      .closest('li') as HTMLElement, // the header sits inside its day's <li>
  );

const paths = (api: ReturnType<typeof fakeApi>) =>
  api.calls.map((call) => call.path);

// Pins "today" without stopping timers, so userEvent still works.
function pinClock(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const bookingsPath = '/api/orgs/o1/bookings';
const availabilityPath = '/api/orgs/o1/resources/r1/availability';

it('uses the resource-zone date for today when there is no from', async () => {
  pinClock('2099-01-04T19:00:00Z');
  const api = open({}, '');

  await screen.findByRole('heading', { name: 'Consultation room' });
  expect(paths(api)).toContain(
    `${bookingsPath}?resourceId=r1&from=2099-01-05&to=2099-01-11`,
  );
  expect(paths(api)).toContain(
    `${availabilityPath}?serviceId=s1&from=2099-01-05&to=2099-01-11`,
  );
});

it('reads the service from the URL and shows it in the select', async () => {
  const api = open({}, '?from=2099-01-05&service=s2');

  await screen.findByRole('heading', { name: 'Consultation room' });
  expect(paths(api)).toContain(
    `${availabilityPath}?serviceId=s2&from=2099-01-05&to=2099-01-11`,
  );
  const select = screen.getByLabelText('Service') as HTMLSelectElement;
  expect(select.selectedOptions[0].textContent).toContain('Long visit');
});

it('falls back to today when from is not a date', async () => {
  pinClock('2099-01-04T19:00:00Z');
  const api = open({}, '?from=junk');

  await screen.findByRole('heading', { name: 'Consultation room' });
  expect(paths(api)).toContain(
    `${bookingsPath}?resourceId=r1&from=2099-01-05&to=2099-01-11`,
  );
});

it('shows seven day columns and a free slot as a button', async () => {
  open({ slots: [nineOClock] });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const headers = card('Schedule')
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.firstChild?.textContent);
  expect(headers).toEqual([
    'Mon 5 Jan',
    'Tue 6 Jan',
    'Wed 7 Jan',
    'Thu 8 Jan',
    'Fri 9 Jan',
    'Sat 10 Jan',
    'Sun 11 Jan',
  ]);
  expect(
    column('Mon 5 Jan').getByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  ).toBeTruthy();
});

it('shows a confirmed booking as a block and leaves cancelled ones out', async () => {
  open({
    bookings: [
      booking(),
      booking({
        id: 'b2',
        status: 'cancelled',
        customerName: 'Meena',
        startsAt: '2099-01-05T05:30:00.000Z',
        endsAt: '2099-01-05T06:00:00.000Z',
      }),
    ],
  });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const grid = card('Schedule');
  expect(grid.getByText('Booked 9:00–9:30 AM, Ravi')).toBeTruthy();
  expect(
    grid.getByRole('button', { name: 'Booked 9:00–9:30 AM, Ravi' }),
  ).toBeTruthy();
  expect(grid.getAllByRole('button', { name: /^Booked/ })).toHaveLength(1);
  expect(grid.queryByText(/Meena/)).toBeNull();
});

it('puts bookings around midnight in the resource-zone day', async () => {
  open({
    bookings: [
      booking({
        id: 'b1',
        customerName: 'Early',
        startsAt: '2099-01-04T18:30:00.000Z',
        endsAt: '2099-01-04T19:00:00.000Z',
      }),
      booking({
        id: 'b2',
        customerName: 'Late',
        startsAt: '2099-01-05T18:00:00.000Z',
        endsAt: '2099-01-05T18:30:00.000Z',
      }),
    ],
  });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const monday = column('Mon 5 Jan');
  expect(monday.getByText('Booked 12:00–12:30 AM, Early')).toBeTruthy();
  expect(monday.getByText('Booked 11:30 PM–12:00 AM, Late')).toBeTruthy();
});

it('moves the range by seven days and keeps the service', async () => {
  const api = open({}, '?from=2099-01-05&service=s2');

  await userEvent.click(
    await screen.findByRole('link', { name: 'Next 7 days' }),
  );
  await waitFor(() =>
    expect(paths(api)).toContain(
      `${bookingsPath}?resourceId=r1&from=2099-01-12&to=2099-01-18`,
    ),
  );
  expect(paths(api)).toContain(
    `${availabilityPath}?serviceId=s2&from=2099-01-12&to=2099-01-18`,
  );

  // Back to 5 January, then one more week back.
  expect(await screen.findByText('Mon 12 Jan to Sun 18 Jan')).toBeTruthy();
  await userEvent.click(screen.getByRole('link', { name: 'Previous 7 days' }));
  await waitFor(() =>
    expect(screen.getByText('Mon 5 Jan to Sun 11 Jan')).toBeTruthy(),
  );
  await userEvent.click(screen.getByRole('link', { name: 'Previous 7 days' }));
  await waitFor(() =>
    expect(paths(api)).toContain(
      `${bookingsPath}?resourceId=r1&from=2098-12-29&to=2099-01-04`,
    ),
  );
});

it('asks for a service first when there are none', async () => {
  const api = open({ services: [] });

  expect(
    await screen.findByText(
      'Add a service on the clinic page to start booking.',
    ),
  ).toBeTruthy();
  const link = card('Schedule').getByRole('link');
  expect(link.getAttribute('href')).toBe('/orgs/o1');
  expect(paths(api).some((path) => path.includes('/availability'))).toBe(false);
});

// Opens the 09:00 slot, fills the form and presses Book.
async function fillAndBook() {
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = await screen.findByRole('dialog', {
    name: 'Book 9:00 AM, Monday 5 January',
  });
  await userEvent.type(
    within(dialog).getByLabelText("Patient's name"),
    'Ravi Kumar',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Email (optional)'),
    'ravi@example.com',
  );
  await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
  return dialog;
}

it('shows a name literally in the confirmation, even if it looks like HTML', async () => {
  open({ slots: [nineOClock] });
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(
    within(dialog).getByLabelText("Patient's name"),
    '<b>Ravi</b>',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );
  await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));

  expect(
    await screen.findByText('Booked: <b>Ravi</b>, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
  expect(document.querySelector('[role="status"] b')).toBeNull();
});

it('books the slot with the exact startsAt and shows the block', async () => {
  const api = open({ slots: [nineOClock] });

  await fillAndBook();

  expect(
    await screen.findByText('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe(
    'Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM',
  );
  const posts = api.callsTo('POST', bookingsPath);
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toEqual({
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: '2099-01-05T03:30:00Z',
    customerName: 'Ravi Kumar',
    customerPhone: '98765 43210',
    customerEmail: 'ravi@example.com',
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    await card('Schedule').findByText('Booked 9:00–9:30 AM, Ravi Kumar'),
  ).toBeTruthy();
});

it('asks for a phone, and an email only if there is one', async () => {
  open({ slots: [nineOClock] });
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = await screen.findByRole('dialog');

  const phone = within(dialog).getByLabelText(
    'Phone number',
  ) as HTMLInputElement;
  expect(phone.type).toBe('tel');
  expect(phone.required).toBe(true);
  expect(phone.maxLength).toBe(20);
  const email = within(dialog).getByLabelText(
    'Email (optional)',
  ) as HTMLInputElement;
  expect(email.type).toBe('email');
  expect(email.required).toBe(false);
});

it('leaves an empty email out of the request', async () => {
  const api = open({ slots: [nineOClock] });
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(
    within(dialog).getByLabelText("Patient's name"),
    'Ravi Kumar',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );
  await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));

  expect(
    await screen.findByText('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
  expect(api.callsTo('POST', bookingsPath)[0].body).not.toHaveProperty(
    'customerEmail',
  );
});

it('shows only the email of a booking made before phones were asked for', async () => {
  open({ bookings: [booking({ customerPhone: null })] });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const [row] = card('All bookings this week').getAllByRole('listitem');
  expect(within(row).getByText('ravi@example.com')).toBeTruthy();
  expect(within(row).queryByRole('link')).toBeNull();
  const dialog = await openDetails();
  expect(within(dialog).getByText('ravi@example.com')).toBeTruthy();
  expect(within(dialog).queryByRole('link')).toBeNull();
});

it('shows no email line for a booking with only a phone', async () => {
  open({ bookings: [booking({ customerEmail: null })] });

  const dialog = await openDetails();

  expect(
    within(dialog).getByRole('link', { name: '98765 43210' }),
  ).toBeTruthy();
  expect(within(dialog).queryByText(/@/)).toBeNull();
});

it('disables the button and says Booking… while the request runs', async () => {
  const api = open({ slots: [nineOClock] });
  const release = api.hold('POST', bookingsPath);

  const dialog = await fillAndBook();

  const button = await within(dialog).findByRole('button', {
    name: 'Booking…',
  });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  release();
  expect(
    await screen.findByText('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
});

it('keeps the dialog open on a 409 and reloads the grid', async () => {
  const api = open({ slots: [nineOClock] });
  api.failNext('POST', bookingsPath, 409, { error: 'Conflict' });

  const dialog = await fillAndBook();

  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'This slot was just taken. Pick another time.',
  );
  await waitFor(() =>
    expect(
      paths(api).filter((path) => path.startsWith(availabilityPath)),
    ).toHaveLength(2),
  );
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('shows the field message of a 400 in the dialog', async () => {
  const api = open({ slots: [nineOClock] });
  api.failNext('POST', bookingsPath, 400, {
    error: 'Bad Request',
    details: [{ path: 'startsAt', message: 'This start time is not offered' }],
  });

  const dialog = await fillAndBook();

  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'This start time is not offered',
  );
});

it('shows Busy, try again for a 503', async () => {
  const api = open({ slots: [nineOClock] });
  api.failNext('POST', bookingsPath, 503, { error: 'Service Unavailable' });

  const dialog = await fillAndBook();

  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'Busy, try again',
  );
});

it('lists confirmed and cancelled bookings, with Cancel on confirmed only', async () => {
  open({
    bookings: [
      booking(),
      booking({
        id: 'b2',
        serviceId: 's2',
        status: 'cancelled',
        customerName: 'Meena',
        customerEmail: 'meena@example.com',
        startsAt: '2099-01-05T05:30:00.000Z',
        endsAt: '2099-01-05T06:30:00.000Z',
      }),
    ],
  });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const [first, second] = card('All bookings this week').getAllByRole(
    'listitem',
  );
  expect(within(first).getByText('Mon 5 Jan, 9:00–9:30 AM IST')).toBeTruthy();
  expect(within(first).getByText('Ravi')).toBeTruthy();
  expect(within(first).getByRole('link', { name: '98765 43210' })).toBeTruthy();
  expect(within(first).getByText('ravi@example.com')).toBeTruthy();
  expect(within(first).getByText('Consultation')).toBeTruthy();
  expect(within(first).getByText('Confirmed')).toBeTruthy();
  expect(
    within(first).getByRole('button', {
      name: 'Cancel booking for Ravi at 9:00 AM on Monday 5 January',
    }),
  ).toBeTruthy();
  expect(
    within(second).getByText('Mon 5 Jan, 11:00 AM–12:00 PM IST'),
  ).toBeTruthy();
  expect(within(second).getByText('Meena')).toBeTruthy();
  expect(within(second).getByText('Long visit')).toBeTruthy();
  expect(within(second).getByText('Cancelled')).toBeTruthy();
  expect(within(second).queryByRole('button')).toBeNull();
});

// Presses Cancel on Ravi's row and returns the confirm dialog.
async function askToCancel() {
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Cancel booking for Ravi at 9:00 AM on Monday 5 January',
    }),
  );
  const dialog = await screen.findByRole('dialog', {
    name: 'Cancel booking?',
  });
  expect(
    within(dialog).getByText(
      'Ravi, 9:00–9:30 AM IST on Monday 5 January. The time becomes free again.',
    ),
  ).toBeTruthy();
  return dialog;
}

it('returns focus to the row Cancel button after Keep booking', async () => {
  open({ bookings: [booking()] });

  const dialog = await askToCancel();
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Keep booking' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(
    screen.getByRole('button', {
      name: 'Cancel booking for Ravi at 9:00 AM on Monday 5 January',
    }),
  );
});

it('closes the cancel dialog on Keep booking and sends nothing', async () => {
  const api = open({ bookings: [booking()] });

  const dialog = await askToCancel();
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Keep booking' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(0);
});

it('cancels the booking and marks the row Cancelled', async () => {
  const api = open({ bookings: [booking()] });

  const dialog = await askToCancel();
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  );

  expect(await screen.findByText('Booking cancelled')).toBeTruthy();
  expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(1);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const [row] = card('All bookings this week').getAllByRole('listitem');
  expect(await within(row).findByText('Cancelled')).toBeTruthy();
});

it('does not say "Booking cancelled" while the row still says Confirmed', async () => {
  const api = open({ bookings: [booking()] });

  const dialog = await askToCancel();
  // The list is re-read after the cancel; hold that read back.
  const release = api.hold('GET', bookingsPath);
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  );

  await waitFor(() =>
    expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(1),
  );
  // The dialog is still open, so the page behind it is hidden from roles.
  const [row] = within(
    screen.getByRole('region', {
      name: 'All bookings this week',
      hidden: true,
    }),
  ).getAllByRole('listitem', { hidden: true });
  expect(within(row).getByText('Confirmed')).toBeTruthy();
  expect(screen.queryByText('Booking cancelled')).toBeNull();

  release();
  expect(await screen.findByText('Booking cancelled')).toBeTruthy();
  expect(await within(row).findByText('Cancelled')).toBeTruthy();
});

it('says when there are no bookings', async () => {
  open();

  expect(await screen.findByText('No bookings in these 7 days.')).toBeTruthy();
});

it('lets staff book and cancel', async () => {
  open({ org: staff, slots: [nineOClock], bookings: [booking({ id: 'b9' })] });

  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  expect(
    await screen.findByRole('dialog', {
      name: 'Book 9:00 AM, Monday 5 January',
    }),
  ).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(
    await screen.findByRole('button', { name: /^Cancel booking for Ravi/ }),
  ).toBeTruthy();
});

it('gives the range links, Cancel and Copy Monday the same secondary look', async () => {
  open({ bookings: [booking()] });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const previous = screen.getByRole('link', { name: 'Previous 7 days' });
  const cancel = screen.getByRole('button', {
    name: /^Cancel booking for Ravi/,
  });
  const copy = screen.getByRole('button', { name: 'Copy Monday to weekdays' });
  for (const element of [previous, cancel, copy]) {
    expect(element.className).toContain('border-input');
  }
});

it('tells Confirmed and Cancelled apart by tone', async () => {
  open({
    bookings: [
      booking(),
      booking({ id: 'b2', customerName: 'Meera', status: 'cancelled' }),
    ],
  });

  const confirmed = await screen.findByText('Confirmed');
  expect(confirmed.className).toContain('text-primary');
  expect(screen.getByText('Cancelled').className).not.toContain('text-primary');
});

it('marks bookings made on the public page as Online', async () => {
  open({
    bookings: [
      booking({ source: 'staff' }),
      booking({
        id: 'b2',
        customerName: 'Meera',
        source: 'public',
        startsAt: '2099-01-05T05:30:00.000Z',
        endsAt: '2099-01-05T06:00:00.000Z',
      }),
    ],
  });

  await screen.findByRole('heading', { name: 'Consultation room' });
  const [staffRow, onlineRow] = card('All bookings this week').getAllByRole(
    'listitem',
  );
  expect(within(staffRow).queryByText('Online')).toBeNull();
  expect(within(onlineRow).getByText('Online')).toBeTruthy();
});

// A quoted v4 UUID, as the IETF draft writes the Idempotency-Key header.
const quotedUuid =
  /^"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"$/;

const keysSent = (api: ReturnType<typeof fakeApi>) =>
  api
    .callsTo('POST', bookingsPath)
    .map((call) => call.headers?.['Idempotency-Key']);

it('sends the same key on every try in a dialog, and a new key in a new dialog', async () => {
  const api = open({ slots: [nineOClock] });
  api.failNext('POST', bookingsPath, 503, { error: 'Service Unavailable' });

  const first = await fillAndBook();
  expect((await within(first).findByRole('alert')).textContent).toBe(
    'Busy, try again',
  );
  api.failNext('POST', bookingsPath, 503, { error: 'Service Unavailable' });
  await userEvent.click(within(first).getByRole('button', { name: 'Book' }));
  await waitFor(() => expect(keysSent(api)).toHaveLength(2));
  await userEvent.click(within(first).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await fillAndBook();
  expect(
    await screen.findByText('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();

  const [key1, key2, key3] = keysSent(api);
  expect(key1).toMatch(quotedUuid);
  expect(key2).toBe(key1);
  expect(key3).toMatch(quotedUuid);
  expect(key3).not.toBe(key1);
});

it('says the booking already went through for a 422', async () => {
  const api = open({ slots: [nineOClock] });
  api.failNext('POST', bookingsPath, 422, { error: 'Idempotency key reused' });

  const dialog = await fillAndBook();

  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'This booking was already made with the details you first entered. Check the list below.',
  );
});

// Opens the details of Ravi's block in the grid.
async function openDetails() {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Booked 9:00–9:30 AM, Ravi' }),
  );
  return screen.findByRole('dialog', { name: 'Booking details' });
}

it('opens the details of a booked block: time, customer, email and service', async () => {
  open({ bookings: [booking()] });

  const dialog = await openDetails();

  expect(within(dialog).getByText('Mon 5 Jan, 9:00–9:30 AM IST')).toBeTruthy();
  expect(within(dialog).getByText('Ravi')).toBeTruthy();
  expect(
    within(dialog)
      .getByRole('link', { name: '98765 43210' })
      .getAttribute('href'),
  ).toBe('tel:9876543210');
  expect(within(dialog).getByText('ravi@example.com')).toBeTruthy();
  expect(within(dialog).getByText('Consultation')).toBeTruthy();
  expect(within(dialog).queryByText('Online')).toBeNull();
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
  expect(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  ).toBeTruthy();
});

it('marks an online booking as Online in the details', async () => {
  open({ bookings: [booking({ source: 'public' })] });

  const dialog = await openDetails();

  expect(within(dialog).getByText('Online')).toBeTruthy();
});

it('shows the service the booking was made for, not the one picked', async () => {
  open({ bookings: [booking({ serviceId: 's2' })] });

  const dialog = await openDetails();

  expect(within(dialog).getByText('Long visit')).toBeTruthy();
});

// From the details, switches the same dialog to the confirm view.
async function askToCancelFromDetails() {
  const dialog = await openDetails();
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  );
  const confirm = await screen.findByRole('dialog', {
    name: 'Cancel booking?',
  });
  expect(
    within(confirm).getByText(
      'Ravi, 9:00–9:30 AM IST on Monday 5 January. The time becomes free again.',
    ),
  ).toBeTruthy();
  return confirm;
}

it('keeps the booking and sends nothing on Keep booking in the schedule', async () => {
  const api = open({ bookings: [booking()] });

  const confirm = await askToCancelFromDetails();
  await userEvent.click(
    within(confirm).getByRole('button', { name: 'Keep booking' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(0);
  expect(
    screen.getByRole('button', { name: 'Booked 9:00–9:30 AM, Ravi' }),
  ).toBeTruthy();
});

it('cancels from the schedule: one request, a notice in the schedule, focus on it', async () => {
  const api = open({ bookings: [booking()] });

  const confirm = await askToCancelFromDetails();
  await userEvent.click(
    within(confirm).getByRole('button', { name: 'Cancel booking' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const notice = await card('Schedule').findByRole('status');
  expect(notice.textContent).toBe('Booking cancelled');
  expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(1);
  // Not shown twice: the list's notice belongs to the list's own Cancel.
  expect(card('All bookings this week').queryByRole('status')).toBeNull();
  await waitFor(() =>
    expect(
      card('Schedule').queryByRole('button', { name: /^Booked/ }),
    ).toBeNull(),
  );
  expect(document.activeElement).toBe(notice);
});

it('cancels from the list: the notice is in the list and gets the focus', async () => {
  const api = open({ bookings: [booking()] });

  const dialog = await askToCancel();
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  );

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const notice = await card('All bookings this week').findByRole('status');
  expect(notice.textContent).toBe('Booking cancelled');
  expect(api.callsTo('POST', `${bookingsPath}/b1/cancel`)).toHaveLength(1);
  expect(card('Schedule').queryByRole('status')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(notice));
});

it('shows the same confirm view whether Cancel was pressed in the list or the schedule', async () => {
  open({ bookings: [booking()] });

  const fromList = await askToCancel();
  const listText = within(fromList).getByText(
    /The time becomes free again/,
  ).textContent;
  await userEvent.click(
    within(fromList).getByRole('button', { name: 'Keep booking' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const fromSchedule = await askToCancelFromDetails();
  expect(
    within(fromSchedule).getByText(/The time becomes free again/).textContent,
  ).toBe(listText);
  expect(
    within(fromSchedule).getByRole('button', { name: 'Keep booking' }),
  ).toBeTruthy();
});

// ---- One dialog at a time ----

// 10:00 on Monday 5 January 2099 in India. Still free after 09:00 is booked.
const tenOClock: Slot = {
  startsAt: '2099-01-05T04:30:00Z',
  endsAt: '2099-01-05T05:00:00Z',
};

// Counted in the DOM, so a dialog hidden from the accessibility tree by
// another open one is still counted.
const dialogCount = () => document.querySelectorAll('[role="dialog"]').length;

it('opens only the details after a booking was made, not the old booking form too', async () => {
  open({ slots: [nineOClock] });
  await fillAndBook();
  expect(
    await screen.findByText('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM'),
  ).toBeTruthy();
  await waitFor(() => expect(dialogCount()).toBe(0));

  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Booked 9:00–9:30 AM, Ravi Kumar',
    }),
  );

  // Counted first: a second open dialog would hide this one from the queries.
  await waitFor(() => expect(dialogCount()).toBeGreaterThan(0));
  expect(dialogCount()).toBe(1);
  expect(
    await screen.findByRole('dialog', { name: 'Booking details' }),
  ).toBeTruthy();
});

it('opens only the booking form after a cancel, and books once', async () => {
  const api = open({ bookings: [booking()], slots: [tenOClock] });
  const confirm = await askToCancelFromDetails();
  await userEvent.click(
    within(confirm).getByRole('button', { name: 'Cancel booking' }),
  );
  await waitFor(() => expect(dialogCount()).toBe(0));
  expect(await card('Schedule').findByRole('status')).toBeTruthy();

  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 10:00 AM on Monday 5 January',
    }),
  );

  await waitFor(() => expect(dialogCount()).toBeGreaterThan(0));
  expect(dialogCount()).toBe(1);
  const dialog = await screen.findByRole('dialog', {
    name: 'Book 10:00 AM, Monday 5 January',
  });
  await userEvent.type(
    within(dialog).getByLabelText("Patient's name"),
    'Meena Rao',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Phone number'),
    '98765 43210',
  );
  await userEvent.type(
    within(dialog).getByLabelText('Email (optional)'),
    'meena@example.com',
  );
  await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
  expect(
    await screen.findByText('Booked: Meena Rao, Mon 5 Jan, 10:00 AM'),
  ).toBeTruthy();
  expect(api.callsTo('POST', bookingsPath)).toHaveLength(1);
});

it('asks about the second booking in the list after the first was cancelled', async () => {
  open({
    bookings: [
      booking(),
      booking({
        id: 'b2',
        customerName: 'Meena',
        customerEmail: 'meena@example.com',
        startsAt: '2099-01-05T05:30:00.000Z',
        endsAt: '2099-01-05T06:00:00.000Z',
      }),
    ],
  });
  const first = await askToCancel();
  await userEvent.click(
    within(first).getByRole('button', { name: 'Cancel booking' }),
  );
  await waitFor(() => expect(dialogCount()).toBe(0));
  expect(
    await card('All bookings this week').findByRole('status'),
  ).toBeTruthy();

  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Cancel booking for Meena at 11:00 AM on Monday 5 January',
    }),
  );

  await waitFor(() => expect(dialogCount()).toBeGreaterThan(0));
  expect(dialogCount()).toBe(1);
  const second = await screen.findByRole('dialog', { name: 'Cancel booking?' });
  expect(
    within(second).getByText(
      'Meena, 11:00–11:30 AM IST on Monday 5 January. The time becomes free again.',
    ),
  ).toBeTruthy();
});

// ---- Skip links ----

it('has a skip link first in the Tab order that moves focus to the page body', async () => {
  open({ bookings: [booking()] });
  await screen.findByRole('region', { name: 'Schedule' });

  await userEvent.tab();
  const skip = screen.getByRole('link', { name: 'Skip to main content' });
  expect(document.activeElement).toBe(skip);

  await userEvent.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('main'));
  // A #main in the address would wipe the token on the Manage and Invite pages.
  expect(window.location.hash).toBe('');
});

it('skips from the schedule to the bookings list, without touching the address', async () => {
  open({ bookings: [booking()] });
  const schedule = await screen.findByRole('region', { name: 'Schedule' });

  const skip = within(schedule).getByRole('link', {
    name: 'Skip to bookings list',
  });
  await userEvent.click(skip);

  expect(document.activeElement).toBe(
    screen.getByRole('region', { name: 'All bookings this week' }),
  );
  expect(window.location.hash).toBe('');
});
