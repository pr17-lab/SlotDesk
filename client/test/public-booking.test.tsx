import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Org, type Slot } from './fake-api';
import { fakeTurnstile } from './fake-turnstile';

const business: Org = {
  id: 'o1',
  name: 'Sunrise Physio',
  role: 'owner',
  bookingSlug: 'sunrise-physio',
  contactPhone: '+91 98765 43210',
  contactEmail: 'hello@sunrise.example',
};
const room = { id: 'r1', name: 'Consultation room', timeZone: 'Asia/Kolkata' };
const doctor = { id: 'r2', name: 'Dr Mehta', timeZone: 'Asia/Kolkata' };
const consultation = { id: 's1', name: 'Consultation', durationMinutes: 30 };

// 9:00 and 9:30 AM on Monday 5 January 2099 in India, and 10:00 AM on the
// Tuesday.
const nine: Slot = {
  startsAt: '2099-01-05T03:30:00Z',
  endsAt: '2099-01-05T04:00:00Z',
};
const nineThirty: Slot = {
  startsAt: '2099-01-05T04:00:00Z',
  endsAt: '2099-01-05T04:30:00Z',
};
const tuesdayTen: Slot = {
  startsAt: '2099-01-06T04:30:00Z',
  endsAt: '2099-01-06T05:00:00Z',
};

function open(
  given: Parameters<typeof fakeApi>[0] = {},
  path = '/book/sunrise-physio',
) {
  const api = fakeApi({
    orgs: [business],
    resources: [room],
    services: [consultation],
    slots: [nine, nineThirty, tuesdayTen],
    ...given,
  });
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
  return api;
}

// The page has loaded once its heading shows.
const loaded = () =>
  screen.findByRole('heading', { level: 1, name: 'Book a time' });

const dayButtons = () =>
  within(screen.getByRole('group', { name: 'Day' })).getAllByRole('button');

// One day is shown at a time: this presses its button.
const pickDay = (label: string) =>
  userEvent.click(
    within(screen.getByRole('group', { name: 'Day' })).getByRole('button', {
      name: label,
    }),
  );

// The heading of the day on screen, like "Mon 5 JanToday".
const shownDay = () => screen.getByRole('heading', { level: 3 }).textContent;

const dialog = () => within(screen.getByRole('dialog'));

async function chooseNine() {
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Book 9:00 AM on Monday 5 January',
    }),
  );
  await screen.findByRole('dialog');
}

async function fillIn() {
  await userEvent.type(dialog().getByLabelText('Your name'), 'Meera');
  await userEvent.type(dialog().getByLabelText('Phone number'), '98765 43210');
  await userEvent.type(
    dialog().getByLabelText('Email (optional)'),
    'meera@example.com',
  );
}

const posts = (api: ReturnType<typeof fakeApi>) =>
  api.callsTo('POST', '/api/public/sunrise-physio/bookings');

// A cancel link's secret: 32 random bytes in base64url, no padding.
const secretPattern = /^[A-Za-z0-9_-]{43}$/;

// 7:30 AM on Monday 5 January 2099 in India.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2099-01-05T02:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the business, its service and the free times by day', async () => {
  const api = open();

  expect(await loaded()).toBeTruthy();
  const service = screen.getByLabelText('Service') as HTMLSelectElement;
  expect(service.selectedOptions[0].textContent).toBe('Consultation · 30 min');
  // One resource, so nothing to choose.
  expect(screen.queryByLabelText('Doctor')).toBeNull();
  expect(shownDay()).toBe('Mon 5 JanToday');
  expect(
    screen.getByRole('button', { name: 'Book 9:30 AM on Monday 5 January' }),
  ).toBeTruthy();
  await pickDay('Tue 6');
  expect(
    screen.getByRole('button', { name: 'Book 10:00 AM on Tuesday 6 January' }),
  ).toBeTruthy();
  await pickDay('Wed 7');
  expect(screen.getByText('No free times for this service')).toBeTruthy();
  expect(
    screen.getByText('Times are in India Standard Time (IST).'),
  ).toBeTruthy();
  expect(
    api.callsTo(
      'GET',
      '/api/public/sunrise-physio/resources/r1/availability?serviceId=s1&from=2099-01-05&to=2099-01-11',
    ),
  ).toHaveLength(1);
  // A customer is never asked about a session.
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  expect(api.callsTo('GET', '/api/auth/get-session')).toHaveLength(0);
});

