import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../src/routes';
import { fakeApi, type Org } from './fake-api';

const owner: Org = { id: 'o1', name: 'Northside Clinic', role: 'owner' };
const staff: Org = { ...owner, role: 'staff' };
const members = [
  { userId: 'u1', name: 'Asha', email: 'asha@example.com', role: 'owner' },
  { userId: 'u2', name: 'Bob', email: 'bob@example.com', role: 'staff' },
] as const;
const TOKEN = 'k'.repeat(43);
const KEY = 'slotdesk.invite';

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2099-01-01T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---- The owner's Team list ----

function pending(id: string, label: string) {
  return {
    id,
    orgId: 'o1',
    label,
    createdAt: '2099-01-01T00:00:00.000Z',
    expiresAt: '2099-01-02T00:00:00.000Z',
    token: `${id}`.padEnd(43, 'k'),
  };
}

it('lists members and waiting invites in one Team list', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(pending('i9', 'Front desk'));
  open('/orgs/o1');

  const team = within(await screen.findByRole('region', { name: 'Team' }));
  expect(team.getAllByRole('listitem')).toHaveLength(3);
  expect(team.getByText('Bob')).toBeTruthy();
  expect(team.getByText('bob@example.com')).toBeTruthy();
  expect(team.getByRole('button', { name: 'Remove Bob' })).toBeTruthy();
  expect(team.queryByRole('button', { name: 'Remove Asha' })).toBeNull();
  // Now is 12:00 noon on 1 January 2099; the invite ends at midnight.
  expect(team.getByText('Front desk')).toBeTruthy();
  expect(
    team.getByText('Invite not accepted yet · expires in 12 hours'),
  ).toBeTruthy();
});

it('shows staff no Team list and never asks for the invitations', async () => {
  const api = fakeApi({ orgs: [staff], members: [...members] });
  open('/orgs/o1');

  expect(
    await screen.findByText(
      'No rooms or staff members yet. Ask the owner to add one.',
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Team' })).toBeNull();
  expect(api.callsTo('GET', '/api/orgs/o1/invitations')).toEqual([]);
});

it('opens an invite row on demand, shows the link once with the secret after #, and lists it', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  const user = userEvent.setup();
  open('/orgs/o1');

  const team = within(await screen.findByRole('region', { name: 'Team' }));
  expect(team.queryByLabelText('Who is it for?')).toBeNull();
  await user.click(team.getByRole('button', { name: 'Invite someone' }));
  await user.type(team.getByLabelText('Who is it for?'), 'Priya, front desk');
  await user.click(team.getByRole('button', { name: 'Create invite link' }));

  const field = await team.findByLabelText('Invite link');
  const link = (field as HTMLInputElement).value;
  expect(link).toBe(
    `${window.location.origin}/invite#${api.data.invitations[0]!.token}`,
  );
  expect((field as HTMLInputElement).readOnly).toBe(true);
  expect(
    team.getByText(
      "Send this link to them yourself. It works once, for 7 days. You won't see it again.",
    ),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/orgs/o1/invitations')[0]!.body).toEqual({
    label: 'Priya, front desk',
  });
  expect(
    await team.findByRole('button', {
      name: 'Cancel invite for Priya, front desk',
    }),
  ).toBeTruthy();

  await user.click(team.getByRole('button', { name: 'Copy link' }));
  expect(await navigator.clipboard.readText()).toBe(link);
  expect(await team.findByText('Copied')).toBeTruthy();
});

it('says what to do when 20 invites are pending', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.failNext('POST', '/api/orgs/o1/invitations', 409, {
    error: 'Too many pending invitations',
  });
  const user = userEvent.setup();
  open('/orgs/o1');

  const team = within(await screen.findByRole('region', { name: 'Team' }));
  await user.click(team.getByRole('button', { name: 'Invite someone' }));
  await user.type(team.getByLabelText('Who is it for?'), 'Priya');
  await user.click(team.getByRole('button', { name: 'Create invite link' }));

  expect((await team.findByRole('alert')).textContent).toBe(
    'You have 20 invites waiting. Cancel one to make another.',
  );
  expect(team.queryByLabelText('Invite link')).toBeNull();
});

it('cancels a pending invite with a button that says so', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(pending('i9', 'Old link'));
  const user = userEvent.setup();
  open('/orgs/o1');

  const button = await screen.findByRole('button', {
    name: 'Cancel invite for Old link',
  });
  expect(button.textContent).toBe('Cancel invite');
  await user.click(button);

  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Cancel invite for Old link' }),
    ).toBeNull(),
  );
  expect(api.callsTo('DELETE', '/api/orgs/o1/invitations/i9')).toHaveLength(1);
});

