import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Booking, type Org } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const room = { id: 'r1', name: 'Room 1', timeZone: 'Asia/Kolkata' };
const london = { id: 'r2', name: 'Room 2', timeZone: 'Europe/London' };
const visit = { id: 's1', name: 'Check-up', durationMinutes: 30 };
// Monday to Friday, 9:00 AM to 6:00 PM: nine open hours a day.
const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1080,
}));
// A business that is fully set up: no checklist.
const setUp = {
  orgs: [owner],
  resources: [room],
  services: [visit],
  windows: weekdays,
};

// "Now" is Monday 5 January 2099, 12:00 PM in India.
const NOW = '2099-01-05T06:30:00Z';

function booking(
  id: string,
  startsAt: string,
  endsAt: string,
  customerName: string,
  status: Booking['status'] = 'confirmed',
  resourceId = 'r1',
): Booking {
  return {
    id,
    resourceId,
    serviceId: 's1',
    startsAt,
    endsAt,
    status,
    customerName,
    customerPhone: '98765 43210',
    customerEmail: 'x@example.com',
    createdAt: '2099-01-01T00:00:00.000Z',
  };
}

// A finished one (10:00 AM), a cancelled one (12:15 PM) and the next one
// (1:00 PM to 2:30 PM), all in India.
const today = [
  booking('b1', '2099-01-05T04:30:00Z', '2099-01-05T05:00:00Z', 'Priya'),
  booking(
    'b2',
    '2099-01-05T06:45:00Z',
    '2099-01-05T07:15:00Z',
    'Dev',
    'cancelled',
  ),
  booking('b3', '2099-01-05T07:30:00Z', '2099-01-05T09:00:00Z', 'Asha Rao'),
];

function open(path = '/orgs/o1') {
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
}

// A section by its heading, so repeated labels can be told apart.
const section = (title: string) =>
  within(screen.getByRole('region', { name: title }));
const noSection = (title: string) =>
  expect(screen.queryByRole('region', { name: title })).toBeNull();

// The solid buttons and links on the page: the rule is at most one.
function solid() {
  return [...document.querySelectorAll<HTMLElement>('button, a')].filter(
    (element) => element.classList.contains('bg-primary'),
  );
}

// Pins the browser's own time zone so the tests give the same result on
// any laptop and in CI.
const realResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

function browserZoneIs(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    function (this: Intl.DateTimeFormat) {
      return { ...realResolvedOptions.call(this), timeZone };
    },
  );
}

beforeEach(() => {
  browserZoneIs('Asia/Calcutta');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows page not found for an unknown business', async () => {
  fakeApi({ orgs: [owner] });
  open('/orgs/nope');

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeTruthy();
});

// ---- Header ----

it('shows the business name, a way back and one status line', async () => {
  fakeApi(setUp);
  open();

  expect(
    await screen.findByRole('heading', { name: 'Northside Clinic' }),
  ).toBeTruthy();
  const back = screen.getByRole('link', { name: 'Your businesses' });
  expect(back.getAttribute('href')).toBe('/');
  expect(
    screen.getByText('Owner · India Standard Time · Online booking is off'),
  ).toBeTruthy();
});

it('names the zone for staff and says when online booking is on', async () => {
  fakeApi({ ...setUp, orgs: [{ ...staff, bookingSlug: 'northside' }] });
  open();

  expect(
    await screen.findByText(
      'Staff · India Standard Time · Online booking is on',
    ),
  ).toBeTruthy();
});

it('says how many zones when the rooms are in different ones', async () => {
  fakeApi({ ...setUp, resources: [room, london] });
  open();

  expect(
    await screen.findByText(
      'Owner · Rooms in 2 time zones · Online booking is off',
    ),
  ).toBeTruthy();
});

it('leaves the zone out while there are no rooms', async () => {
  fakeApi({ orgs: [owner] });
  open();

  expect(await screen.findByText('Owner · Online booking is off')).toBeTruthy();
});

// ---- The setup checklist ----

it('guides a new business through four steps, with one solid button', async () => {
  fakeApi({ orgs: [owner] });
  open();

  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  expect(within(list).getAllByRole('listitem')).toHaveLength(4);
  expect(
    within(list).getByRole('button', { name: 'Add a room or staff member' }),
  ).toBeTruthy();
  expect(
    within(list).getByRole('button', { name: 'Add a service' }),
  ).toBeTruthy();
  expect(
    within(list).getByRole('button', { name: 'Turn on your booking page' }),
  ).toBeTruthy();
  expect(within(list).getByText('Optional')).toBeTruthy();
  // The next step is the page's one solid button.
  expect(solid().map((element) => element.textContent)).toEqual([
    'Add a room or staff member',
  ]);
});

it('hides the sections that have nothing in them while the checklist shows', async () => {
  fakeApi({ orgs: [owner] });
  open();

  await screen.findByRole('region', { name: 'Set up your business' });
  noSection('Today');
  noSection('Services');
  noSection('Booking page');
  expect(screen.getByRole('region', { name: 'Team' })).toBeTruthy();
});

it('shows a section that has content, with its own add button', async () => {
  fakeApi({ orgs: [owner], resources: [room] });
  open();

  await screen.findByRole('region', { name: 'Set up your business' });
  expect(section('Today').getByRole('link', { name: 'Room 1' })).toBeTruthy();
  expect(
    section('Today').getByRole('button', {
      name: 'Add a room or staff member',
    }),
  ).toBeTruthy();
  noSection('Services');
});