it('finds the business from a link typed in capitals', async () => {
  open({}, '/book/Sunrise-Physio');

  await loaded();
  expect(
    within(screen.getByRole('banner')).getByText('Sunrise Physio'),
  ).toBeTruthy();
});

it('offers "Doctor" when there is more than one doctor', async () => {
  const api = open({ resources: [room, doctor] });

  const choice = (await screen.findByLabelText('Doctor')) as HTMLSelectElement;
  expect([...choice.options].map((option) => option.textContent)).toEqual([
    'Consultation room',
    'Dr Mehta',
  ]);
  await userEvent.selectOptions(choice, 'r2');

  await waitFor(() =>
    expect(
      api.calls.some((call) =>
        call.path.startsWith(
          '/api/public/sunrise-physio/resources/r2/availability?',
        ),
      ),
    ).toBe(true),
  );
});

it.each([
  ['an unknown link', { orgs: [{ ...business, bookingSlug: 'other' }] }],
  ['the bot check turned off', { turnstileSiteKey: null }],
  ['no service yet', { services: [] }],
])('says online booking is not available for %s', async (_, given) => {
  const api = open(given);

  expect(
    await screen.findByRole('region', {
      name: "Online booking isn't available",
    }),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "This page isn't taking bookings right now. Contact the clinic to book.",
    ),
  ).toBeTruthy();
  expect(
    api.calls.filter((call) => call.path.includes('/availability')),
  ).toHaveLength(0);
});

it('books a time and shows what was booked', async () => {
  const check = fakeTurnstile();
  const api = open();

  await chooseNine();
  expect(
    screen.getByRole('heading', { name: 'Book 9:00 AM, Monday 5 January' }),
  ).toBeTruthy();
  expect(check.widgets).toHaveLength(1);
  expect(check.widgets[0].options.sitekey).toBe('test-site-key');
  await fillIn();
  check.pass('token-1');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));

  const card = within(
    await screen.findByRole('region', { name: "You're booked" }),
  );
  expect(posts(api)[0].body).toEqual({
    resourceId: 'r1',
    serviceId: 's1',
    startsAt: '2099-01-05T03:30:00Z',
    customerName: 'Meera',
    customerPhone: '98765 43210',
    customerEmail: 'meera@example.com',
    turnstileToken: 'token-1',
    manageToken: expect.stringMatching(secretPattern),
  });
  expect(card.getByText('Sunrise Physio')).toBeTruthy();
  expect(card.getByText('Consultation')).toBeTruthy();
  expect(card.getByText('Mon 5 Jan, 9:00 AM IST')).toBeTruthy();
  expect(card.getByText('Meera')).toBeTruthy();
  // 9:00 is less than 24 hours away, so there is no cancel link.
  expect(
    card.getByText(
      "This booking starts within 24 hours, so it can't be cancelled online. Contact the clinic to cancel.",
    ),
  ).toBeTruthy();
  expect(card.queryByLabelText('Your cancel link')).toBeNull();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await userEvent.click(
    card.getByRole('button', { name: 'Book another time' }),
  );
  expect(
    await screen.findByRole('button', {
      name: 'Book 9:30 AM on Monday 5 January',
    }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Book 9:00 AM on Monday 5 January' }),
  ).toBeNull();
});