it('lists two waiting invites with the same label and cancels the right one', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(
    pending('i1', 'Front desk'),
    pending('i2', 'Front desk'),
  );
  const user = userEvent.setup();
  open('/orgs/o1');

  const buttons = await screen.findAllByRole('button', {
    name: 'Cancel invite for Front desk',
  });
  expect(buttons).toHaveLength(2);
  // Newest first, like the server: the first row is i2.
  await user.click(buttons[0]!);

  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'Cancel invite for Front desk' }),
    ).toHaveLength(1),
  );
  expect(api.callsTo('DELETE', '/api/orgs/o1/invitations/i2')).toHaveLength(1);
  expect(api.callsTo('DELETE', '/api/orgs/o1/invitations/i1')).toEqual([]);
});

it('makes a new link with the same label, shows it, then cancels the old one', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(pending('i9', 'Old link'));
  const user = userEvent.setup();
  open('/orgs/o1');

  await user.click(
    await screen.findByRole('button', { name: 'New link for Old link' }),
  );

  const team = within(screen.getByRole('region', { name: 'Team' }));
  const field = await team.findByLabelText('Invite link');
  const fresh = api.data.invitations.find((i) => i.id !== 'i9')!;
  expect((field as HTMLInputElement).value).toBe(
    `${window.location.origin}/invite#${fresh.token}`,
  );
  // Created first, cancelled second, so there is never a gap.
  const methods = api.calls
    .filter(
      (call) =>
        call.path === '/api/orgs/o1/invitations' || call.path.endsWith('/i9'),
    )
    .filter((call) => call.method !== 'GET')
    .map((call) => `${call.method} ${call.path}`);
  expect(methods).toEqual([
    'POST /api/orgs/o1/invitations',
    'DELETE /api/orgs/o1/invitations/i9',
  ]);
  expect(api.callsTo('POST', '/api/orgs/o1/invitations')[0]!.body).toEqual({
    label: 'Old link',
  });
  // One waiting invite is left, under the same label.
  await waitFor(() =>
    expect(
      team.getAllByRole('button', { name: 'Cancel invite for Old link' }),
    ).toHaveLength(1),
  );
  expect(api.data.invitations.map((i) => i.id)).toEqual([fresh.id]);
});

it('says so when the old link could not be cancelled, and keeps the new link', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(pending('i9', 'Old link'));
  api.failNext('DELETE', '/api/orgs/o1/invitations/i9', 500, {});
  const user = userEvent.setup();
  open('/orgs/o1');

  await user.click(
    await screen.findByRole('button', { name: 'New link for Old link' }),
  );

  const team = within(screen.getByRole('region', { name: 'Team' }));
  expect(await team.findByLabelText('Invite link')).toBeTruthy();
  expect(
    team.getByText(
      "The new link works, but the old one couldn't be cancelled. Cancel it from the list.",
    ),
  ).toBeTruthy();
  // Both are waiting, and the old one can still be cancelled by hand.
  await waitFor(() =>
    expect(
      team.getAllByRole('button', { name: 'Cancel invite for Old link' }),
    ).toHaveLength(2),
  );
});

it('cancels nothing when a new link cannot be made', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  api.data.invitations.push(pending('i9', 'Old link'));
  api.failNext('POST', '/api/orgs/o1/invitations', 409, {
    error: 'Too many pending invitations',
  });
  const user = userEvent.setup();
  open('/orgs/o1');

  await user.click(
    await screen.findByRole('button', { name: 'New link for Old link' }),
  );

  expect((await screen.findByRole('alert')).textContent).toBe(
    'You have 20 invites waiting. Cancel one to make another.',
  );
  expect(api.callsTo('DELETE', '/api/orgs/o1/invitations/i9')).toEqual([]);
  expect(
    screen.getByRole('button', { name: 'Cancel invite for Old link' }),
  ).toBeTruthy();
});

it('asks before removing a staff member', async () => {
  const api = fakeApi({ orgs: [owner], members: [...members] });
  const user = userEvent.setup();
  open('/orgs/o1');

  await user.click(await screen.findByRole('button', { name: 'Remove Bob' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('Remove Bob?')).toBeTruthy();
  expect(
    dialog.getByText(
      'bob@example.com loses access to this business at once. You can invite them again later.',
    ),
  ).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Keep' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.callsTo('DELETE', '/api/orgs/o1/members/u2')).toEqual([]);

  await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Remove',
    }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.callsTo('DELETE', '/api/orgs/o1/members/u2')).toHaveLength(1);
  expect(
    within(screen.getByRole('region', { name: 'Team' })).queryByText('Bob'),
  ).toBeNull();
});

