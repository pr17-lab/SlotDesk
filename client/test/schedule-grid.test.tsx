import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Booking, type Resource, type Slot } from './fake-api';

const room: Resource = {
  id: 'r1',
  name: 'Consultation room',
  timeZone: 'Asia/Kolkata',
};
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };
const windows = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1020,
}));

// An instant from an India (UTC+5:30) date and time, for example
// india('2099-01-05', '09:00') is 2099-01-05T03:30:00.000Z.
function india(day: string, time: string, plusMinutes = 0) {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const utc = Date.UTC(year, month - 1, date, hour, minute + plusMinutes);
  return new Date(utc - 330 * 60000).toISOString();
}

function slotAt(day: string, time: string, minutes = 30): Slot {
  return {
    startsAt: india(day, time),
    endsAt: india(day, time, minutes),
  };
}

function bookingAt(
  day: string,
  time: string,
  changes: Partial<Booking> = {},
): Booking {
  return {
    id: 'b1',
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: india(day, time),
    endsAt: india(day, time, 30),
    status: 'confirmed',
    customerName: 'Ravi',
    customerPhone: '98765 43210',
    customerEmail: 'ravi@example.com',
    createdAt: '2099-01-01T00:00:00.000Z',
    ...changes,
  };
}

const monday = '2099-01-05';
const tuesday = '2099-01-06';

function open(
  given: { resource?: Resource; bookings?: Booking[]; slots?: Slot[] } = {},
) {
  const api = fakeApi({
    orgs: [{ id: 'o1', name: 'Northside Clinic', role: 'owner' }],
    resources: [given.resource ?? room],
    services: [consultation],
    windows,
    bookings: given.bookings,
    slots: given.slots,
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

const scheduleElement = () => screen.getByRole('region', { name: 'Schedule' });

// The grid cell around a free slot's button.
const slotCell = (name: string) =>
  card('Schedule').getByRole('button', { name }).closest('li') as HTMLElement; // a slot button always sits in its cell <li>

// A booked block is its own <li>; its text is found through the screen-reader line.
const block = (text: string) =>
  card('Schedule').getByText(text).closest('li') as HTMLElement; // the text sits inside the block's <li>

const variable = (element: HTMLElement, name: string) =>
  element.style.getPropertyValue(name);

const timeLabels = () =>
  [...scheduleElement().querySelectorAll('[data-time-label]')].map(
    (label) => label.textContent,
  );

async function waitForPage() {
  await screen.findByRole('heading', { name: 'Consultation room' });
}

// Opens the Monday 9:00 AM slot, fills the form and presses Book.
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
}

// Pins "today" without stopping timers, so userEvent still works.
function pinClock(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

// One day's column in the grid, found by its header.
const dayItem = (header: string) =>
  screen
    .getByRole('heading', { level: 3, name: new RegExp(`^${header}`) })
    .closest('li') as HTMLElement; // the header sits inside its day's <li>
const dayColumn = (header: string) => within(dayItem(header));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('puts the same start time in the same row on every day', async () => {
  open({
    slots: [
      slotAt(monday, '09:00'),
      slotAt(monday, '09:30'),
      slotAt(tuesday, '09:30'),
    ],
    bookings: [bookingAt(tuesday, '09:00')],
  });
  await waitForPage();

  const mondayRow = variable(
    slotCell('Book 9:30 AM on Monday 5 January'),
    '--row',
  );
  const tuesdayRow = variable(
    slotCell('Book 9:30 AM on Tuesday 6 January'),
    '--row',
  );
  expect(mondayRow).toBe('3');
  expect(tuesdayRow).toBe(mondayRow);
});

it('makes a booking span every row it covers', async () => {
  open({
    slots: [
      slotAt(monday, '09:00', 15),
      slotAt(monday, '09:15', 15),
      slotAt(monday, '09:30', 15),
    ],
    bookings: [bookingAt(tuesday, '09:00')],
  });
  await waitForPage();

  const booked = block('Booked 9:00–9:30 AM, Ravi');
  expect(variable(booked, '--span')).toBe('2');
  expect(variable(booked, '--row')).toBe(
    variable(slotCell('Book 9:00 AM on Monday 5 January'), '--row'),
  );
});

it('gives an off-step start its own row, in order', async () => {
  open({ slots: [slotAt(monday, '09:10'), slotAt(tuesday, '09:00')] });
  await waitForPage();

  expect(timeLabels()).toEqual(['9:00 AM', '9:10 AM']);
});

it('places bookings around midnight in the right day, rows and span', async () => {
  open({
    bookings: [
      bookingAt(monday, '00:00', { id: 'b1', customerName: 'Early' }),
      bookingAt(monday, '23:30', { id: 'b2', customerName: 'Late' }),
    ],
  });
  await waitForPage();

  const early = block('Booked 12:00–12:30 AM, Early');
  const late = block('Booked 11:30 PM–12:00 AM, Late');
  expect(early.dataset.day).toBe(monday);
  expect(late.dataset.day).toBe(monday);
  expect(variable(early, '--span')).toBe('1');
  expect(variable(late, '--span')).toBe('1');
});

it('lets the grid take its full height', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  const grid = scheduleElement().querySelector('ol');
  expect(grid?.className).not.toContain('overflow-y-auto');
  expect(grid?.className).not.toMatch(/max-h-/);
});

it('shows times in 12-hour form on the labels and the slot', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  expect(timeLabels()).toEqual(['9:00 AM']);
  expect(
    card('Schedule').getByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  ).toBeTruthy();
});

it('says which zone the times are in, on the line with the dates', async () => {
  open();

  const line = (await screen.findByText('Mon 5 Jan to Sun 11 Jan'))
    .parentElement;
  expect(line?.textContent).toBe('Mon 5 Jan to Sun 11 Jan · times in IST');
});

it('lists bookings with the zone abbreviation of another zone', async () => {
  open({
    resource: { ...room, timeZone: 'America/New_York' },
    bookings: [
      bookingAt(monday, '00:00', {
        startsAt: '2099-01-05T14:00:00.000Z',
        endsAt: '2099-01-05T14:30:00.000Z',
      }),
    ],
  });
  await waitForPage();

  expect(
    await card('All bookings this week').findByText(
      'Mon 5 Jan, 9:00–9:30 AM GMT-5',
    ),
  ).toBeTruthy();
});

it('puts the cursor in Name when the dialog opens', async () => {
  open({ slots: [slotAt(monday, '09:00')] });

  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );

  const dialog = await screen.findByRole('dialog');
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(dialog).getByLabelText("Patient's name"),
    ),
  );
});