it('adds the first room inside the checklist, then points at its hours', async () => {
  const api = fakeApi({ orgs: [owner] });
  const user = userEvent.setup();
  open();

  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  await user.click(
    within(list).getByRole('button', { name: 'Add a room or staff member' }),
  );
  await user.type(within(list).getByLabelText('Name'), 'Studio');
  await user.click(within(list).getByRole('button', { name: 'Add room' }));

  expect(
    await within(list).findByText('Room or staff member added'),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs/o1/resources')[0]!.body).toEqual({
    name: 'Studio',
    timeZone: 'Asia/Kolkata',
  });
  const hours = await within(list).findByRole('link', {
    name: 'Set hours for Studio',
  });
  expect(hours.getAttribute('href')).toBe('/orgs/o1/resources/r1');
});

it('points step 2 at the first room without hours and counts from the data', async () => {
  fakeApi({ orgs: [owner], resources: [room, london] });
  open();

  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  const link = within(list).getByRole('link', { name: 'Set hours for Room 1' });
  expect(link.getAttribute('href')).toBe('/orgs/o1/resources/r1');
  expect(
    within(list).getByText("Working hours are set on each room's page."),
  ).toBeTruthy();
  expect(within(list).getByText('2 of 2 still need them')).toBeTruthy();
});

it('names the one room that still needs hours', async () => {
  fakeApi({
    orgs: [owner],
    resources: [room, london],
    windowsByResource: { r1: weekdays },
  });
  open();

  // Room 1 has hours, Room 2 has none: the checklist still waits for a service.
  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  expect(within(list).getByText('1 of 2 still needs them')).toBeTruthy();
  const link = within(list).getByRole('link', { name: 'Set hours for Room 2' });
  expect(link.getAttribute('href')).toBe('/orgs/o1/resources/r2');
});

it('adds the first service inside the checklist', async () => {
  const api = fakeApi({ orgs: [owner] });
  const user = userEvent.setup();
  open();

  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  await user.click(within(list).getByRole('button', { name: 'Add a service' }));
  await user.type(within(list).getByLabelText('Name'), 'Check-up');
  await user.click(within(list).getByRole('button', { name: 'Add service' }));

  expect(await within(list).findByText('Service added')).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs/o1/services')[0]!.body).toEqual({
    name: 'Check-up',
    durationMinutes: 30,
  });
});

it('turns on the booking page from the checklist, with an address made from the name', async () => {
  const api = fakeApi({ orgs: [owner] });
  const user = userEvent.setup();
  open();

  const list = await screen.findByRole('region', {
    name: 'Set up your business',
  });
  await user.click(
    within(list).getByRole('button', { name: 'Turn on your booking page' }),
  );
  const address = within(list).getByLabelText('Booking page address');
  expect((address as HTMLInputElement).value).toBe('northside-clinic');
  await user.type(
    within(list).getByLabelText('Phone number'),
    '+91 98765 43210',
  );
  await user.click(within(list).getByRole('button', { name: 'Turn on' }));

  expect(await within(list).findByText('Booking page turned on')).toBeTruthy();
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    bookingSlug: 'northside-clinic',
    contactPhone: '+91 98765 43210',
    contactEmail: null,
  });
});

it('goes away once there is a room with hours and a service, and never waits for the booking page', async () => {
  fakeApi(setUp);
  open();

  await screen.findByRole('heading', { name: 'Northside Clinic' });
  noSection('Set up your business');
});

it('does not come back when a later room has no hours yet', async () => {
  fakeApi({
    ...setUp,
    resources: [room, london],
    windowsByResource: { r1: weekdays, r2: [] },
  });
  open();

  await screen.findByRole('link', { name: 'Room 2' });
  noSection('Set up your business');
  const row = screen.getByRole('link', { name: 'Room 2' }).closest('li')!;
  expect(
    within(row).getByText(
      'No working hours yet. Set them to start taking bookings.',
    ),
  ).toBeTruthy();
});

it('never shows staff the checklist, and says what is missing', async () => {
  fakeApi({ orgs: [staff] });
  open();

  expect(
    await screen.findByText(
      'No rooms or staff members yet. Ask the owner to add one.',
    ),
  ).toBeTruthy();
  expect(screen.getByText('No services yet.')).toBeTruthy();
  noSection('Set up your business');
  noSection('Team');
  expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
});

// ---- Today ----

it('shows each room with who is coming and how full the day is', async () => {
  fakeApi({ ...setUp, bookings: today });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  // The cancelled booking is skipped; the finished one stays, muted.
  expect(within(row).getByText('1:00 PM · Asha Rao · Check-up')).toBeTruthy();
  expect(within(row).queryByText(/Dev/)).toBeNull();
  const earlier = within(row).getByText('10:00 AM · Priya · Check-up');
  expect(earlier.className).toContain('text-muted-foreground');
  expect(within(row).getByText('Earlier:').className).toContain('sr-only');
  expect(
    within(row).getByText('1:00 PM · Asha Rao · Check-up').className,
  ).not.toContain('text-muted-foreground');
  // 30 minutes (finished) plus 90 minutes, of nine open hours.
  expect(within(row).getByText('2 h booked of 9 h')).toBeTruthy();
});

it('lists only the last 3 earlier bookings and says how many more', async () => {
  const finished = [1, 2, 3, 4, 5].map((n) =>
    booking(
      `e${n}`,
      `2099-01-05T0${n + 1}:00:00Z`,
      `2099-01-05T0${n + 1}:30:00Z`,
      `Visitor ${n}`,
    ),
  );
  fakeApi({ ...setUp, bookings: [...finished, today[2]!] });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(within(row).getByText('and 2 earlier')).toBeTruthy();
  expect(within(row).queryByText(/Visitor 1|Visitor 2/)).toBeNull();
  expect(within(row).getByText(/Visitor 3/)).toBeTruthy();
  expect(within(row).getByText(/Visitor 5/)).toBeTruthy();
});