it('says who was removed, in a note that can take focus', async () => {
  fakeApi({ orgs: [owner], members: [...members] });
  const user = userEvent.setup();
  open('/orgs/o1');

  await user.click(await screen.findByRole('button', { name: 'Remove Bob' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Remove',
    }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const team = within(screen.getByRole('region', { name: 'Team' }));
  const note = await team.findByRole('status');
  expect(note.textContent).toBe('Bob was removed');
  expect(note.getAttribute('tabindex')).toBe('-1');
});

// ---- The invited person ----

function inviteFrom(org: { id: string; name: string }) {
  const api = fakeApi({ orgs: [] });
  api.data.invitations.push({
    id: 'i1',
    orgId: org.id,
    orgName: org.name,
    label: 'For Asha',
    createdAt: '2099-01-01T00:00:00.000Z',
    expiresAt: '2099-01-02T00:00:00.000Z',
    token: TOKEN,
  });
  return api;
}

it('keeps the secret from /invite#… and moves to / with no # left', async () => {
  inviteFrom(owner);
  const router = open(`/invite#${TOKEN}`);

  await screen.findByRole('heading', { level: 1, name: 'Your businesses' });
  expect(sessionStorage.getItem(KEY)).toBe(TOKEN);
  expect(router.state.location.pathname).toBe('/');
  expect(router.state.location.hash).toBe('');
  expect(router.state.historyAction).toBe('REPLACE');
});

it('shows who invited you and who you are, and Accept opens the organization', async () => {
  const api = inviteFrom(owner);
  const user = userEvent.setup();
  open(`/invite#${TOKEN}`);

  const invite = within(
    await screen.findByRole('region', { name: 'Invitation' }),
  );
  expect(invite.getByText('Northside Clinic')).toBeTruthy();
  expect(invite.getByText(/invited you to join as staff/)).toBeTruthy();
  expect(
    invite.getByText("You're signed in as asha@example.com."),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/invitations/lookup')[0]!.body).toEqual({
    token: TOKEN,
  });

  await user.click(invite.getByRole('button', { name: 'Accept' }));

  expect(
    await screen.findByRole('heading', { name: 'Northside Clinic' }),
  ).toBeTruthy();
  expect(api.callsTo('POST', '/api/invitations/accept')[0]!.body).toEqual({
    token: TOKEN,
  });
  expect(sessionStorage.getItem(KEY)).toBeNull();
});

it('Decline clears the card and the kept secret', async () => {
  const api = inviteFrom(owner);
  const user = userEvent.setup();
  open(`/invite#${TOKEN}`);

  await user.click(
    within(await screen.findByRole('region', { name: 'Invitation' })).getByRole(
      'button',
      { name: 'Decline' },
    ),
  );

  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Invitation' })).toBeNull(),
  );
  expect(api.callsTo('POST', '/api/invitations/decline')).toHaveLength(1);
  expect(sessionStorage.getItem(KEY)).toBeNull();
});

const GONE =
  'This invite link has expired, was cancelled or was already used. Ask the owner for a new one.';

