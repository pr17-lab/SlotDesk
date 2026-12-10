import type { Params } from 'react-router';

// Calls our own API. The app and the API share one origin, so the browser
// sends the session cookie and the Origin header by itself.

export class ApiError extends Error {
  status: number;
  // The server's own name for the error, like "Daily limit reached", for a
  // screen that tells two errors with the same status apart.
  serverError?: string;

  constructor(status: number, message: string, serverError?: string) {
    super(message);
    this.status = status;
    this.serverError = serverError;
  }
}

// General messages. A screen can show its own for a status it knows more
// about, like "This slot was just taken" for a 409 on booking.
const messages: Record<number, string> = {
  400: 'Please check the form and try again',
  401: 'Please sign in',
  404: 'Not found',
  409: 'This conflicts with something that exists',
  429: 'Too many requests, wait a few minutes',
  // A proxy in front of the API (Vite's, in development) answers 502 when
  // the API isn't running.
  502: 'Cannot reach the server, try again',
  503: 'Busy, try again',
};

type Options = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
};

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  const headers = {
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method: options.method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: hasBody ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server, try again');
  }

  // An empty body (204) reads as null.
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      fieldMessage(data) ?? messages[res.status] ?? 'Something went wrong';
    const serverError = (data as { error?: unknown } | null)?.error;
    throw new ApiError(
      res.status,
      message,
      typeof serverError === 'string' ? serverError : undefined,
    );
  }
  return data as T;
}

// Our 400s list each bad field with a message meant for people.
function fieldMessage(data: unknown): string | undefined {
  const details = (data as { details?: { message?: unknown }[] } | null)
    ?.details;
  const message = Array.isArray(details) ? details[0]?.message : undefined;
  return typeof message === 'string' ? message : undefined;
}

export type Org = {
  id: string;
  name: string;
  role: 'owner' | 'staff';
  // The public booking page's link name; null while the page is off.
  bookingSlug: string | null;
  // What customers are shown to reach the business; null when not given.
  contactPhone: string | null;
  contactEmail: string | null;
};
export type Member = {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'staff';
};
// A pending invite link, as the owner's list shows it. The secret is only in
// the answer to creating one.
export type Invitation = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
};
export type Service = { id: string; name: string; durationMinutes: number };
export type Slot = { startsAt: string; endsAt: string };

export type Visit = 'expected' | 'arrived' | 'done' | 'no_show';

export type Booking = {
  id: string;
  resourceId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  status: 'confirmed' | 'cancelled';
  // What happened at the visit; only staff ever see it.
  visit: Visit;
  customerName: string;
  // Null on a booking made before phones were asked for.
  customerPhone: string | null;
  customerEmail: string | null;
  // 'public' when the customer booked on the online booking page.
  source: 'staff' | 'public';
};

// One booking in a patient's history, as the lookup returns it.
export type PatientBooking = {
  id: string;
  resourceId: string;
  resourceName: string;
  serviceId: string;
  serviceName: string;
  startsAt: string;
  status: 'confirmed' | 'cancelled';
  visit: Visit;
  source: 'staff' | 'public';
  // As typed on that booking.
  customerName: string;
};

// Everything the business knows about one phone number.
export type PatientLookup = {
  // Every name booked under the number, the most recent first.
  names: string[];
  // Over all of the number's bookings, not just the ones in `bookings`.
  total: number;
  done: number;
  noShow: number;
  // True when `bookings` is the latest 100 of `total`.
  truncated: boolean;
  bookings: PatientBooking[];
};

// A number with no bookings here is null, not an error. The phone goes in
// the body, never the address.
export async function lookupPatient(
  orgId: string,
  phone: string,
): Promise<PatientLookup | null> {
  try {
    return await api<PatientLookup>(`/orgs/${orgId}/patients/lookup`, {
      method: 'POST',
      body: { phone },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

// An action's expected failures go back to the page as data, so the page's
// loaders still reload. Anything else is a bug and is thrown on.
export function errorToData(error: unknown) {
  if (!(error instanceof ApiError)) throw error;
  return { error: error.message };
}

// The route path guarantees these exist; a missing one means a wrong URL.
export function pathParam(params: Params, name: string) {
  const value = params[name];
  if (!value) throw new ApiError(404, messages[404]);
  return value;
}