it('keeps earlier bookings under "No more bookings today"', async () => {
  fakeApi({ ...setUp, bookings: [today[0]!] });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(within(row).getByText('No more bookings today')).toBeTruthy();
  expect(within(row).getByText('10:00 AM · Priya · Check-up')).toBeTruthy();
});

it('says why a room has nothing next', async () => {
  const closedToday = [{ weekday: 2, startMinute: 540, endMinute: 1080 }];
  fakeApi({
    orgs: [owner],
    resources: [
      room,
      { id: 'r2', name: 'Room 2', timeZone: 'Asia/Kolkata' },
      { id: 'r3', name: 'Room 3', timeZone: 'Asia/Kolkata' },
    ],
    services: [visit],
    windows: weekdays,
    windowsByResource: { r2: closedToday, r3: [] },
    // Only the finished booking: nothing more today for Room 1.
    bookings: [today[0]!],
  });
  open();

  const rowOf = async (name: string) =>
    (await screen.findByRole('link', { name })).closest('li')!;
  expect(
    within(await rowOf('Room 1')).getByText('No more bookings today'),
  ).toBeTruthy();
  expect(within(await rowOf('Room 2')).getByText('Closed today')).toBeTruthy();
  expect(
    within(await rowOf('Room 3')).getByText(
      'No working hours yet. Set them to start taking bookings.',
    ),
  ).toBeTruthy();
  // Only an open day says how full it is.
  expect(within(await rowOf('Room 2')).queryByText(/booked of/)).toBeNull();
});

it('says Closed today for a day off, even on a working weekday', async () => {
  fakeApi({ ...setUp, closedDays: ['2099-01-05'] });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(within(row).getByText('Closed today')).toBeTruthy();
  expect(within(row).queryByText(/booked of/)).toBeNull();
});

it('keeps the bookings still on a day off in view, with a warning', async () => {
  fakeApi({
    ...setUp,
    closedDays: ['2099-01-05'],
    // Priya finished at 10:30 AM; Asha Rao is still to come at 1:00 PM.
    bookings: [today[0]!, today[2]!],
  });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(
    within(row).getByText(
      'Closed today. 1 booking is still on this day: call this patient, then cancel it.',
    ),
  ).toBeTruthy();
  expect(within(row).getByText('1:00 PM · Asha Rao · Check-up')).toBeTruthy();
  expect(within(row).queryByText(/booked of/)).toBeNull();
});

it('does not say Closed today when only another day is closed', async () => {
  fakeApi({ ...setUp, closedDays: ['2099-01-06'] });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(within(row).queryByText(/Closed today/)).toBeNull();
});

it('lists the first five still to come, oldest first, and counts the rest', async () => {
  // Seven half-hour bookings from 12:30 PM in India.
  const start = Date.parse('2099-01-05T07:00:00Z');
  const at = (halfHours: number) =>
    new Date(start + halfHours * 30 * 60000).toISOString();
  const seven = [0, 1, 2, 3, 4, 5, 6].map((n) =>
    booking(`b${n}`, at(n), at(n + 1), `Guest ${n + 1}`),
  );
  fakeApi({ ...setUp, bookings: seven });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(
    within(row)
      .getAllByRole('listitem')
      // The first span is the line itself; the buttons come after it.
      .map((item) => item.querySelector('span')?.textContent),
  ).toEqual([
    '12:30 PM · Guest 1 · Check-up',
    '1:00 PM · Guest 2 · Check-up',
    '1:30 PM · Guest 3 · Check-up',
    '2:00 PM · Guest 4 · Check-up',
    '2:30 PM · Guest 5 · Check-up',
  ]);
  expect(within(row).getByText('and 2 more')).toBeTruthy();
});

it('leaves out the service of a booking when it is not in the list', async () => {
  const unknown = { ...today[2]!, serviceId: 'gone' };
  fakeApi({ ...setUp, bookings: [unknown] });
  open();

  const row = (await screen.findByRole('link', { name: 'Room 1' })).closest(
    'li',
  )!;
  expect(within(row).getByText('1:00 PM · Asha Rao')).toBeTruthy();
  expect(within(row).queryByText(/more$/)).toBeNull();
});

it('gives each row one link that covers the row, with a plain arrow', async () => {
  fakeApi({ ...setUp, resources: [room, london] });
  open();

  const link = await screen.findByRole('link', { name: 'Room 1' });
  expect(link.getAttribute('href')).toBe('/orgs/o1/resources/r1');
  expect(link.className).toContain('after:absolute');
  const row = link.closest('li')!;
  expect(within(row).getAllByRole('link')).toHaveLength(1);
  expect(row.querySelector('[aria-hidden="true"]')?.textContent).toBe('›');
});

it("asks for each room's bookings on that room's own date", async () => {
  // 20:00 UTC is already Tuesday in India and still Monday in London.
  vi.setSystemTime(new Date('2099-01-05T20:00:00Z'));
  const api = fakeApi({ ...setUp, resources: [room, london] });
  open();

  await screen.findByRole('link', { name: 'Room 2' });
  const paths = api.calls
    .filter((call) => call.path.startsWith('/api/orgs/o1/bookings?'))
    .map((call) => call.path);
  expect(paths).toContain(
    '/api/orgs/o1/bookings?resourceId=r1&from=2099-01-06&to=2099-01-06',
  );
  expect(paths).toContain(
    '/api/orgs/o1/bookings?resourceId=r2&from=2099-01-05&to=2099-01-05',
  );
});

it('offers one solid Open schedule for a single room, and none for several', async () => {
  fakeApi(setUp);
  open();

  const link = await screen.findByRole('link', { name: 'Open schedule' });
  expect(link.getAttribute('href')).toBe('/orgs/o1/resources/r1');
  expect(solid()).toEqual([link]);
});

