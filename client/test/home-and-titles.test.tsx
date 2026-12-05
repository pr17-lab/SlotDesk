import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Managed, type Org } from './fake-api';

const clinic: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const studio: Org = { id: 'o2', name: 'Harbour Studio', role: 'staff' };

function openAt(path: string) {
  render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

// ---- Page titles ----

it('titles the home page and appears once in the document', async () => {
  fakeApi({ orgs: [clinic, studio] });
  openAt('/');

  await screen.findByRole('heading', { level: 1, name: 'Your businesses' });
  expect(document.title).toBe('Your businesses · SlotDesk');
  expect(document.querySelectorAll('title')).toHaveLength(1);
});

it('titles a business page with the business name', async () => {
  fakeApi({ orgs: [clinic] });
  openAt('/orgs/o1');

  await screen.findByRole('heading', { level: 1, name: 'Northside Clinic' });
  expect(document.title).toBe('Northside Clinic · SlotDesk');
});

it('titles a page that is not found', async () => {
  fakeApi();
  openAt('/nope');

  await screen.findByRole('heading', { level: 1, name: 'Page not found' });
  expect(document.title).toBe('Page not found · SlotDesk');
});

it('titles a failed page', async () => {
  const api = fakeApi();
  api.failNext('GET', '/api/orgs', 500, { error: 'Boom' });
  openAt('/');

  await screen.findByRole('heading', { level: 1, name: "That didn't work" });
  expect(document.title).toBe("That didn't work · SlotDesk");
});

it("titles a customer's booking page with the business, not SlotDesk", async () => {
  fakeApi({
    orgs: [{ ...clinic, bookingSlug: 'northside' }],
    resources: [{ id: 'r1', name: 'Room 1', timeZone: 'Asia/Kolkata' }],
    services: [{ id: 's1', name: 'Consultation', durationMinutes: 30 }],
  });
  openAt('/book/northside');

  await screen.findByRole('heading', { level: 1, name: 'Book a time' });
  expect(document.title).toBe('Book with Northside Clinic');
});

it("titles a customer's cancel link page", async () => {
  const secret = 's'.repeat(43);
  const managed: Managed = {
    token: secret,
    businessName: 'Northside Clinic',
    status: 'confirmed',
    bookingSlug: 'northside',
    started: true,
  };
  fakeApi({ managed: [managed] });
  openAt(`/manage#${secret}`);

  await screen.findByRole('heading', { level: 1, name: 'Your booking' });
  expect(document.title).toBe('Your booking');
});

// ---- Signing in ----

// A signed-out visitor who can sign in; `orgs` is what they belong to.
function signInServer(orgs: Org[]) {
  let signedIn = false;
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status });
    const user = { name: 'Asha', email: 'asha@example.com' };
    if (path === '/api/auth/get-session') {
      return reply(200, signedIn ? { session: {}, user } : null);
    }
    if (path === '/api/auth/sign-in/email' && method === 'POST') {
      signedIn = true;
      return reply(200, { user });
    }
    if (path === '/api/orgs' && method === 'GET') return reply(200, orgs);
    if (/^\/api\/orgs\/[^/]+$/.test(path) && method === 'GET') {
      const org = orgs.find((o) => path.endsWith(`/${o.id}`));
      return org ? reply(200, org) : reply(404, {});
    }
    if (/^\/api\/orgs\/[^/]+\/(resources|services|members)$/.test(path)) {
      return reply(200, []);
    }
    if (path === '/api/invitations/lookup') {
      return reply(200, { orgName: 'Harbour Studio' });
    }
    return reply(200, []);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function signIn() {
  openAt('/sign-in');
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'asha@example.com');
  await user.type(screen.getByLabelText('Password'), 'a long password 123');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

it('takes a person with one business straight to it after signing in', async () => {
  signInServer([clinic]);
  await signIn();

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Northside Clinic' }),
  ).toBeTruthy();
});