it('shows a cancel link for a booking more than 24 hours away', async () => {
  const check = fakeTurnstile();
  const api = open();

  await loaded();
  await pickDay('Tue 6');
  await userEvent.click(
    screen.getByRole('button', { name: 'Book 10:00 AM on Tuesday 6 January' }),
  );
  await screen.findByRole('dialog');
  await fillIn();
  check.pass('token-1');
  const user = userEvent.setup();
  await user.click(dialog().getByRole('button', { name: 'Book' }));

  const card = within(
    await screen.findByRole('region', { name: "You're booked" }),
  );
  const secret = (posts(api)[0].body as { manageToken: string }).manageToken;
  expect(secret).toMatch(secretPattern);
  const field = card.getByLabelText('Your cancel link') as HTMLInputElement;
  const link = `${window.location.origin}/manage#${secret}`;
  expect(field.value).toBe(link);
  expect(field.readOnly).toBe(true);
  // 24 hours before 10:00 AM on Tuesday.
  expect(
    card.getByText(
      'Save this link. You can cancel online until Mon 5 Jan, 10:00 AM IST. Anyone with it can cancel this booking.',
    ),
  ).toBeTruthy();
  expect(
    card.getByText('To change a booking, contact the clinic.'),
  ).toBeTruthy();
  expect(card.getByText('Clinic')).toBeTruthy();

  await user.click(card.getByRole('button', { name: 'Copy link' }));
  expect(await navigator.clipboard.readText()).toBe(link);
  expect(await card.findByText('Copied')).toBeTruthy();
});

it('asks for the check before sending anything', async () => {
  const check = fakeTurnstile();
  const api = open();

  await chooseNine();
  await fillIn();
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
  expect((await dialog().findByRole('alert')).textContent).toBe(
    'Please complete the check first',
  );

  // A token that ran out counts as no token.
  check.pass();
  check.expire();
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
  expect(dialog().getByRole('alert').textContent).toBe(
    'Please complete the check first',
  );
  expect(posts(api)).toHaveLength(0);
});

it.each([
  [
    409,
    { error: 'Conflict' },
    'Someone just booked this time. Please pick another.',
  ],
  [
    429,
    { error: 'Daily limit reached' },
    'Online booking is paused for today. Please contact the clinic.',
  ],
  [
    429,
    { error: 'Too Many Requests' },
    'Too many requests, wait a few minutes',
  ],
  [
    503,
    { error: 'Service Unavailable' },
    "The booking check isn't answering. Try again in a minute.",
  ],
  [
    400,
    {
      error: 'Bad Request',
      details: [
        { path: 'turnstileToken', message: 'Please complete the check again' },
      ],
    },
    'Please complete the check again',
  ],
  [404, { error: 'Not found' }, 'This booking page is no longer available.'],
])(
  'after a %i shows its message and a fresh check',
  async (status, body, message) => {
    const check = fakeTurnstile();
    const api = open();
    api.failNext('POST', '/api/public/sunrise-physio/bookings', status, body);

    await chooseNine();
    await fillIn();
    check.pass('token-1');
    await userEvent.click(dialog().getByRole('button', { name: 'Book' }));

    expect((await dialog().findByRole('alert')).textContent).toBe(message);
    // A token works once, so the old widget goes and a new one is drawn.
    await waitFor(() => expect(check.widgets).toHaveLength(2));
    expect(check.removed).toEqual(['w1']);
    await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
    await waitFor(() =>
      expect(dialog().getByRole('alert').textContent).toBe(
        'Please complete the check first',
      ),
    );
    expect(posts(api)).toHaveLength(1);
  },
);