it('has no Open schedule button with several rooms', async () => {
  fakeApi({ ...setUp, resources: [room, london] });
  open();

  await screen.findByRole('link', { name: 'Room 2' });
  expect(screen.queryByRole('link', { name: 'Open schedule' })).toBeNull();
  expect(solid()).toEqual([]);
});

it('adds a room on demand with the browser zone, and stays open for the next one', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const todaySection = await screen.findByRole('region', { name: 'Today' });
  expect(within(todaySection).queryByLabelText('Name')).toBeNull();
  await user.click(
    within(todaySection).getByRole('button', {
      name: 'Add a room or staff member',
    }),
  );
  await user.type(within(todaySection).getByLabelText('Name'), 'Room 2');
  await user.click(
    within(todaySection).getByRole('button', { name: 'Add room' }),
  );

  expect(
    await within(todaySection).findByText('Room or staff member added'),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs/o1/resources')[0]!.body).toEqual({
    name: 'Room 2',
    timeZone: 'Asia/Kolkata',
  });
  // Still open, the name cleared, and Cancel now reads Done.
  expect(
    (within(todaySection).getByLabelText('Name') as HTMLInputElement).value,
  ).toBe('');
  await user.click(within(todaySection).getByRole('button', { name: 'Done' }));
  expect(within(todaySection).queryByLabelText('Name')).toBeNull();
});

it('closes the add-room row with Cancel and sends nothing', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const todaySection = await screen.findByRole('region', { name: 'Today' });
  await user.click(
    within(todaySection).getByRole('button', {
      name: 'Add a room or staff member',
    }),
  );
  await user.click(
    within(todaySection).getByRole('button', { name: 'Cancel' }),
  );

  expect(within(todaySection).queryByLabelText('Name')).toBeNull();
  expect(api.callsTo('POST', '/api/orgs/o1/resources')).toEqual([]);
});

it('starts the time zone picker on the browser zone, mapped', async () => {
  fakeApi(setUp);
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Add a room or staff member' }),
  );
  const picker = await screen.findByRole('combobox', { name: 'Time zone' });
  expect((picker as HTMLInputElement).value).toBe('Asia/Kolkata');
});

it('filters the picker as you type and sends the picked zone', async () => {
  const api = fakeApi(setUp);
  // A zone that is not the default, so picking it changes something.
  browserZoneIs('Europe/London');
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Add a room or staff member' }),
  );
  const picker = await screen.findByRole('combobox', { name: 'Time zone' });
  await user.clear(picker);
  await user.type(picker, 'kolk');
  const option = await screen.findByRole('option', { name: /Asia\/Kolkata/ });
  expect(option.textContent).toContain('GMT+05:30');
  await user.click(option);

  await user.type(screen.getByLabelText('Name'), 'Room 3');
  await user.click(screen.getByRole('button', { name: 'Add room' }));

  await screen.findByText('Room or staff member added');
  expect(api.callsTo('POST', '/api/orgs/o1/resources')[0]!.body).toEqual({
    name: 'Room 3',
    timeZone: 'Asia/Kolkata',
  });
});

it('shows at most 50 zones and says when none match', async () => {
  fakeApi(setUp);
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Add a room or staff member' }),
  );
  const picker = await screen.findByRole('combobox', { name: 'Time zone' });
  await user.clear(picker);
  await user.type(picker, 'a');
  expect(await screen.findAllByRole('option')).toHaveLength(50);

  await user.type(picker, 'zzzz');
  expect(await screen.findByText('No matching time zone')).toBeTruthy();
});

// ---- Services ----

it('lists services like a price list, with the length after the name', async () => {
  fakeApi({
    ...setUp,
    services: [visit, { id: 's2', name: 'Long visit', durationMinutes: 90 }],
  });
  open();

  const list = await screen.findByRole('region', { name: 'Services' });
  const rows = within(list).getAllByRole('listitem');
  expect(rows[0]!.textContent).toContain('Check-up');
  expect(rows[0]!.textContent).toContain('30 min');
  expect(rows[1]!.textContent).toContain('Long visit');
  expect(rows[1]!.textContent).toContain('1 h 30 min');
  // The dotted line is decoration only.
  expect(rows[0]!.querySelector('[aria-hidden="true"]')).toBeTruthy();
});

it('shows staff the services without any buttons', async () => {
  fakeApi({ ...setUp, orgs: [staff] });
  open();

  const list = await screen.findByRole('region', { name: 'Services' });
  expect(within(list).getByText('Check-up')).toBeTruthy();
  expect(within(list).queryByRole('button')).toBeNull();
});