it('shows the list after signing in when there are two businesses', async () => {
  signInServer([clinic, studio]);
  await signIn();

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Your businesses' }),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Northside Clinic' })).toBeTruthy();
});

it('shows the home page after signing in when an invitation is waiting', async () => {
  sessionStorage.setItem('slotdesk.invite', 'x'.repeat(43));
  signInServer([clinic]);
  await signIn();

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Your businesses' }),
  ).toBeTruthy();
  expect(screen.getByText('Harbour Studio')).toBeTruthy();
});

it('still shows the list when someone with one business opens the home page', async () => {
  fakeApi({ orgs: [clinic] });
  openAt('/');

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Your businesses' }),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Northside Clinic' })).toBeTruthy();
});

// ---- Words on the home page ----

it('speaks of businesses, never organizations, and does not repeat the email', async () => {
  fakeApi();
  openAt('/');

  await screen.findByRole('heading', {
    level: 2,
    name: 'Create your first business',
  });
  const main = within(screen.getByRole('main'));
  expect(main.getByRole('button', { name: 'Create business' })).toBeTruthy();
  expect(main.getByRole('button', { name: 'Create an example business' }));
  expect(screen.getByRole('main').textContent).not.toMatch(/organi[sz]ation/i);
  expect(screen.queryByText(/Signed in as/)).toBeNull();
  // The header still says who is signed in.
  expect(screen.getByText('asha@example.com')).toBeTruthy();
});

it('hides the form behind a "New business" button once there is a business', async () => {
  fakeApi({ orgs: [clinic] });
  openAt('/');

  await screen.findByRole('link', { name: 'Northside Clinic' });
  const main = within(screen.getByRole('main'));
  expect(main.getByRole('button', { name: 'New business' })).toBeTruthy();
  expect(main.queryByRole('heading', { name: 'New business' })).toBeNull();
  expect(main.queryByLabelText('Name')).toBeNull();
  expect(main.queryByRole('button', { name: 'Create business' })).toBeNull();
  expect(
    main.queryByRole('button', { name: 'Create an example business' }),
  ).toBeNull();
  expect(screen.getByRole('main').textContent).not.toMatch(/organi[sz]ation/i);
});

it('opens the form from "New business", focused, and creates the business', async () => {
  const api = fakeApi({ orgs: [clinic] });
  openAt('/');

  await userEvent.click(
    await screen.findByRole('button', { name: 'New business' }),
  );
  const name = screen.getByLabelText('Name');
  expect(document.activeElement).toBe(name);
  await userEvent.type(name, 'Dental Care');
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

it('closes the "New business" form again with Cancel', async () => {
  fakeApi({ orgs: [clinic] });
  openAt('/');

  await userEvent.click(
    await screen.findByRole('button', { name: 'New business' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByLabelText('Name')).toBeNull();
  expect(screen.getByRole('button', { name: 'New business' })).toBeTruthy();
});

// ---- Error and not-found pages ----

it('answers an unknown address with one sentence and a way home, no card', async () => {
  fakeApi();
  openAt('/nope');

  await screen.findByRole('heading', { level: 1, name: 'Page not found' });
  expect(screen.queryByRole('region')).toBeNull();
  // The title is not repeated in the body.
  expect(screen.getAllByText(/Page not found/)).toHaveLength(1);
  const main = within(screen.getByRole('main'));
  expect(main.getByText("There's nothing at this address.")).toBeTruthy();
  expect(
    main
      .getByRole('link', { name: 'Go to the home page' })
      .getAttribute('href'),
  ).toBe('/');
});

it('shows a failed page with the cause and the next action, no card', async () => {
  const api = fakeApi();
  api.failNext('GET', '/api/orgs', 500, { error: 'Boom' });
  openAt('/');

  await screen.findByRole('heading', { level: 1, name: "That didn't work" });
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.getAllByText("That didn't work")).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});