it('removes the check when the dialog closes', async () => {
  const check = fakeTurnstile();
  open();

  await chooseNine();
  await userEvent.click(dialog().getByRole('button', { name: 'Close' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(check.removed).toEqual(['w1']);
});

it('says so when the check cannot load', async () => {
  // No fake: the page adds Cloudflare's script, which then fails.
  open();

  await chooseNine();
  const script = document.head.querySelector<HTMLScriptElement>(
    'script[src*="challenges.cloudflare.com"]',
  );
  expect(script?.src).toBe(
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  );
  script?.dispatchEvent(new Event('error'));

  expect((await dialog().findByRole('alert')).textContent).toBe(
    'The booking check could not load. Reload the page to try again.',
  );
  script?.remove();
});

it('moves by week inside the 30 days and no further', async () => {
  open();

  await loaded();
  expect(screen.queryByRole('link', { name: 'Previous 7 days' })).toBeNull();
  const next = screen.getByRole('link', { name: 'Next 7 days' });
  expect(next.getAttribute('href')).toBe(
    '/book/sunrise-physio?from=2099-01-12&service=s1&with=r1',
  );
});

it('shows the last week only up to the 30th day', async () => {
  open({}, '/book/sunrise-physio?from=2099-02-02');

  await loaded();
  expect(screen.queryByRole('link', { name: 'Next 7 days' })).toBeNull();
  expect(
    screen.getByRole('link', { name: 'Previous 7 days' }).getAttribute('href'),
  ).toBe('/book/sunrise-physio?from=2099-01-26&service=s1&with=r1');
  expect(dayButtons().map((button) => button.textContent)).toEqual([
    'Mon 2',
    'Tue 3',
    'Wed 4',
  ]);
});

it('starts today when the week in the link is out of range', async () => {
  open({}, '/book/sunrise-physio?from=2099-03-02');

  expect(
    await screen.findByRole('heading', { level: 3, name: /^Mon 5 Jan/ }),
  ).toBeTruthy();
});

it('keeps a strange link inside the public API', async () => {
  const api = open({}, '/book/..%2Forgs');

  await screen.findByRole('region', { name: "Online booking isn't available" });
  expect(api.calls.map((call) => call.path)).toEqual(['/api/public/..%2Forgs']);
});

// A quoted v4 UUID, as the IETF draft writes the Idempotency-Key header.
const quotedUuid =
  /^"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"$/;

it('sends the same key on every try in a dialog, and a new key in a new dialog', async () => {
  const check = fakeTurnstile();
  const api = open();
  const bookingsPath = '/api/public/sunrise-physio/bookings';
  api.failNext('POST', bookingsPath, 503, { error: 'Service Unavailable' });

  await chooseNine();
  await fillIn();
  check.pass('token-1');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
  await dialog().findByRole('alert');
  await waitFor(() => expect(check.widgets).toHaveLength(2));
  api.failNext('POST', bookingsPath, 503, { error: 'Service Unavailable' });
  check.pass('token-2');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
  await waitFor(() => expect(posts(api)).toHaveLength(2));
  await userEvent.click(dialog().getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await chooseNine();
  await fillIn();
  check.pass('token-3');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));
  expect(
    await screen.findByRole('region', { name: "You're booked" }),
  ).toBeTruthy();

  const [key1, key2, key3] = posts(api).map(
    (call) => call.headers?.['Idempotency-Key'],
  );
  expect(key1).toMatch(quotedUuid);
  expect(key2).toBe(key1);
  expect(key3).toMatch(quotedUuid);
  expect(key3).not.toBe(key1);
  // The cancel secret goes with the key, so a retry still shows a working link.
  const [secret1, secret2, secret3] = posts(api).map(
    (call) => (call.body as { manageToken: string }).manageToken,
  );
  expect(secret1).toMatch(secretPattern);
  expect(secret2).toBe(secret1);
  expect(secret3).toMatch(secretPattern);
  expect(secret3).not.toBe(secret1);
});

it('says the booking already went through for a 422', async () => {
  const check = fakeTurnstile();
  const api = open();
  api.failNext('POST', '/api/public/sunrise-physio/bookings', 422, {
    error: 'Idempotency key reused',
  });

  await chooseNine();
  await fillIn();
  check.pass('token-1');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));

  expect((await dialog().findByRole('alert')).textContent).toBe(
    'Your booking already went through with the details you first entered. If something is wrong, contact the clinic.',
  );
});

// ---- Contact details ----

it('shows how to reach the business, with a tap-to-call link', async () => {
  open();

  await loaded();
  const phone = screen.getByRole('link', { name: '+91 98765 43210' });
  expect(phone.getAttribute('href')).toBe('tel:+919876543210');
  const email = screen.getByRole('link', { name: 'hello@sunrise.example' });
  expect(email.getAttribute('href')).toBe('mailto:hello@sunrise.example');
});

