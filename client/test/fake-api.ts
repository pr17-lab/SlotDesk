import { vi } from 'vitest';

export type Org = {
  id: string;
  name: string;
  role: 'owner' | 'staff';
  bookingSlug?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
};
export type Resource = { id: string; name: string; timeZone: string };
export type Service = { id: string; name: string; durationMinutes: number };
export type Window = {
  weekday: number;
  startMinute: number;
  endMinute: number;
};

export type Slot = { startsAt: string; endsAt: string };
export type Booking = {
  id: string;
  resourceId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  status: 'confirmed' | 'cancelled';
  // Left out means 'expected', like a booking made before visits existed.
  visit?: 'expected' | 'arrived' | 'done' | 'no_show';
  customerName: string;
  // Null on a booking made before phones were asked for.
  customerPhone: string | null;
  customerEmail: string | null;
  source?: 'staff' | 'public';
  createdAt: string;
};

export type Member = {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'staff';
};
// The secret is kept here so a test can open the link the owner got.
export type Invitation = {
  id: string;
  orgId: string;
  // For a link to an organization the signed-in user isn't in yet.
  orgName?: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  token: string;
};

// An online booking as the cancel link shows it, with the link's secret.
// Once it has started the server sends nothing about the visit.
export type Managed = {
  token: string;
  businessName: string;
  status: 'confirmed' | 'cancelled';
  bookingSlug: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
} & (
  | {
      started: false;
      serviceName: string;
      resourceName: string;
      startsAt: string;
      endsAt: string;
      timeZone: string;
      cancelBefore: string;
    }
  | { started: true }
);

type Data = {
  orgs: Org[];
  resources: Resource[];
  services: Service[];
  windows: Window[];
  // Hours for one room; a room not listed here gets `windows`.
  windowsByResource: Record<string, Window[]>;
  bookings: Booking[];
  slots: Slot[];
  // The weekdays availability says are open: 1 is Monday.
  openWeekdays: number[];
  // The start a walk-in gets; left out, the fake has no free time for one.
  walkInStart?: string;
  // Closed dates ("2099-01-05"), shared by every room in the fake.
  closedDays: string[];
  members: Member[];
  invitations: Invitation[];
  managed: Managed[];
  // What the public page gets for the bot check; null means it is off.
  turnstileSiteKey: string | null;
};

const asha = { name: 'Asha', email: 'asha@example.com' };

