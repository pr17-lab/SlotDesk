import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi } from './fake-api';

function serve(status: number, body: unknown) {
  const fetch = vi
    .fn()
    // A new Response each call: the root and page loaders both read one.
    .mockImplementation(async (path: string) =>
      path === '/api/orgs'
        ? new Response('[]', { status: 200 })
        : new Response(JSON.stringify(body), { status }),
    );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('sends a signed-out visitor to the sign-in page', async () => {
  const fetch = serve(200, null);
  render(<RouterProvider router={createMemoryRouter(routes)} />);

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith(
    '/api/auth/get-session',
    expect.anything(),
  );
});

it('shows who is signed in, in the header', async () => {
  serve(200, { user: { email: 'asha@example.com' }, session: {} });
  render(<RouterProvider router={createMemoryRouter(routes)} />);

  expect(await screen.findByText('asha@example.com')).toBeTruthy();
});

it('shows a clear message when the session check fails', async () => {
  serve(503, { error: 'Service Unavailable' });
  render(<RouterProvider router={createMemoryRouter(routes)} />);

  expect(await screen.findByText('Busy, try again')).toBeTruthy();
});

it('answers an unknown page with page not found', async () => {
  serve(200, null);
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: ['/nope'] })}
    />,
  );

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeTruthy();
});

function openHome() {
  render(<RouterProvider router={createMemoryRouter(routes)} />);
}

it('lists organizations as links with role badges', async () => {
  fakeApi({
    orgs: [
      { id: 'o1', name: 'Northside Clinic', role: 'owner' },
      { id: 'o2', name: 'Harbour Studio', role: 'staff' },
    ],
  });
  openHome();

  const clinic = await screen.findByRole('link', { name: 'Northside Clinic' });
  expect(clinic.getAttribute('href')).toBe('/orgs/o1');
  const studio = screen.getByRole('link', { name: 'Harbour Studio' });
  expect(studio.getAttribute('href')).toBe('/orgs/o2');
  expect(screen.getByText('Owner')).toBeTruthy();
  expect(screen.getByText('Staff')).toBeTruthy();
});

it('welcomes a user with no businesses and shows the form', async () => {
  fakeApi();
  openHome();

  expect(
    await screen.findByRole('heading', {
      level: 2,
      name: 'Create your first business',
    }),
  ).toBeTruthy();
  expect(screen.getByLabelText('Name')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Create business' })).toBeTruthy();
});

it('creates a business and opens its page', async () => {
  const api = fakeApi();
  openHome();

  await userEvent.type(await screen.findByLabelText('Name'), 'Dental Care');
  await userEvent.click(
    screen.getByRole('button', { name: 'Create business' }),
  );

  expect(
    await screen.findByRole('heading', { name: 'Dental Care' }),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs')[0].body).toEqual({
    name: 'Dental Care',
  });
});

function openAt(path: string) {
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
}

it('shows a loading bar while the next page loads, and only then', async () => {
  const api = fakeApi({
    orgs: [{ id: 'o1', name: 'Northside Clinic', role: 'owner' }],
  });
  const release = api.hold('GET', '/api/orgs/o1');
  openHome();

  await userEvent.click(
    await screen.findByRole('link', { name: 'Northside Clinic' }),
  );

  expect(
    await screen.findByRole('progressbar', { name: 'Loading page' }),
  ).toBeTruthy();
  release();
  expect(
    await screen.findByRole('heading', { name: 'Northside Clinic' }),
  ).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('shows no loading bar on a page that is idle', async () => {
  fakeApi();
  openHome();

  await screen.findByRole('heading', { name: 'Create your first business' });
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('explains the slow first load while the session is checked', async () => {
  const api = fakeApi();
  const release = api.hold('GET', '/api/auth/get-session');
  openHome();

  expect(await screen.findByText('Starting SlotDesk')).toBeTruthy();
  expect(
    screen.getByText(
      'The server may take up to 30 seconds to wake up on the first visit.',
    ),
  ).toBeTruthy();
  expect(screen.getByRole('status')).toBeTruthy();
  release();
  expect(
    await screen.findByRole('heading', { name: 'Create your first business' }),
  ).toBeTruthy();
  expect(screen.queryByText('Starting SlotDesk')).toBeNull();
});

it('shows a failed page with a way out, and reloads on request', async () => {
  const api = fakeApi();
  api.failNext('GET', '/api/orgs', 500, { error: 'Boom' });
  const reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  openHome();

  await screen.findByRole('heading', { level: 1, name: "That didn't work" });
  expect(screen.getByRole('main').textContent).toContain(
    'Something went wrong',
  );
  expect(
    screen
      .getByRole('link', { name: 'Go to the home page' })
      .getAttribute('href'),
  ).toBe('/');
  expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
});

it('still offers sign in when the failure is a 401', async () => {
  const api = fakeApi();
  api.failNext('GET', '/api/orgs', 401, { error: 'Unauthorized' });
  openHome();

  const link = await screen.findByRole('link', { name: 'Sign in' });
  expect(link.getAttribute('href')).toBe('/sign-in');
  expect(
    screen.getByRole('heading', { level: 1, name: "That didn't work" }),
  ).toBeTruthy();
});

it('shows page not found with the home link', async () => {
  fakeApi();
  openAt('/nope');

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeTruthy();
  expect(screen.getByText("There's nothing at this address.")).toBeTruthy();
  expect(
    screen
      .getByRole('link', { name: 'Go to the home page' })
      .getAttribute('href'),
  ).toBe('/');
});

it('makes Sign out a text control, not a solid button', async () => {
  fakeApi();
  openHome();

  const button = await screen.findByRole('button', { name: 'Sign out' });
  expect(button.className).not.toContain('bg-primary');
});

// ---- The example business (was "Create sample data" on the business page) ----

const realResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

function browserZoneIs(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    function (this: Intl.DateTimeFormat) {
      return { ...realResolvedOptions.call(this), timeZone };
    },
  );
}

it('creates an example business with sample data and opens its room', async () => {
  browserZoneIs('Asia/Calcutta');
  const api = fakeApi();
  openHome();

  await userEvent.click(
    await screen.findByRole('button', { name: 'Create an example business' }),
  );

  expect(
    await screen.findByRole('heading', { name: 'Sample room' }),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs')[0]!.body).toEqual({
    name: 'Example Clinic',
  });
  const samples = api.callsTo('POST', '/api/orgs/new1/sample-data');
  expect(samples).toHaveLength(1);
  expect(samples[0]!.body).toEqual({ timeZone: 'Asia/Kolkata' });
});

it('offers the example business only while there are no businesses', async () => {
  fakeApi({ orgs: [{ id: 'o1', name: 'Northside Clinic', role: 'owner' }] });
  openHome();

  await screen.findByRole('link', { name: 'Northside Clinic' });
  expect(
    screen.queryByRole('button', { name: 'Create an example business' }),
  ).toBeNull();
});

it('keeps the empty example business and says so when its sample data fails', async () => {
  browserZoneIs('Asia/Calcutta');
  const api = fakeApi();
  api.failNext('POST', '/api/orgs/new1/sample-data', 500, {});
  openHome();

  await userEvent.click(
    await screen.findByRole('button', { name: 'Create an example business' }),
  );

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Example Clinic was created, but adding its sample room and service failed. Open it from the list and add them yourself.',
  );
  expect(
    await screen.findByRole('link', { name: 'Example Clinic' }),
  ).toBeTruthy();
  // Nothing is retried on its own.
  expect(api.callsTo('POST', '/api/orgs/new1/sample-data')).toHaveLength(1);
});