it('says so when the business has no phone, and shows no empty email', async () => {
  open({ orgs: [{ ...business, contactPhone: null, contactEmail: null }] });

  await loaded();
  expect(
    screen.getByText("This clinic hasn't added a phone number yet."),
  ).toBeTruthy();
  expect(screen.queryByText(/^Email:/)).toBeNull();
});

it('shows the contact details on the confirmation, after the way to change a booking', async () => {
  const check = fakeTurnstile();
  open();

  await chooseNine();
  await fillIn();
  check.pass('token-1');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));

  const card = within(
    await screen.findByRole('region', { name: "You're booked" }),
  );
  expect(
    card.getByRole('link', { name: '+91 98765 43210' }).getAttribute('href'),
  ).toBe('tel:+919876543210');
  expect(
    card.getByRole('link', { name: 'hello@sunrise.example' }),
  ).toBeTruthy();
});

it('shows the contact details when the page is not taking bookings', async () => {
  open({ services: [] });
  await screen.findByRole('region', { name: "Online booking isn't available" });
  expect(screen.getByRole('link', { name: '+91 98765 43210' })).toBeTruthy();
});

it('shows no contact details for an unknown link', async () => {
  open({ orgs: [{ ...business, bookingSlug: 'other' }] });
  await screen.findByRole('region', { name: "Online booking isn't available" });
  // Only the skip link and the header's logo: no phone or email link.
  expect(
    screen.getAllByRole('link').map((link) => link.getAttribute('href')),
  ).toEqual(['#main', '/']);
  expect(screen.queryByText(/phone number/)).toBeNull();
});

// ---- The header and one day at a time ----

it.each([
  ['the booking page', {}, 'Book a time'],
  ['a page not taking bookings', { services: [] }, undefined],
])(
  'heads %s with the business name and links nowhere in SlotDesk',
  async (_, given, heading) => {
    open(given);

    if (heading) await loaded();
    else await screen.findByRole('region', { name: /isn't available/ });
    const header = within(screen.getByRole('banner'));
    expect(header.getByText('Sunrise Physio')).toBeTruthy();
    expect(header.queryByRole('link')).toBeNull();
    expect(screen.queryByText('SlotDesk')).toBeNull();
    expect(screen.getByText('Powered by SlotDesk')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link')
        .filter((link) => link.getAttribute('href') === '/'),
    ).toHaveLength(0);
  },
);

it('starts on the first day of the week that has free times', async () => {
  open({ slots: [tuesdayTen] });

  await loaded();
  expect(shownDay()).toBe('Tue 6 Jan');
  expect(
    dayButtons()
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.textContent),
  ).toEqual(['Tue 6']);
});

it('starts on the first day when no day has free times', async () => {
  open({ slots: [] });

  await loaded();
  expect(shownDay()).toBe('Mon 5 JanToday');
});

it('shows only the picked day', async () => {
  open();

  await loaded();
  await pickDay('Tue 6');
  expect(shownDay()).toBe('Tue 6 Jan');
  expect(
    screen
      .getAllByRole('button', { name: /^Book / })
      .map((button) => button.textContent),
  ).toEqual(['10:00 AM']);
});

it.each([
  ['a closed day', 'Sat 10', 'Closed'],
  ['today with no time left', 'Mon 5', 'No more times today'],
  ['an open day with nothing free', 'Wed 7', 'No free times for this service'],
])('says why %s has no times', async (_, label, reason) => {
  open({ slots: [tuesdayTen], openWeekdays: [1, 2, 3] });

  await loaded();
  await pickDay(label);
  expect(screen.getByText(reason)).toBeTruthy();
  // A customer can't see bookings, so the page never claims there are any.
  expect(screen.queryByText('Fully booked')).toBeNull();
  expect(
    screen.queryByText('Try another day, or contact the clinic.') !== null,
  ).toBe(reason === 'No free times for this service');
});

it('says the room is not available on a closed day, by name', async () => {
  // Wed 7 is a working weekday that the business closed.
  open({
    slots: [tuesdayTen],
    openWeekdays: [1, 2, 3],
    closedDays: ['2099-01-07'],
  });

  await loaded();
  await pickDay('Wed 7');
  expect(
    screen.getByText(
      "Consultation room isn't available on this day. Please pick another day.",
    ),
  ).toBeTruthy();
  // Not the generic reasons, and no "contact the clinic" hint.
  expect(screen.queryByText('No free times for this service')).toBeNull();
  expect(screen.queryByText('Closed')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Book / })).toBeNull();
});