it('adds a service by tapping a length', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const services = await screen.findByRole('region', { name: 'Services' });
  await user.click(
    within(services).getByRole('button', { name: 'Add a service' }),
  );
  // Six lengths to pick from, 30 minutes to start with.
  for (const label of [
    '15 min',
    '30 min',
    '45 min',
    '60 min',
    '90 min',
    'Other',
  ]) {
    expect(within(services).getByRole('radio', { name: label })).toBeTruthy();
  }
  expect(
    (
      within(services).getByRole('radio', {
        name: '30 min',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  await user.type(within(services).getByLabelText('Name'), 'Cleaning');
  await user.click(within(services).getByRole('radio', { name: '45 min' }));
  await user.click(
    within(services).getByRole('button', { name: 'Add service' }),
  );

  expect(await within(services).findByText('Service added')).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs/o1/services')[0]!.body).toEqual({
    name: 'Cleaning',
    durationMinutes: 45,
  });
  // Open for the next one: name cleared, back on 30 minutes.
  expect(
    (within(services).getByLabelText('Name') as HTMLInputElement).value,
  ).toBe('');
  expect(
    (
      within(services).getByRole('radio', {
        name: '30 min',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});

it('takes any length through Other', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const services = await screen.findByRole('region', { name: 'Services' });
  await user.click(
    within(services).getByRole('button', { name: 'Add a service' }),
  );
  expect(within(services).queryByLabelText('Minutes')).toBeNull();
  await user.type(within(services).getByLabelText('Name'), 'Full day');
  await user.click(within(services).getByRole('radio', { name: 'Other' }));
  await user.type(within(services).getByLabelText('Minutes'), '120');
  await user.click(
    within(services).getByRole('button', { name: 'Add service' }),
  );

  await within(services).findByText('Service added');
  expect(api.callsTo('POST', '/api/orgs/o1/services')[0]!.body).toEqual({
    name: 'Full day',
    durationMinutes: 120,
  });
});

it('rejects an Other length of 7 without sending a request', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const services = await screen.findByRole('region', { name: 'Services' });
  await user.click(
    within(services).getByRole('button', { name: 'Add a service' }),
  );
  await user.type(within(services).getByLabelText('Name'), 'Cleaning');
  await user.click(within(services).getByRole('radio', { name: 'Other' }));
  await user.type(within(services).getByLabelText('Minutes'), '7');
  await user.click(
    within(services).getByRole('button', { name: 'Add service' }),
  );

  expect((await within(services).findByRole('alert')).textContent).toBe(
    'Duration must be 5 to 480 minutes, in steps of 5',
  );
  expect(api.callsTo('POST', '/api/orgs/o1/services')).toEqual([]);
});

it('shows only the running form as busy', async () => {
  const api = fakeApi(setUp);
  const release = api.hold('POST', '/api/orgs/o1/services');
  const user = userEvent.setup();
  open();

  const services = await screen.findByRole('region', { name: 'Services' });
  await user.click(
    within(services).getByRole('button', { name: 'Add a service' }),
  );
  await user.type(within(services).getByLabelText('Name'), 'Cleaning');
  await user.click(
    within(services).getByRole('button', { name: 'Add service' }),
  );

  const saving = await screen.findByRole('button', { name: 'Saving…' });
  expect((saving as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole('button', { name: 'Saving…' })).toHaveLength(1);

  release();
  expect(await screen.findByText('Service added')).toBeTruthy();
});

it('edits a service with the form already filled in', async () => {
  const api = fakeApi({
    ...setUp,
    services: [{ id: 's1', name: 'Check-up', durationMinutes: 60 }],
  });
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Edit Check-up' }),
  );
  const services = section('Services');
  expect((services.getByLabelText('Name') as HTMLInputElement).value).toBe(
    'Check-up',
  );
  expect(
    (services.getByRole('radio', { name: '60 min' }) as HTMLInputElement)
      .checked,
  ).toBe(true);

  await user.clear(services.getByLabelText('Name'));
  await user.type(services.getByLabelText('Name'), 'Long check-up');
  await user.click(services.getByRole('radio', { name: '90 min' }));
  await user.click(services.getByRole('button', { name: 'Save' }));

  expect(await services.findByText('Long check-up')).toBeTruthy();
  expect(api.callsTo('PATCH', '/api/orgs/o1/services/s1')[0]!.body).toEqual({
    name: 'Long check-up',
    durationMinutes: 90,
  });
  // The row is back to normal, with the new length.
  expect(services.queryByLabelText('Name')).toBeNull();
  expect(services.getByText('1 h 30 min')).toBeTruthy();
});

it('opens a length that is not on a chip as Other, with the minutes filled in', async () => {
  fakeApi({
    ...setUp,
    services: [{ id: 's1', name: 'Check-up', durationMinutes: 120 }],
  });
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Edit Check-up' }),
  );
  const services = section('Services');
  expect(
    (services.getByRole('radio', { name: 'Other' }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect((services.getByLabelText('Minutes') as HTMLInputElement).value).toBe(
    '120',
  );
});

it('leaves a service alone when an edit is cancelled', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole('button', { name: 'Edit Check-up' }),
  );
  await user.click(section('Services').getByRole('button', { name: 'Cancel' }));

  expect(section('Services').queryByLabelText('Name')).toBeNull();
  expect(api.callsTo('PATCH', '/api/orgs/o1/services/s1')).toEqual([]);
});

// ---- Booking page ----

it('shows the real address with the changeable part marked, as plain text', async () => {
  fakeApi({ ...setUp, orgs: [{ ...owner, bookingSlug: 'northside' }] });
  const user = userEvent.setup();
  open();

  const page = await screen.findByRole('region', { name: 'Booking page' });
  expect(within(page).getByText('Customers book at')).toBeTruthy();
  const mark = page.querySelector('mark');
  expect(mark?.textContent).toBe('northside');
  expect(mark?.parentElement?.textContent).toBe(
    'http://localhost:3000/book/northside',
  );
  // One link only: Open page.
  expect(within(page).getAllByRole('link')).toHaveLength(1);
  const openPage = within(page).getByRole('link', { name: 'Open page' });
  expect(openPage.getAttribute('href')).toBe('/book/northside');
  expect(openPage.getAttribute('target')).toBe('_blank');

  await user.click(within(page).getByRole('button', { name: 'Copy link' }));
  expect(await navigator.clipboard.readText()).toBe(
    'http://localhost:3000/book/northside',
  );
  expect(await within(page).findByText('Copied')).toBeTruthy();
});

// A page that is on, with the owner looking at it.
async function openBookingPageOn() {
  const api = fakeApi({
    ...setUp,
    orgs: [{ ...owner, bookingSlug: 'northside', contactPhone: '9876543210' }],
  });
  const user = userEvent.setup();
  open();
  const page = await screen.findByRole('region', { name: 'Booking page' });
  const patches = () => api.callsTo('PATCH', '/api/orgs/o1');
  return { api, user, page, patches };
}

const dialogGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

const hasFocus = (element: Element) =>
  waitFor(() => expect(document.activeElement).toBe(element));

// Opens Edit address, types the address and presses Save address.
async function saveAddress(
  user: ReturnType<typeof userEvent.setup>,
  page: HTMLElement,
  address: string,
) {
  await user.click(within(page).getByRole('button', { name: 'Edit address' }));
  const field = within(page).getByLabelText('Booking page address');
  await user.clear(field);
  await user.type(field, address);
  await user.click(within(page).getByRole('button', { name: 'Save address' }));
}

it('asks before turning the booking page off, with the safe choice focused', async () => {
  const { user, page, patches } = await openBookingPageOn();
  await user.click(within(page).getByRole('button', { name: 'Turn off' }));

  const dialog = await screen.findByRole('dialog', {
    name: 'Turn off the booking page?',
  });
  expect(dialog.textContent).toContain(
    "Customers can't book online, and http://localhost:3000/book/northside stops working. Another business could take this address. Bookings already made stay, and their cancel links keep working.",
  );
  const keep = within(dialog).getByRole('button', { name: 'Keep it on' });
  await hasFocus(keep);
  await user.click(keep);

  await dialogGone();
  expect(patches()).toEqual([]);
  expect(within(page).getByRole('link', { name: 'Open page' })).toBeTruthy();
});

it('turns the booking page off after confirming, and focuses the note', async () => {
  const { user, page, patches } = await openBookingPageOn();
  await user.click(within(page).getByRole('button', { name: 'Turn off' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Turn off' }));

  await dialogGone();
  const note = await within(page).findByText('Booking page turned off');
  await hasFocus(note);
  expect(patches()[0]!.body).toEqual({ bookingSlug: null });
  // Off: no more address or Open page, and the box offers to turn it on.
  expect(within(page).queryByRole('link', { name: 'Open page' })).toBeNull();
  expect(within(page).getByRole('button', { name: 'Turn on' })).toBeTruthy();

  // Turning it on again: the new note takes the focus, no dialog comes back.
  await user.click(within(page).getByRole('button', { name: 'Turn on' }));
  const onNote = await within(page).findByText('Booking page turned on');
  await hasFocus(onNote);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each(['northside', '  NorthSide '])(
  'saves "%s", the same address, without asking',
  async (typed) => {
    const { user, page, patches } = await openBookingPageOn();
    await saveAddress(user, page, typed);

    await within(page).findByText('Booking page address saved');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patches()).toHaveLength(1);
  },
);

it('asks before changing the address, showing it as it will be saved', async () => {
  const { user, page, patches } = await openBookingPageOn();
  await saveAddress(user, page, 'North-Clinic');

  const dialog = await screen.findByRole('dialog', {
    name: 'Change the address?',
  });
  expect(dialog.textContent).toContain(
    'http://localhost:3000/book/northside stops working, including links you have shared. Customers will book at http://localhost:3000/book/north-clinic. Cancel links keep working.',
  );
  await hasFocus(
    within(dialog).getByRole('button', { name: 'Keep old address' }),
  );
  expect(patches()).toEqual([]);

  await user.click(
    within(dialog).getByRole('button', { name: 'Change address' }),
  );
  await dialogGone();
  const note = await within(page).findByText('Booking page address saved');
  await hasFocus(note);
  expect(page.querySelector('mark')?.textContent).toBe('north-clinic');
  expect(patches()).toHaveLength(1);
  expect(patches()[0]!.body).toEqual({ bookingSlug: 'north-clinic' });
});

it('keeps the typed address in the open form on Keep old address', async () => {
  const { user, page, patches } = await openBookingPageOn();
  await saveAddress(user, page, 'north-clinic');
  const dialog = await screen.findByRole('dialog');
  await user.click(
    within(dialog).getByRole('button', { name: 'Keep old address' }),
  );

  await dialogGone();
  const field = within(page).getByLabelText('Booking page address');
  expect((field as HTMLInputElement).value).toBe('north-clinic');
  expect(patches()).toEqual([]);
});

it('says a taken address inside the dialog, and forgets it once closed', async () => {
  const { api, user, page } = await openBookingPageOn();
  api.failNext('PATCH', '/api/orgs/o1', 409, { error: 'Conflict' });
  await saveAddress(user, page, 'north-clinic');
  const dialog = await screen.findByRole('dialog');
  await user.click(
    within(dialog).getByRole('button', { name: 'Change address' }),
  );

  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'That address is taken. Try another.',
  );
  await user.click(
    within(dialog).getByRole('button', { name: 'Keep old address' }),
  );
  await dialogGone();
  expect(within(page).queryByRole('alert')).toBeNull();

  // Asking again starts clean.
  await user.click(within(page).getByRole('button', { name: 'Save address' }));
  const again = await screen.findByRole('dialog');
  expect(within(again).queryByRole('alert')).toBeNull();
});

it('shows the address field after /book/', async () => {
  const { user, page } = await openBookingPageOn();
  await user.click(within(page).getByRole('button', { name: 'Edit address' }));

  const field = within(page).getByLabelText('Booking page address');
  expect(field.closest('[data-slot="input-group"]')?.textContent).toBe(
    '/book/',
  );
});

it('switches Copy back after 2 seconds, and tells screen readers', async () => {
  const { page } = await openBookingPageOn();
  const status = within(page)
    .getAllByRole('status')
    .find((element) => element.className.includes('sr-only'))!;
  expect(status.textContent).toBe('');

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  fireEvent.click(within(page).getByRole('button', { name: 'Copy link' }));
  await after(0);
  expect(within(page).getByRole('button', { name: 'Copied' })).toBeTruthy();
  expect(status.textContent).toBe('Link copied');

  await after(1999);
  expect(within(page).getByRole('button', { name: 'Copied' })).toBeTruthy();
  await after(1);
  expect(within(page).getByRole('button', { name: 'Copy link' })).toBeTruthy();
  expect(status.textContent).toBe('');
});

it('offers an owner with the page off an address made from the name, in a neutral box', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const page = await screen.findByRole('region', { name: 'Booking page' });
  const box = within(page);
  const line = box.getByText(
    "Your booking page is off. Customers can't book online.",
  );
  expect(
    (box.getByLabelText('Booking page address') as HTMLInputElement).value,
  ).toBe('northside-clinic');
  // The checklist is the only tinted box, and not a green one here.
  const frame = line.closest('div')!;
  expect(frame.className).toContain('bg-card');
  expect(frame.className).not.toContain('bg-primary');
  expect(frame.className).not.toContain('bg-accent');

  expect(
    box
      .getByLabelText('Booking page address')
      .closest('[data-slot="input-group"]')?.textContent,
  ).toBe('/book/');
  await user.type(box.getByLabelText('Phone number'), '+91 98765 43210');
  await user.click(box.getByRole('button', { name: 'Turn on' }));
  const note = await box.findByText('Booking page turned on');
  await waitFor(() => expect(document.activeElement).toBe(note));
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    bookingSlug: 'northside-clinic',
    contactPhone: '+91 98765 43210',
    contactEmail: null,
  });
});

it('says when an address is taken', async () => {
  const api = fakeApi(setUp);
  api.failNext('PATCH', '/api/orgs/o1', 409, { error: 'Conflict' });
  const user = userEvent.setup();
  open();

  const box = await screen.findByRole('region', { name: 'Booking page' });
  await user.type(within(box).getByLabelText('Phone number'), '9876543210');
  await user.click(within(box).getByRole('button', { name: 'Turn on' }));

  expect((await within(box).findByRole('alert')).textContent).toBe(
    'That address is taken. Try another.',
  );
});

it('edits the address in place', async () => {
  const api = fakeApi({
    ...setUp,
    orgs: [{ ...owner, bookingSlug: 'northside' }],
  });
  const user = userEvent.setup();
  open();

  const page = await screen.findByRole('region', { name: 'Booking page' });
  await user.click(within(page).getByRole('button', { name: 'Edit address' }));
  const field = within(page).getByLabelText('Booking page address');
  expect((field as HTMLInputElement).value).toBe('northside');
  expect(
    within(page).getByText(/Changing it breaks links you have shared/),
  ).toBeTruthy();
  await user.clear(field);
  await user.type(field, 'north-clinic');
  await user.click(within(page).getByRole('button', { name: 'Save address' }));
  await user.click(
    await screen.findByRole('button', { name: 'Change address' }),
  );
  await dialogGone();

  await waitFor(() =>
    expect(page.querySelector('mark')?.textContent).toBe('north-clinic'),
  );
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    bookingSlug: 'north-clinic',
  });
  expect(
    await within(page).findByText('Booking page address saved'),
  ).toBeTruthy();
});

it('shows staff the address and the buttons that only read, while it is on', async () => {
  fakeApi({ ...setUp, orgs: [{ ...staff, bookingSlug: 'northside' }] });
  open();

  const page = await screen.findByRole('region', { name: 'Booking page' });
  expect(page.querySelector('mark')?.textContent).toBe('northside');
  expect(within(page).getByRole('button', { name: 'Copy link' })).toBeTruthy();
  expect(within(page).getByRole('link', { name: 'Open page' })).toBeTruthy();
  expect(
    within(page).queryByRole('button', { name: 'Edit address' }),
  ).toBeNull();
  expect(within(page).queryByRole('button', { name: 'Turn off' })).toBeNull();
});

it('shows staff nothing about the booking page while it is off', async () => {
  fakeApi({ ...setUp, orgs: [staff] });
  open();

  await screen.findByRole('link', { name: 'Room 1' });
  noSection('Booking page');
});

// ---- Contact details ----

it('asks for a phone and an optional email when turning the page on, and sends them with the address', async () => {
  const api = fakeApi({
    ...setUp,
    orgs: [{ ...owner, contactPhone: '9876543210' }],
  });
  const user = userEvent.setup();
  open();

  const box = within(
    await screen.findByRole('region', { name: 'Booking page' }),
  );
  expect(box.getByText('Shown to your customers')).toBeTruthy();
  const phone = box.getByLabelText('Phone number') as HTMLInputElement;
  expect(phone.required).toBe(true);
  // What is already saved is filled in.
  expect(phone.value).toBe('9876543210');
  const email = box.getByLabelText('Email (optional)') as HTMLInputElement;
  expect(email.required).toBe(false);

  await user.clear(phone);
  await user.type(phone, '  +91 91234 56789 ');
  await user.type(email, 'hello@northside.example');
  await user.click(box.getByRole('button', { name: 'Turn on' }));

  expect(await box.findByText('Booking page turned on')).toBeTruthy();
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    bookingSlug: 'northside-clinic',
    contactPhone: '+91 91234 56789',
    contactEmail: 'hello@northside.example',
  });
});