// Answers by method and path, like the real server, for one organization's
// data. Pass arrays in and change them later to play "someone else added it".
export function fakeApi(given: Partial<Data> = {}) {
  const data: Data = {
    // Copies, so a test that edits an org or service in the fake does not
    // change the shared constants the next test starts from.
    orgs: (given.orgs ?? []).map((org) => ({ ...org })),
    resources: (given.resources ?? []).map((resource) => ({ ...resource })),
    services: (given.services ?? []).map((service) => ({ ...service })),
    windows: given.windows ?? [],
    windowsByResource: given.windowsByResource ?? {},
    bookings: given.bookings ?? [],
    slots: given.slots ?? [],
    openWeekdays: given.openWeekdays ?? [1, 2, 3, 4, 5],
    walkInStart: given.walkInStart,
    closedDays: given.closedDays ?? [],
    members: given.members ?? [],
    invitations: given.invitations ?? [],
    managed: given.managed ?? [],
    turnstileSiteKey:
      given.turnstileSiteKey === undefined
        ? 'test-site-key'
        : given.turnstileSiteKey,
  };
  const calls: {
    method: string;
    path: string;
    body: unknown;
    headers?: Record<string, string>;
  }[] = [];
  const holds = new Map<string, Promise<void>>();
  const failures = new Map<string, { status: number; body: unknown }>();
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });
  const noContent = () => new Response(null, { status: 204 });
  const listed = ({ id, label, createdAt, expiresAt }: Invitation) => ({
    id,
    label,
    createdAt,
    expiresAt,
  });

  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body =
      typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const headers = init?.headers as Record<string, string> | undefined;
    calls.push({ method, path, body, headers });
    // Routes and holds ignore the query string; `calls` keeps it.
    const route = path.split('?')[0];
    await holds.get(`${method} ${route}`);

    const failure = failures.get(`${method} ${route}`);
    if (failure) {
      failures.delete(`${method} ${route}`);
      return reply(failure.status, failure.body);
    }

    if (path === '/api/auth/get-session') {
      return reply(200, { session: {}, user: asha });
    }
    const publicMatch =
      /^\/api\/public\/([^/]+)(\/resources\/([^/]+)\/availability|\/bookings)?$/.exec(
        route,
      );
    if (publicMatch) {
      const org = data.orgs.find(
        (o) => o.bookingSlug && o.bookingSlug === publicMatch[1].toLowerCase(),
      );
      if (!org) return reply(404, { error: 'Not found' });
      if (!publicMatch[2]) {
        return reply(200, {
          name: org.name,
          resources: data.resources,
          services: data.services,
          turnstileSiteKey: data.turnstileSiteKey,
          contactPhone: org.contactPhone ?? null,
          contactEmail: org.contactEmail ?? null,
        });
      }
      if (publicMatch[3]) {
        const resource = data.resources.find((r) => r.id === publicMatch[3]);
        if (!resource) return reply(404, { error: 'Not found' });
        const { slots, openWeekdays, closedDays } = data;
        return reply(200, {
          timeZone: resource.timeZone,
          slots,
          openWeekdays,
          closedDays,
        });
      }
      const service = data.services.find((s) => s.id === body.serviceId);
      const resource = data.resources.find((r) => r.id === body.resourceId);
      if (!service || !resource) return reply(404, { error: 'Not found' });
      const slot = data.slots.find((s) => s.startsAt === body.startsAt);
      const endsAt =
        slot?.endsAt ??
        new Date(
          Date.parse(body.startsAt) + service.durationMinutes * 60000,
        ).toISOString();
      data.bookings.push({
        id: `b${data.bookings.length + 1}`,
        resourceId: resource.id,
        serviceId: service.id,
        startsAt: body.startsAt,
        endsAt,
        status: 'confirmed',
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerEmail: body.customerEmail ?? null,
        source: 'public',
        createdAt: '2099-01-01T00:00:00.000Z',
      });
      data.slots = data.slots.filter((s) => s.startsAt !== body.startsAt);
      return reply(201, {
        startsAt: body.startsAt,
        endsAt,
        serviceName: service.name,
        resourceName: resource.name,
        timeZone: resource.timeZone,
        contactPhone: org.contactPhone ?? null,
        contactEmail: org.contactEmail ?? null,
      });
    }

    // Like the server: the 409 for a confirmed booking that has started or
    // is inside the last 24 hours.
    const manageMatch = /^\/api\/manage\/(lookup|cancel)$/.exec(route);
    if (manageMatch) {
      const found = data.managed.find((m) => m.token === body?.token);
      if (!found) {
        return reply(404, { error: 'Not found' });
      }
      if (manageMatch[1] === 'cancel' && found.status === 'confirmed') {
        if (found.started || Date.now() >= Date.parse(found.cancelBefore)) {
          return reply(409, { error: 'Too late to cancel online' });
        }
        found.status = 'cancelled';
      }
      // The secret never comes back; JSON leaves out undefined.
      return reply(200, {
        ...found,
        token: undefined,
        contactPhone: found.contactPhone ?? null,
        contactEmail: found.contactEmail ?? null,
      });
    }

    const inviteMatch = /^\/api\/invitations\/(lookup|accept|decline)$/.exec(
      route,
    );
    if (inviteMatch) {
      const invitation = data.invitations.find((i) => i.token === body?.token);
      if (!invitation) return reply(404, { error: 'Not found' });
      const orgName =
        invitation.orgName ??
        data.orgs.find((o) => o.id === invitation.orgId)?.name ??
        '';
      if (inviteMatch[1] === 'lookup') {
        return reply(200, { orgName, expiresAt: invitation.expiresAt });
      }
      data.invitations.splice(data.invitations.indexOf(invitation), 1);
      if (inviteMatch[1] === 'decline') return noContent();
      data.orgs.push({ id: invitation.orgId, name: orgName, role: 'staff' });
      return reply(200, { orgId: invitation.orgId, orgName, role: 'staff' });
    }

    if (route === '/api/orgs') {
      if (method === 'GET') return reply(200, data.orgs);
      const org: Org = { id: 'new1', name: body.name, role: 'owner' };
      data.orgs.push(org);
      return reply(201, org);
    }

    const match = /^\/api\/orgs\/([^/]+)(\/.*)?$/.exec(route);
    const org = data.orgs.find((o) => o.id === match?.[1]);
    if (!match || !org) return reply(404, { error: 'Not found' });
    const rest = match[2] ?? '';

    if (rest === '') {
      if (method === 'PATCH') {
        // Like the server: a key left out stays as it is. The address is
        // trimmed and lowercased.
        if ('bookingSlug' in body) {
          org.bookingSlug =
            body.bookingSlug === null
              ? null
              : body.bookingSlug.trim().toLowerCase();
        }
        if ('contactPhone' in body) org.contactPhone = body.contactPhone;
        if ('contactEmail' in body) org.contactEmail = body.contactEmail;
      }
      return reply(200, {
        bookingSlug: null,
        contactPhone: null,
        contactEmail: null,
        ...org,
      });
    }
    if (rest === '/members') return reply(200, data.members);
    const memberMatch = /^\/members\/([^/]+)$/.exec(rest);
    if (memberMatch) {
      const index = data.members.findIndex((m) => m.userId === memberMatch[1]);
      if (index === -1) return reply(404, { error: 'Not found' });
      data.members.splice(index, 1);
      return noContent();
    }
    if (rest === '/invitations') {
      const mine = data.invitations.filter((i) => i.orgId === org.id);
      // Newest first, like the server.
      if (method === 'GET') return reply(200, mine.map(listed).reverse());
      const n = data.invitations.length + 1;
      const invitation: Invitation = {
        id: `i${n}`,
        orgId: org.id,
        label: body.label,
        createdAt: '2099-01-01T00:00:00.000Z',
        expiresAt: '2099-01-02T00:00:00.000Z',
        token: `secret${n}`.padEnd(43, 'x'),
      };
      data.invitations.push(invitation);
      return reply(201, { ...listed(invitation), token: invitation.token });
    }
    const invitationMatch = /^\/invitations\/([^/]+)$/.exec(rest);
    if (invitationMatch) {
      const index = data.invitations.findIndex(
        (i) => i.orgId === org.id && i.id === invitationMatch[1],
      );
      if (index === -1) return reply(404, { error: 'Not found' });
      data.invitations.splice(index, 1);
      return noContent();
    }
    if (rest === '/resources') {
      if (method === 'GET') return reply(200, data.resources);
      const resource = { id: `r${data.resources.length + 1}`, ...body };
      data.resources.push(resource);
      return reply(201, resource);
    }
    const serviceMatch = /^\/services\/([^/]+)$/.exec(rest);
    if (serviceMatch) {
      const service = data.services.find((s) => s.id === serviceMatch[1]);
      if (!service) return reply(404, { error: 'Not found' });
      Object.assign(service, body);
      return reply(200, service);
    }
    if (rest === '/services') {
      if (method === 'GET') return reply(200, data.services);
      const service = { id: `s${data.services.length + 1}`, ...body };
      data.services.push(service);
      return reply(201, service);
    }
    if (rest === '/sample-data') {
      if (data.resources.length > 0 || data.services.length > 0) {
        return reply(409, { error: 'This organization already has data' });
      }
      const resource = {
        id: 'r1',
        name: 'Sample room',
        timeZone: body.timeZone,
      };
      const service = { id: 's1', name: 'Sample visit', durationMinutes: 30 };
      data.resources.push(resource);
      data.services.push(service);
      data.windows = [1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        startMinute: 540,
        endMinute: 1020,
      }));
      return reply(201, { resource, service, windows: data.windows });
    }

    // Like the server: this business's bookings for one number, matched on
    // the last 10 digits, newest first, the latest 100.
    if (rest === '/patients/lookup' && method === 'POST') {
      const key = (phone: string | null) =>
        (phone ?? '').replace(/\D/g, '').slice(-10);
      const mine = data.bookings
        .filter(
          (b) => b.customerPhone && key(b.customerPhone) === key(body.phone),
        )
        .sort((a, b) => b.startsAt.localeCompare(a.startsAt));
      if (mine.length === 0) return reply(404, { error: 'Not found' });
      const shown = mine.slice(0, 100);
      return reply(200, {
        names: [...new Set(mine.map((b) => b.customerName))],
        total: mine.length,
        done: mine.filter((b) => b.visit === 'done').length,
        noShow: mine.filter((b) => b.visit === 'no_show').length,
        truncated: mine.length > shown.length,
        bookings: shown.map((b) => ({
          id: b.id,
          resourceId: b.resourceId,
          resourceName:
            data.resources.find((r) => r.id === b.resourceId)?.name ?? '',
          serviceId: b.serviceId,
          serviceName:
            data.services.find((x) => x.id === b.serviceId)?.name ?? '',
          startsAt: b.startsAt,
          status: b.status,
          visit: b.visit ?? 'expected',
          source: b.source ?? 'staff',
          customerName: b.customerName,
        })),
      });
    }

    // The server picks the start, so the fake gets it from the test.
    if (rest === '/bookings/walk-in' && method === 'POST') {
      if (!data.walkInStart) {
        return reply(409, { error: 'No free time in the next 2 hours' });
      }
      const service = data.services.find((s) => s.id === body.serviceId);
      const booking: Booking = {
        id: `b${data.bookings.length + 1}`,
        resourceId: body.resourceId,
        serviceId: body.serviceId,
        startsAt: data.walkInStart,
        endsAt: new Date(
          Date.parse(data.walkInStart) +
            (service?.durationMinutes ?? 30) * 60000,
        ).toISOString(),
        status: 'confirmed',
        visit: 'arrived',
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerEmail: null,
        source: 'staff',
        createdAt: '2099-01-01T00:00:00.000Z',
      };
      data.bookings.push(booking);
      return reply(201, booking);
    }

    if (rest === '/bookings') {
      if (method === 'GET') {
        // Like the server, only the asked room's bookings.
        const roomId = new URL(path, 'http://x').searchParams.get('resourceId');
        return reply(
          200,
          data.bookings
            .filter((b) => !roomId || b.resourceId === roomId)
            .map((b) => ({ ...b, visit: b.visit ?? 'expected' })),
        );
      }
      const service = data.services.find((s) => s.id === body.serviceId);
      const slot = data.slots.find((s) => s.startsAt === body.startsAt);
      const endsAt =
        slot?.endsAt ??
        new Date(
          Date.parse(body.startsAt) + (service?.durationMinutes ?? 30) * 60000,
        ).toISOString();
      const booking: Booking = {
        id: `b${data.bookings.length + 1}`,
        resourceId: body.resourceId,
        serviceId: body.serviceId,
        startsAt: body.startsAt,
        endsAt,
        status: 'confirmed',
        visit: 'expected',
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerEmail: body.customerEmail ?? null,
        source: 'staff',
        createdAt: '2099-01-01T00:00:00.000Z',
      };
      data.bookings.push(booking);
      data.slots = data.slots.filter((s) => s.startsAt !== body.startsAt);
      return reply(201, booking);
    }
    const cancelMatch = /^\/bookings\/([^/]+)\/cancel$/.exec(rest);
    if (cancelMatch) {
      const booking = data.bookings.find((b) => b.id === cancelMatch[1]);
      if (!booking) return reply(404, { error: 'Not found' });
      booking.status = 'cancelled';
      return reply(200, booking);
    }

    // The fake does not enforce the allowed moves; the server's tests do.
    const visitMatch = /^\/bookings\/([^/]+)\/visit$/.exec(rest);
    if (visitMatch && method === 'PUT') {
      const booking = data.bookings.find((b) => b.id === visitMatch[1]);
      if (!booking) return reply(404, { error: 'Not found' });
      booking.visit = body.visit;
      return reply(200, booking);
    }

    const resourceMatch =
      /^\/resources\/([^/]+)(\/working-hours|\/availability|\/closed-days(?:\/[^/]+)?)?$/.exec(
        rest,
      );
    const resource = data.resources.find((r) => r.id === resourceMatch?.[1]);
    if (!resourceMatch || !resource) return reply(404, { error: 'Not found' });
    if (!resourceMatch[2]) {
      // Like the server's rename: only the name changes.
      if (method === 'PATCH') resource.name = body.name;
      return reply(200, resource);
    }
    if (resourceMatch[2] === '/availability') {
      const { slots, openWeekdays, closedDays } = data;
      return reply(200, {
        timeZone: resource.timeZone,
        slots,
        openWeekdays,
        closedDays,
      });
    }
    if (resourceMatch[2]?.startsWith('/closed-days')) {
      const date = resourceMatch[2].split('/')[2];
      if (method === 'DELETE') {
        data.closedDays = data.closedDays.filter((day) => day !== date);
        return noContent();
      }
      if (method === 'POST') {
        // Like the server: every date from `from` to `to`, with how many
        // confirmed bookings are on it, on the room's own calendar.
        const days: { date: string; confirmedBookings: number }[] = [];
        for (
          let day = body.from;
          day <= body.to;
          day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000)
            .toISOString()
            .slice(0, 10)
        ) {
          if (!data.closedDays.includes(day)) data.closedDays.push(day);
          const confirmedBookings = data.bookings.filter(
            (b) =>
              b.resourceId === resource.id &&
              b.status === 'confirmed' &&
              new Intl.DateTimeFormat('en-CA', {
                timeZone: resource.timeZone,
              }).format(new Date(b.startsAt)) === day,
          ).length;
          days.push({ date: day, confirmedBookings });
        }
        data.closedDays.sort();
        return reply(200, { days });
      }
      return reply(200, { closedDays: data.closedDays });
    }
    if (method === 'PUT') data.windows = body.windows;
    return reply(200, {
      windows: data.windowsByResource[resource.id] ?? data.windows,
    });
  });
  vi.stubGlobal('fetch', fetch);

  return {
    data,
    calls,
    // The calls made with one method to one path.
    callsTo: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.path === path),
    // Makes the next request with this method and path answer with an error.
    failNext(method: string, path: string, status: number, body: unknown) {
      failures.set(`${method} ${path}`, { status, body });
    },
    // Keeps a request waiting until the returned function is called.
    hold(method: string, path: string) {
      let release = () => {};
      holds.set(
        `${method} ${path}`,
        new Promise<void>((resolve) => (release = resolve)),
      );
      return release;
    },
  };
}