it('moves focus to the new booked block after booking', async () => {
  open({ slots: [slotAt(monday, '09:00')] });

  await fillAndBook();

  await waitFor(() =>
    expect(document.activeElement?.textContent).toContain(
      'Booked 9:00–9:30 AM, Ravi Kumar',
    ),
  );
  expect((document.activeElement as HTMLElement).dataset.new).toBe('true'); // activeElement is the block <li>
});

it('returns focus to the slot button when the dialog is closed', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  const button = await screen.findByRole('button', {
    name: 'Book 9:00 AM on Monday 5 January',
  });

  await userEvent.click(button);
  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(button);
});

it('closes the dialog with Escape and returns focus to the slot', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  const button = await screen.findByRole('button', {
    name: 'Book 9:00 AM on Monday 5 January',
  });

  await userEvent.click(button);
  await screen.findByRole('dialog');
  await userEvent.keyboard('{Escape}');

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(button);
});

it('shows the notices in a tinted box with role status', async () => {
  open({ slots: [slotAt(monday, '09:00')] });

  await fillAndBook();
  // Base UI hides the page from queries until the dialog has closed.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const confirmed = await card('Schedule').findByRole('status');
  expect(confirmed.textContent).toBe('Booked: Ravi Kumar, Mon 5 Jan, 9:00 AM');
  expect(confirmed.className).toContain('bg-primary/10');

  await userEvent.click(
    await screen.findByRole('button', { name: /^Cancel booking for Ravi/ }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Cancel booking?' });
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel booking' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const cancelled = await card('All bookings this week').findByRole('status');
  expect(cancelled.textContent).toBe('Booking cancelled');
  expect(cancelled.className).toContain('bg-primary/10');
});

it('marks only the new block as new', async () => {
  open({
    slots: [slotAt(monday, '09:00')],
    bookings: [bookingAt(tuesday, '09:00', { customerName: 'Meena' })],
  });

  await fillAndBook();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const created = await card('Schedule').findByText(
    'Booked 9:00–9:30 AM, Ravi Kumar',
  );
  expect(created.closest('li')?.dataset.new).toBe('true');
  expect(block('Booked 9:00–9:30 AM, Meena').dataset.new).toBeUndefined();
  expect(scheduleElement().querySelectorAll('[data-new="true"]')).toHaveLength(
    1,
  );
});

it('shows a booked block as a button named with its time and customer', async () => {
  open({
    slots: [slotAt(monday, '09:00')],
    bookings: [bookingAt(tuesday, '09:00')],
  });
  await waitForPage();

  const booked = block('Booked 9:00–9:30 AM, Ravi');
  expect(
    within(booked).getByRole('button', { name: 'Booked 9:00–9:30 AM, Ravi' }),
  ).toBeTruthy();
  expect(
    card('Schedule').getByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  ).toBeTruthy();
});

it('puts a later first slot in its own time row, not the day top', async () => {
  open({
    slots: [
      slotAt(monday, '09:00'),
      slotAt(monday, '09:30'),
      slotAt(tuesday, '09:30'),
    ],
  });
  await waitForPage();
  expect(variable(slotCell('Book 9:30 AM on Tuesday 6 January'), '--row')).toBe(
    variable(slotCell('Book 9:30 AM on Monday 5 January'), '--row'),
  );
});

it('orders rows by the resource-zone time across UTC midnight', async () => {
  // 12:30 AM in India is still the day before in UTC, 6:00 AM is not.
  open({ slots: [slotAt(monday, '00:30'), slotAt(monday, '06:00')] });
  await waitForPage();
  expect(timeLabels()).toEqual(['12:30 AM', '6:00 AM']);
  expect(
    Number(variable(slotCell('Book 12:30 AM on Monday 5 January'), '--row')),
  ).toBeLessThan(
    Number(variable(slotCell('Book 6:00 AM on Monday 5 January'), '--row')),
  );
});

it('renders a full week without remaking time formatters for every pair of slots', async () => {
  // Five days of 9:00 AM to 4:30 PM starts, like the sample data. Making an
  // Intl formatter is slow, so the grid must work out each slot's time once.
  const slots: Slot[] = [];
  for (const day of ['05', '06', '07', '08', '09']) {
    for (let minute = 540; minute <= 990; minute += 15) {
      const time = `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;
      slots.push(slotAt(`2099-01-${day}`, time));
    }
  }
  const formatters = vi.spyOn(Intl, 'DateTimeFormat');
  open({ slots });
  await screen.findByRole('button', {
    name: 'Book 4:30 PM on Friday 9 January',
  });
  const made = formatters.mock.calls.length;
  formatters.mockRestore();
  // 817 when measured with the fix; 12,595 with one formatter per pair.
  expect(made).toBeLessThan(2000);
});

it('shows a free cell as Free on a laptop and as its time on a phone', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  const button = card('Schedule').getByRole('button', {
    name: 'Book 9:00 AM on Monday 5 January',
  });
  const free = within(button).getByText('Free');
  expect(free.className).toContain('md:inline');
  expect(free.className).toMatch(/(^| )hidden( |$)/);
  expect(within(button).getByText('9:00 AM').className).toContain('md:hidden');
});

it('does not fill a free cell solid on hover', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  const button = card('Schedule').getByRole('button', {
    name: 'Book 9:00 AM on Monday 5 January',
  });
  expect(button.className).not.toContain('hover:bg-primary');
});

it('says Closed on a day with no working hours, and nothing on a day with a free time', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  expect(dayColumn('Sat 10 Jan').getByText('Closed')).toBeTruthy();
  expect(dayColumn('Sun 11 Jan').getByText('Closed')).toBeTruthy();
  expect(dayColumn('Mon 5 Jan').queryByText('Closed')).toBeNull();
  expect(
    dayColumn('Mon 5 Jan').queryByText(/free times|Fully booked/),
  ).toBeNull();
});

it('says Already passed on a working day before today', async () => {
  pinClock('2099-01-07T05:00:00Z');
  open({ slots: [slotAt('2099-01-08', '09:00')] });
  await waitForPage();

  expect(dayColumn('Mon 5 Jan').getByText('Already passed')).toBeTruthy();
  expect(dayColumn('Tue 6 Jan').getByText('Already passed')).toBeTruthy();
});

it('says No more times today on today with no free time, even with a booking', async () => {
  pinClock('2099-01-07T05:00:00Z');
  open({
    slots: [slotAt('2099-01-08', '09:00')],
    bookings: [bookingAt('2099-01-07', '09:00')],
  });
  await waitForPage();

  expect(dayColumn('Wed 7 Jan').getByText('No more times today')).toBeTruthy();
  expect(dayColumn('Wed 7 Jan').queryByText('Fully booked')).toBeNull();
});

it('says Fully booked when a later day has a booking and no free time', async () => {
  open({
    slots: [slotAt(monday, '09:00')],
    bookings: [bookingAt(tuesday, '09:00')],
  });
  await waitForPage();

  const tuesdayColumn = dayColumn('Tue 6 Jan');
  expect(tuesdayColumn.getByText('Fully booked')).toBeTruthy();
  expect(tuesdayColumn.getByText('Booked 9:00–9:30 AM, Ravi')).toBeTruthy();
});

it('says No free times for this service on a later working day with nothing', async () => {
  open({ slots: [slotAt(monday, '09:00')] });
  await waitForPage();

  expect(
    dayColumn('Tue 6 Jan').getByText('No free times for this service'),
  ).toBeTruthy();
});

it('says Closed and still shows a booking made before the hours changed', async () => {
  open({ bookings: [bookingAt('2099-01-10', '10:00')] });
  await waitForPage();

  const saturday = dayColumn('Sat 10 Jan');
  expect(saturday.getByText('Closed')).toBeTruthy();
  expect(saturday.getByText('Booked 10:00–10:30 AM, Ravi')).toBeTruthy();
});

it('checks Closed before the other reasons, even when the day is today or past', async () => {
  pinClock('2099-01-11T05:00:00Z'); // a Sunday
  open({ slots: [slotAt('2099-01-09', '09:00')] });
  await waitForPage();

  expect(dayColumn('Sat 10 Jan').getByText('Closed')).toBeTruthy();
  expect(dayColumn('Sun 11 Jan').getByText('Closed')).toBeTruthy();
  expect(dayColumn('Mon 5 Jan').getByText('Already passed')).toBeTruthy();
});

it('shows one day at a time on a phone, starting on the first day', async () => {
  open({ slots: [slotAt(monday, '09:00'), slotAt('2099-01-07', '09:00')] });
  await waitForPage();

  const days = card('Schedule').getByRole('group', { name: 'Day' });
  const mon = within(days).getByRole('button', { name: 'Mon 5' });
  const wed = within(days).getByRole('button', { name: 'Wed 7' });
  expect(mon.getAttribute('aria-pressed')).toBe('true');
  expect(wed.getAttribute('aria-pressed')).toBe('false');
  expect(dayItem('Mon 5 Jan').dataset.shown).toBe('true');
  expect(dayItem('Wed 7 Jan').dataset.shown).toBe('false');

  await userEvent.click(wed);

  expect(mon.getAttribute('aria-pressed')).toBe('false');
  expect(wed.getAttribute('aria-pressed')).toBe('true');
  expect(dayItem('Mon 5 Jan').dataset.shown).toBe('false');
  expect(dayItem('Wed 7 Jan').dataset.shown).toBe('true');
});

it('starts the phone view on today when today is in the range', async () => {
  pinClock('2099-01-07T05:00:00Z');
  open({ slots: [slotAt('2099-01-08', '09:00')] });
  await waitForPage();

  expect(
    screen.getByRole('button', { name: 'Wed 7' }).getAttribute('aria-pressed'),
  ).toBe('true');
  expect(dayItem('Wed 7 Jan').dataset.shown).toBe('true');
  expect(dayItem('Mon 5 Jan').dataset.shown).toBe('false');
});

it('returns focus to the booked block when the details are closed', async () => {
  open({ bookings: [bookingAt(tuesday, '09:00')] });
  await waitForPage();
  const booked = screen.getByRole('button', {
    name: 'Booked 9:00–9:30 AM, Ravi',
  });

  await userEvent.click(booked);
  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(booked);
});

it('has the new breadcrumb and the zone in words under the room name', async () => {
  open();
  await waitForPage();

  const trail = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
  expect(trail.getByRole('link', { name: 'Your clinics' })).toBeTruthy();
  expect(trail.queryByText('Organizations')).toBeNull();
  expect(screen.getByText('India Standard Time')).toBeTruthy();
  expect(screen.queryByText('Asia/Kolkata')).toBeNull();
});