it('does not send the request without a phone', async () => {
  const api = fakeApi(setUp);
  const user = userEvent.setup();
  open();

  const box = await screen.findByRole('region', { name: 'Booking page' });
  await user.click(within(box).getByRole('button', { name: 'Turn on' }));

  expect(api.callsTo('PATCH', '/api/orgs/o1')).toEqual([]);
});

it("shows the server's message about the phone", async () => {
  const api = fakeApi(setUp);
  api.failNext('PATCH', '/api/orgs/o1', 400, {
    error: 'Bad Request',
    details: [
      {
        path: 'contactPhone',
        message:
          'Enter a 10-digit Indian phone number. For a landline, include the area code.',
      },
    ],
  });
  const user = userEvent.setup();
  open();

  const box = await screen.findByRole('region', { name: 'Booking page' });
  await user.type(within(box).getByLabelText('Phone number'), '555');
  await user.click(within(box).getByRole('button', { name: 'Turn on' }));

  expect((await within(box).findByRole('alert')).textContent).toBe(
    'Enter a 10-digit Indian phone number. For a landline, include the area code.',
  );
});

it('shows the contact details while the page is on, and lets the owner edit them in place', async () => {
  const api = fakeApi({
    ...setUp,
    orgs: [
      {
        ...owner,
        bookingSlug: 'northside',
        contactPhone: '+91 98765 43210',
        contactEmail: 'hello@northside.example',
      },
    ],
  });
  const user = userEvent.setup();
  open();

  const page = within(
    await screen.findByRole('region', { name: 'Booking page' }),
  );
  expect(page.getByText('Phone: +91 98765 43210')).toBeTruthy();
  expect(page.getByText('Email: hello@northside.example')).toBeTruthy();

  await user.click(page.getByRole('button', { name: 'Edit contact details' }));
  const phone = page.getByLabelText('Phone number') as HTMLInputElement;
  expect(phone.value).toBe('+91 98765 43210');
  await user.clear(phone);
  await user.type(phone, '9123456789');
  await user.clear(page.getByLabelText('Email (optional)'));
  await user.click(page.getByRole('button', { name: 'Save contact details' }));

  const note = await page.findByText('Contact details saved');
  await waitFor(() => expect(document.activeElement).toBe(note));
  // Only the contact details go; the page stays on.
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    contactPhone: '9123456789',
    contactEmail: null,
  });
  await waitFor(() => expect(page.getByText('Phone: 9123456789')).toBeTruthy());
  expect(page.queryByText(/^Email:/)).toBeNull();
  // The form closed with the save.
  expect(page.queryByLabelText('Phone number')).toBeNull();
});