it('says a dead link is dead and forgets it', async () => {
  fakeApi({ orgs: [] });
  open(`/invite#${TOKEN}`);

  expect(await screen.findByText(GONE)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  expect(sessionStorage.getItem(KEY)).toBeNull();
});

it('says the same when the link is used up before Accept', async () => {
  const api = inviteFrom(owner);
  const user = userEvent.setup();
  open(`/invite#${TOKEN}`);

  const region = await screen.findByRole('region', { name: 'Invitation' });
  api.data.invitations.length = 0;
  await user.click(within(region).getByRole('button', { name: 'Accept' }));

  expect(await screen.findByText(GONE)).toBeTruthy();
  expect(sessionStorage.getItem(KEY)).toBeNull();
});

it('looks nothing up when no link was opened', async () => {
  const api = fakeApi({ orgs: [] });
  open('/');

  await screen.findByRole('heading', { level: 1, name: 'Your businesses' });
  expect(api.callsTo('POST', '/api/invitations/lookup')).toEqual([]);
  expect(screen.queryByRole('region', { name: 'Invitation' })).toBeNull();
});

it('asks to open the link again when the browser refuses to keep it', async () => {
  fakeApi({ orgs: [] });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  open(`/invite#${TOKEN}`);

  expect(
    await screen.findByText(
      "This browser didn't let us keep the invite. Sign in first, then open the link again.",
    ),
  ).toBeTruthy();
});

// The invitee has no account yet. The secret waits in sessionStorage, in the
// same tab, through sign-in and sign-up (a new tab would lose it).
it('keeps the invite through sign-up in the same tab and shows it afterwards', async () => {
  let signedUp = false;
  const asha = { name: 'Asha', email: 'asha@example.com' };
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (path === '/api/auth/get-session') {
        return reply(200, signedUp ? { session: {}, user: asha } : null);
      }
      if (path === '/api/auth/sign-up/email') {
        signedUp = true;
        return reply(200, { user: asha });
      }
      if (path === '/api/orgs' && method === 'GET') return reply(200, []);
      if (path === '/api/invitations/lookup') {
        const { token } = JSON.parse(String(init?.body));
        return token === TOKEN
          ? reply(200, {
              orgName: 'Northside Clinic',
              expiresAt: '2099-01-02T00:00:00.000Z',
            })
          : reply(404, {});
      }
      return reply(404, {});
    }),
  );
  const user = userEvent.setup();
  open(`/invite#${TOKEN}`);

  // Signed out, so the home page sends them to sign in; the secret stays.
  await user.click(
    await screen.findByRole('link', { name: 'Create an account' }),
  );
  await user.type(await screen.findByLabelText('Name'), 'Asha');
  await user.type(screen.getByLabelText('Email'), 'asha@example.com');
  await user.type(screen.getByLabelText(/^Password/), 'a long password 123');
  await user.click(screen.getByRole('button', { name: 'Create account' }));

  const invite = within(
    await screen.findByRole('region', { name: 'Invitation' }),
  );
  expect(invite.getByText('Northside Clinic')).toBeTruthy();
  expect(sessionStorage.getItem(KEY)).toBe(TOKEN);
});

// ---- Sign-in and sign-up pages when an invite is waiting ----

const INVITE_LINE =
  "You've been invited to join a business on SlotDesk. Create an account to accept. Already have one? Sign in below.";

// Nobody is signed in until a sign-in goes through.
function signedOutServer() {
  let signedIn = false;
  const asha = { name: 'Asha', email: 'asha@example.com' };
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === '/api/auth/get-session') {
      return reply(200, signedIn ? { session: {}, user: asha } : null);
    }
    if (path === '/api/auth/sign-in/email' && method === 'POST') {
      signedIn = true;
      return reply(200, { user: asha });
    }
    if (path === '/api/orgs' && method === 'GET') return reply(200, []);
    return reply(404, {});
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('tells a signed-out invitee to create an account, with that as the main button', async () => {
  signedOutServer();
  open(`/invite#${TOKEN}`);

  expect(await screen.findByText(INVITE_LINE)).toBeTruthy();
  const create = screen.getAllByRole('link', { name: 'Create an account' });
  expect(create).toHaveLength(1);
  expect(create[0]!.getAttribute('href')).toBe('/sign-up');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  // Only a yes or no is used; the secret is never on the page.
  expect(document.body.textContent).not.toContain(TOKEN);
});

it('still signs in from that page', async () => {
  const fetch = signedOutServer();
  const user = userEvent.setup();
  open(`/invite#${TOKEN}`);

  await user.type(await screen.findByLabelText('Email'), 'asha@example.com');
  await user.type(screen.getByLabelText('Password'), 'a long password 123');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));

  await screen.findByRole('heading', { level: 1, name: 'Your businesses' });
  expect(
    fetch.mock.calls.filter(([path]) => path === '/api/auth/sign-in/email'),
  ).toHaveLength(1);
});

it('shows the plain sign-in page when no invite is waiting', async () => {
  signedOutServer();
  open('/sign-in');

  await screen.findByRole('heading', { level: 1, name: 'Sign in' });
  expect(screen.queryByText(/invited/)).toBeNull();
  expect(
    screen.getAllByRole('link', { name: 'Create an account' }),
  ).toHaveLength(1);
});

it('says what happens next on the sign-up page when an invite is waiting', async () => {
  signedOutServer();
  sessionStorage.setItem(KEY, TOKEN);
  open('/sign-up');

  expect(
    await screen.findByText(
      'Create your account, then accept the invite on the next page.',
    ),
  ).toBeTruthy();
  expect(document.body.textContent).not.toContain(TOKEN);
});

it('keeps the sign-up page as before when no invite is waiting', async () => {
  signedOutServer();
  open('/sign-up');

  await screen.findByRole('heading', { level: 1, name: 'Create an account' });
  expect(screen.queryByText(/accept the invite/)).toBeNull();
});