it('says the closed-day message only for the closed day', async () => {
  open({
    slots: [tuesdayTen],
    openWeekdays: [1, 2, 3],
    closedDays: ['2099-01-07'],
  });

  await loaded();
  await pickDay('Wed 7');
  await pickDay('Tue 6');
  expect(screen.queryByText(/isn't available on this day/)).toBeNull();
  expect(screen.getAllByRole('button', { name: /^Book / })).toHaveLength(1);
  await pickDay('Mon 5');
  expect(screen.getByText('No more times today')).toBeTruthy();
  expect(screen.queryByText(/isn't available on this day/)).toBeNull();
});

it('names the chosen room in the closed-day message', async () => {
  open(
    {
      resources: [room, doctor],
      slots: [],
      openWeekdays: [1, 2, 3],
      closedDays: ['2099-01-07'],
    },
    '/book/sunrise-physio?with=r2',
  );

  await loaded();
  await pickDay('Wed 7');
  expect(
    screen.getByText(
      "Dr Mehta isn't available on this day. Please pick another day.",
    ),
  ).toBeTruthy();
});

// A slot at a local time on Monday 5 January in India.
const at = (utc: string): Slot => ({
  startsAt: `2099-01-05T${utc}:00Z`,
  endsAt: `2099-01-05T${utc}:00Z`,
});

const groups = () =>
  screen.getAllByRole('heading', { level: 4 }).map((heading) => [
    heading.textContent,
    within(heading.parentElement as HTMLElement) // its group's wrapper
      .getAllByRole('button')
      .map((button) => button.textContent),
  ]);

it('groups the times into morning, afternoon and evening', async () => {
  // 11:45 AM, 12:00 PM, 4:45 PM and 5:00 PM.
  open({ slots: [at('06:15'), at('06:30'), at('11:15'), at('11:30')] });

  await loaded();
  expect(groups()).toEqual([
    ['Morning', ['11:45 AM']],
    ['Afternoon', ['12:00 PM', '4:45 PM']],
    ['Evening', ['5:00 PM']],
  ]);
});

it('leaves out a part of the day with no times', async () => {
  open({ slots: [at('11:30')] });

  await loaded();
  expect(groups()).toEqual([['Evening', ['5:00 PM']]]);
});

it('asks for a phone with a reason, and an email only if there is one', async () => {
  fakeTurnstile();
  open();
  await chooseNine();

  const phone = dialog().getByLabelText('Phone number') as HTMLInputElement;
  expect(phone.type).toBe('tel');
  expect(phone.autocomplete).toBe('tel');
  expect(phone.required).toBe(true);
  expect(phone.maxLength).toBe(20);
  expect(
    document.getElementById(phone.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toBe(
    '10-digit mobile number. So Sunrise Physio can reach you about this booking.',
  );
  const email = dialog().getByLabelText('Email (optional)') as HTMLInputElement;
  expect(email.type).toBe('email');
  expect(email.autocomplete).toBe('email');
  expect(email.required).toBe(false);
});

it('leaves an empty email out of an online booking', async () => {
  const check = fakeTurnstile();
  const api = open();
  await chooseNine();
  await userEvent.type(dialog().getByLabelText('Your name'), 'Meera');
  await userEvent.type(dialog().getByLabelText('Phone number'), '98765 43210');
  check.pass('token-1');
  await userEvent.click(dialog().getByRole('button', { name: 'Book' }));

  await screen.findByRole('region', { name: "You're booked" });
  expect(posts(api)[0].body).not.toHaveProperty('customerEmail');
});