it('does not send a blank phone while the page is on', async () => {
  const api = fakeApi({
    ...setUp,
    orgs: [{ ...owner, bookingSlug: 'northside', contactPhone: '9876543210' }],
  });
  const user = userEvent.setup();
  open();

  const page = within(
    await screen.findByRole('region', { name: 'Booking page' }),
  );
  await user.click(page.getByRole('button', { name: 'Edit contact details' }));
  await user.clear(page.getByLabelText('Phone number'));
  await user.click(page.getByRole('button', { name: 'Save contact details' }));

  expect(api.callsTo('PATCH', '/api/orgs/o1')).toEqual([]);
});

it('asks the owner of a page that is on without a phone to add one', async () => {
  const api = fakeApi({
    ...setUp,
    orgs: [{ ...owner, bookingSlug: 'northside' }],
  });
  const user = userEvent.setup();
  open();

  const page = within(
    await screen.findByRole('region', { name: 'Booking page' }),
  );
  expect(page.getByText(/^No phone number yet/)).toBeTruthy();
  await user.click(page.getByRole('button', { name: 'Add a phone number' }));
  await user.type(page.getByLabelText('Phone number'), '9876543210');
  await user.click(page.getByRole('button', { name: 'Save contact details' }));

  expect(await page.findByText('Contact details saved')).toBeTruthy();
  expect(api.callsTo('PATCH', '/api/orgs/o1')[0]!.body).toEqual({
    contactPhone: '9876543210',
    contactEmail: null,
  });
});

it('shows staff the contact details but no way to change them', async () => {
  fakeApi({
    ...setUp,
    orgs: [
      {
        ...staff,
        bookingSlug: 'northside',
        contactPhone: '9876543210',
        contactEmail: null,
      },
    ],
  });
  open();

  const page = within(
    await screen.findByRole('region', { name: 'Booking page' }),
  );
  expect(page.getByText('Phone: 9876543210')).toBeTruthy();
  expect(
    page.queryByRole('button', { name: 'Edit contact details' }),
  ).toBeNull();
  expect(page.queryByRole('button', { name: 'Add a phone number' })).toBeNull();
});

// ---- One solid button ----

it('has exactly one solid button on a new business', async () => {
  // A new business: the next checklist step.
  fakeApi({ orgs: [owner] });
  open();
  await screen.findByRole('region', { name: 'Set up your business' });
  expect(solid()).toHaveLength(1);
});

it('makes the submit of an opened inline form solid, but not a form that is always there', async () => {
  fakeApi(setUp);
  const user = userEvent.setup();
  open();

  await screen.findByRole('link', { name: 'Open schedule' });
  await user.click(
    section('Today').getByRole('button', {
      name: 'Add a room or staff member',
    }),
  );
  await user.click(
    section('Services').getByRole('button', { name: 'Add a service' }),
  );
  await user.click(screen.getByRole('button', { name: 'Edit Check-up' }));
  // The booking page's Turn on form is always on the page and has no Cancel,
  // so its button stays outline.
  expect(
    section('Booking page').getByRole('button', { name: 'Turn on' }),
  ).toBeTruthy();
  expect(solid().map((element) => element.textContent)).toEqual([
    'Open schedule',
    'Add room',
    'Save',
    'Add service',
  ]);
});
