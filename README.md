# SlotDesk

[![CI](https://github.com/pr17-lab/SlotDesk/actions/workflows/ci.yml/badge.svg)](https://github.com/pr17-lab/SlotDesk/actions/workflows/ci.yml)

SlotDesk is a booking tool for small clinics. Staff set up their doctors and working hours, then book patients into free slots, and patients can also book themselves at a public link without an account and cancel with a private link. The owner invites staff with one-time links. The front desk can close a doctor's days off, book a walk-in into the next free time, mark who arrived, was seen or did not come, and look up a patient by phone number. Two bookings for the same slot can never both succeed. It is built for clinics in India: phone numbers must be Indian.

**Live app:** [slotdesk-wfgi.onrender.com](https://slotdesk-wfgi.onrender.com) (the API health check is `/api/health`). It runs on a free instance that sleeps after 15 minutes without requests, so the first visit can take about 30 seconds.

<!-- Screenshot or GIF of the schedule goes here -->

### Try it in 6 steps

1. Sign up with any email address and a password of at least 15 characters.
2. Click **Create an example clinic**. You get a clinic with one doctor, Dr. Meera Iyer, a 30-minute service and weekday hours from 9 to 5 in your time zone. From then on, signing in takes you straight to it.
3. Click a free slot on the schedule, enter the **Patient's name** and a 10-digit phone number, and book it. Then cancel it from the bookings list.
4. Go back to the clinic page, check the **Booking page address**, enter a **Phone number** (patients see it) and click **Turn on**. Open the page with **Open page** in a private window and book a time more than a day ahead with a made-up name and phone number. Back on the doctor's page, the booking shows in the list with an **Online** badge. The confirmation also gives a cancel link: open it, cancel, and staff see the booking as **Cancelled**.
5. Optional, to see staff: on the clinic page, open **Team**, create an invite link, open it in a private window, create an account (the sign-in page tells an invited person to do so) and accept. The new person joins as staff and can book and cancel but not change settings.
6. Optional, the front desk. On the doctor's page, use the **Days off** card to close tomorrow: the schedule marks it **Closed**, and the public booking page tells patients the doctor is not available that day. Then **Reopen** it. On a weekday before 5 pm, press **Walk-in** on the clinic page's **Today** list to book the next free time as arrived, or book a slot later today; the **Today** list shows it with **Arrived** (offered from 2 hours before the start), then **Done**, or **No-show** once the start has passed, and **Undo**. Then open **Patients** from the clinic page, type the number you booked with and see its history.

### What is technically interesting

- **No double booking, enforced by the database.** A PostgreSQL exclusion constraint refuses overlapping bookings. Race tests send 30 connections and 10 simultaneous HTTP requests at one slot, and exactly one wins every round. A mutation test proves the race tests would catch a double booking.
- **Tenant isolation.** Every organization route checks membership, and a non-member gets the same 404 as for an organization that does not exist. Composite foreign keys stop cross-organization references, and every organization endpoint has an isolation test.
- **Booking without a login.** The public page needs no account, so it is guarded in other ways: a Cloudflare Turnstile bot check, limits per address, and at most 20 online bookings per doctor in any 24 hours. A retried booking with the same `Idempotency-Key` gets the same booking back instead of a second one. The cancel link's secret sits after the `#`, so it never reaches a server log, and only its SHA-256 is stored.
- **Closing a day cannot race a booking.** Closing a doctor's day takes the same row lock as booking, so a booking that is already running is counted in the warning ("2 bookings are still on this day") and a booking that waits is refused. Nothing is cancelled for you. Tests force both orders.
- **Visit status kept apart from booking status.** A visit is `expected`, `arrived`, `done` or `no_show`, and a database check allows only `expected` on a cancelled booking. The allowed moves are a small pure function with its own tests. Staff cancel and the patient's cancel link both refuse a booking that is marked, so an arrived patient cannot be cancelled online.
- **Walk-ins without a double booking.** The walk-in route locks the doctor's row, reads today's bookings and picks the earliest free start in one transaction, using the database's clock. A race test sends 10 walk-ins at once for one doctor, over 20 rounds: every answer is a booking or "no free time", never an error, and no two overlap. With the lock removed, the test fails.
- **Finding a patient by phone.** One SQL function, `phone_key`, keeps the last 10 digits, and a generated column and an index on `(org_id, key)` use it, so `98765 43210`, `098765 43210` and `+91 98765 43210` find the same person. There is no patients table to keep in step with bookings. The number travels in a POST body, not in the address.
- **Time zones and daylight saving.** Each doctor (a `resource` in the API) has its own IANA time zone, and all times are stored in UTC. Free slots stay correct across clock changes, with tests for New York's two changes each year.
- **Tested end to end.** Every push runs the server, client and database tests, plus browser tests on the built app: staff sign up and book a slot, and a patient books online and cancels with the link.

## Status

This is a work in progress. What exists and is tested today:

- Sign-up, sign-in and sessions (email and password, using Better Auth).
- Organizations and members, with an owner and staff role, and a tenant check on every organization route.
- Staff join through a one-time invite link the owner sends them (7 days, at most 20 waiting); they accept or decline it, and only a hash of the link's secret is stored. Nobody is added by email.
- Resources (create, list, view, rename), with time zones checked.
- Services (create, list, view, update), each with a duration of 5 to 480 minutes.
- Working hours per resource (a weekly timetable in the resource's time zone, replaced as a whole week).
- Availability: the free start times for a service on a resource, in UTC, with daylight saving changes handled.
- Booking a patient into a slot (owner or staff), accepted only for a start the availability route would offer. A retry with the same idempotency key returns the first booking instead of booking twice.
- Listing a resource's bookings by local date, viewing one booking, and cancelling a booking (owner or staff).
- Walk-ins: owner or staff book a patient who arrives without an appointment into the earliest free time today, at most 2 hours away, already marked arrived.
- Days off: owner or staff close whole days for one doctor, from one day to 31 at a time up to a year ahead, and reopen them. Availability and booking both skip a closed day, and a booking on one is refused. Bookings already on a closed day are kept and counted, so staff can phone those patients.
- Visit status: owner or staff mark a confirmed booking as arrived, done or no-show, and undo it. Arrived is allowed from 2 hours before the start and no-show from the start, judged by the database clock. A marked booking cannot be cancelled until the mark is undone. Patients never see it.
- Patient lookup: owner or staff look up a phone number and get the names booked under it, its visit and no-show counts and its latest 100 bookings.
- Online booking: the owner turns on a public page at `/book/<address>`, where patients book up to 30 days ahead without an account, after a bot check. Patients get no email.
- A private cancel link for each online booking, `/manage#<secret>`. It works until 24 hours before the start; after that the patient contacts the clinic. Staff can cancel any booking at any time.
- The booking tables, including a database rule that makes overlapping confirmed bookings impossible, and tests that prove it under 30 concurrent connections and under 10 simultaneous requests to the booking route.
- The API runs on a free Render instance with a Neon database, and serves the React client from the same address.

The React client has:

- Sign-up, sign-in and sign-out.
- A home page, **Your clinics**, with your role in each. With no clinic it offers a first-clinic form and an example clinic; once you have one, a **New clinic** button opens the form. Signing in with exactly one clinic takes you straight to it.
- A clinic page with its doctors and services. The owner can add both, and a new owner can create an example clinic with sample data in one click from the home page. The owner also turns online booking on or off and picks its address; staff see the address while it is on.
- A doctor's page with a 7-day schedule (pick a service, click a free slot, book a patient), the list of bookings with a cancel button and an **Online** badge on bookings patients made, and the working hours (the owner can edit them; staff can read them).
- A **Days off** card on the doctor's page for closing and reopening days. After a close it warns about bookings still on those days; the schedule marks a closed day and the bookings list flags its bookings.
- **Today** on the clinic page: each doctor's coming bookings for the day, with the last 3 earlier ones muted beneath, and with **Arrived**, **Done**, **No-show** and **Undo** buttons and a label (Waiting, Seen, No-show), a **Walk-in** button, and "Closed today" for a doctor who is off. After a staff booking, the notice reads back who was booked and when, such as "Booked: Asha Rao, Mon 7 Dec, 9:00 AM".
- A **Patients** page (a phone box, then the names, counts and history), and a note in the staff booking dialog when the typed number has booked before, such as "This number has booked before as Asha Rao · 3 visits, 1 no-show".
- The public booking page (pick a service and a time, enter a name and a phone number, with an email if you like, and pass the bot check) and the cancel page the patient's link opens. On a day the doctor is off, the page says the doctor is not available that day.
- Plain-language messages: a form that is wrong says what to fix in plain words (the API's field messages are `{ error, details: [{ path, message }] }`), page titles name the page, and an unknown address or a failed page offers a next step.
- A sign-in page that tells an invited person to create an account first, without showing the invite.

On the clinic page the owner also sees the Team card: the members, a way to remove staff, and one-time invite links (7 days) to send to someone who should join as staff. The person opens the link, signs in and accepts or declines. See [DESIGN.md](DESIGN.md) for how the pieces fit and why.

## Known limits

These are known and chosen, not forgotten. Each needs a plan before it is built. Items marked *schema* or *API* change the database or the public API, so each gets a written plan and review first.

| Limit | What it means today | Plan |
|---|---|---|
| Deleting a patient's data | A patient's name and phone stay on their bookings; there is no way to erase one person | Cut for now. A designed plan exists: erase the personal fields, keep the row, owner only, refused while a visit is still to come |
| Time zone per doctor (*schema*, *API*) | Each doctor has a time zone chosen at creation; every real user is in India | Remove the picker and fix the zone to India time, with a migration and an API change |
| Email on bookings (*schema*, *API*) | The optional patient email is stored but never used, since nothing sends email | Remove the field and decide what happens to old bookings that have only an email |
| Split-shift hours | The editor shows one window per day; a day with two windows is read-only on screen (the API supports it) | Replace-all editor with several windows per day, tested not to lose hours |
| Booking search | The list shows one doctor's 7 days; there is no search by name or phone | A search box over the bookings routes |
| Rescheduling and walk-ins | A booking cannot be moved; a walk-in is booked into the next free slot and marked Arrived | A reschedule action, if it is ever needed |

Also known: closing a day cancels nothing, so staff phone those patients and cancel by hand; a closed day cannot have a reason or a note; "Staff" means a login on the Team card and a bookable column elsewhere, which the hints explain; sign-up still shows the sign-in library's error words; phone numbers are stored as typed, and the patient lookup compares their last 10 digits.

## Tech stack

Node 24, TypeScript (strict), Express 5, React 19 with React Router, Vite, Tailwind CSS, shadcn/ui (on Base UI), PostgreSQL 17, `pg` with hand-written SQL, `node-pg-migrate`, Better Auth, Zod, `temporal-polyfill` (time zone checks), pino, Cloudflare Turnstile (the bot check on online booking), Vitest, Supertest and Testing Library, Playwright, ESLint and Prettier, GitHub Actions.

## API

Every route is under `/api`. IDs are strings in JSON.

| Method and path | Who can call it | What it does |
|---|---|---|
| `GET /api/health` | anyone | Returns `{ "status": "ok" }` |
| `/api/auth/*` | anyone | Sign-up, sign-in, sign-out and session routes handled by Better Auth (for example `POST /api/auth/sign-up/email`) |
| `POST /api/orgs` | signed in | Create an organization; you become its owner (201) |
| `GET /api/orgs` | signed in | List your organizations and your role in each |
| `GET /api/orgs/:orgId` | members | `{ id, name, bookingSlug, contactPhone, contactEmail, role }`. `bookingSlug` is the online booking link name, or `null` while online booking is off; the contact fields are what customers are shown, or `null` |
| `PATCH /api/orgs/:orgId` | owner | Turn online booking on or change its link with `{ bookingSlug }` (3 to 40 letters, digits or hyphens, starting and ending with a letter or digit; saved in lowercase), or off with `{ "bookingSlug": null }`. The same body can set `contactPhone` (a 10-digit Indian number, optionally with 0, 91 or +91 in front; at most 20 characters of digits, spaces and `+ - ( )`) and `contactEmail` (a normal address); `null` clears one, and a key left out stays as it is. A page that is on needs a phone: turning it on without one, or clearing the phone while it is on, is a 400 naming `contactPhone`. 200 with `{ id, name, bookingSlug, contactPhone, contactEmail, role }`. 400 for a bad value, an empty body or any other field; 409 if another organization already uses the name |
| `GET /api/orgs/:orgId/members` | members | List members |
| `DELETE /api/orgs/:orgId/members/:userId` | owner | Remove a staff member (204; 409 for the owner) |
| `POST /api/orgs/:orgId/invitations` | owner | Make a one-time invite link from `{ label }` (1 to 100 characters, only for the owner's list): 201 with `{ id, label, createdAt, expiresAt, token }`. The `token` is sent only here; the link is `/invite#<token>` and works once, for 7 days. 409 when 20 are already waiting |
| `GET /api/orgs/:orgId/invitations` | owner | Waiting invites, newest first, without their tokens |
| `DELETE /api/orgs/:orgId/invitations/:id` | owner | Cancel an invite (204; 404 if not found) |
| `POST /api/invitations/lookup` | signed in | `{ token }` → `{ orgName, expiresAt }`. Any link that is unknown, expired, cancelled, used or malformed gets the same 404 |
| `POST /api/invitations/accept` | signed in | `{ token }` → join as staff: `{ orgId, orgName, role }` (404 as above; 409 if already a member, and the invite stays) |
| `POST /api/invitations/decline` | signed in | `{ token }` → 204; the invite is used up (404 as above) |
| `GET /api/orgs/:orgId/resources` | members | List the organization's resources |
| `POST /api/orgs/:orgId/resources` | owner | Create a resource from `{ name, timeZone }` (201; 400 for a bad name or an invalid IANA time zone such as `Mars/Base` or `+05:30`) |
| `GET /api/orgs/:orgId/resources/:resourceId` | members | `{ id, name, timeZone }` (404 if not found) |
| `PATCH /api/orgs/:orgId/resources/:resourceId` | owner | Rename only. The time zone is fixed at creation, so a body with `timeZone` is a 400 (404 if not found) |
| `GET /api/orgs/:orgId/services` | members | List the organization's services |
| `POST /api/orgs/:orgId/services` | owner | Create a service from `{ name, durationMinutes }` (201; 400 for a bad name or a duration that is not 5 to 480 minutes in steps of 5) |
| `GET /api/orgs/:orgId/services/:serviceId` | members | `{ id, name, durationMinutes }` (404 if not found) |
| `PATCH /api/orgs/:orgId/services/:serviceId` | owner | Change `name`, `durationMinutes` or both (400 for an empty body or an unknown field; 404 if not found) |
| `GET /api/orgs/:orgId/resources/:resourceId/working-hours` | members | `{ windows: [{ weekday, startMinute, endMinute }] }`, sorted by weekday and start (404 if the resource is not found) |
| `PUT /api/orgs/:orgId/resources/:resourceId/working-hours` | owner | Replace the whole week with `{ windows }`: weekday 1 is Monday; minutes since local midnight in the resource's time zone, so 540 is 09:00; windows on one day may touch but not overlap; at most 70; `[]` closes the resource (400 for a bad or overlapping window; 404 if the resource is not found) |
| `GET /api/orgs/:orgId/resources/:resourceId/closed-days` | members | `{ closedDays: ["YYYY-MM-DD", ...] }`: every closed date from today (in the resource's time zone) on, sorted (404 if the resource is not found) |
| `POST /api/orgs/:orgId/resources/:resourceId/closed-days` | members | Close whole days from `{ from, to }` (local dates in the resource's time zone, both included, at most 31 days, `from` not before today, `to` at most 365 days from today). Answers `{ days: [{ date, confirmedBookings }] }`: how many confirmed bookings still start on each day. Nothing is cancelled; staff are meant to phone those customers. A date already closed is left as it is (400 for a bad body or limit; 404 if the resource is not found) |
| `DELETE /api/orgs/:orgId/resources/:resourceId/closed-days/:date` | members | Reopen one date (204, also when it was not closed; 400 for a bad date; 404 if the resource is not found) |
| `POST /api/orgs/:orgId/sample-data` | owner | For the demo: create one resource ("Dr. Meera Iyer") in `{ timeZone }`, one 30-minute service and Monday to Friday 09:00 to 17:00 hours, all or nothing (201 with `{ resource, service, windows }`; 400 for a bad time zone or an unknown field; 409 if the organization already has any resource or service) |
| `GET /api/orgs/:orgId/resources/:resourceId/availability?serviceId=&from=&to=` | members | `{ timeZone, slots: [{ startsAt, endsAt }], openWeekdays, closedDays }` with slots in UTC: start times every 15 minutes inside the working hours where the service fits and no confirmed booking overlaps; `from` and `to` are local dates (`YYYY-MM-DD`) in the resource's time zone, both included, at most 14 days; past start times are left out. `openWeekdays` lists the weekdays that have working hours (1 is Monday), whatever dates are asked for. `closedDays` lists the asked dates the resource is closed on (`YYYY-MM-DD`); a closed date has no slots. A hint, not a promise: a slot can be taken by the time it is booked (400 for a bad query; 404 if the resource or service is not found) |
| `POST /api/orgs/:orgId/bookings` | members | Book `{ resourceId, serviceId, startsAt, customerName, customerPhone, customerEmail }` for a patient (201 with the booking). `customerPhone` is required and follows the same rule as `contactPhone`; `customerEmail` is optional (left out or `null` for none). A booking is `{ id, resourceId, serviceId, startsAt, endsAt, status, visit, customerName, customerPhone, customerEmail, source, createdAt }`; `customerPhone` is `null` on bookings made before phones were asked for, and `customerEmail` is `null` when none was given. `startsAt` is an instant with an offset or `Z`, for example `2099-01-05T09:00:00+05:30`; it is accepted only if the availability route would offer exactly that start, and the server sets the end from the service's duration. An optional `Idempotency-Key` header holds a quoted UUID: sending the same key with the same details again returns the first booking (201) instead of booking twice. 400 for a bad body, a bad key or a start that is not offered; 404 if the resource or service is not found; 409 if a confirmed booking overlaps; 422 if the key was already used with other details |
| `GET /api/orgs/:orgId/bookings?resourceId=&from=&to=` | members | The resource's bookings that start on the local dates `from` to `to` (`YYYY-MM-DD` in the resource's time zone, both included, at most 14 days), confirmed and cancelled, each with its `status` and its `source` (`staff`, or `public` for an online booking), oldest first (400 for a bad query; 404 if the resource is not found) |
| `GET /api/orgs/:orgId/bookings/:bookingId` | members | View one booking (404 if not found) |
| `POST /api/orgs/:orgId/bookings/:bookingId/cancel` | members | Cancel a booking (200 with the booking, `status` now `cancelled`). Cancelling it again returns the same 200. The slot is free again; there is no un-cancel. 409 `{ "error": "Undo the visit first" }` while the booking's `visit` is `arrived`, `done` or `no_show` (404 if not found) |
| `PUT /api/orgs/:orgId/bookings/:bookingId/visit` | members | Record what happened at the visit from `{ visit }`: `expected` (the start), `arrived`, `done` or `no_show`. The allowed moves are expected to arrived, expected to no_show, arrived to done, and the undo of each (arrived or no_show back to expected, done back to arrived). Arrived is allowed from 2 hours before the start, no-show from the start on, and both use the database's clock. Setting the state a booking already has is a 200, so a repeat is safe. 200 with the booking; 400 for a bad body; 404 if not found; 409 `{ error }` for a move that is not allowed, too early, or on a cancelled booking. `status` is not touched, so a marked booking still holds its slot. Patients never see `visit` |
| `POST /api/orgs/:orgId/bookings/walk-in` | members | Book a patient who arrives with no appointment, from `{ resourceId, serviceId, customerName, customerPhone }` (the same rules as a booking; no start time and no email, and any other field is a 400). In one transaction it locks the doctor, picks the earliest start from now on today's local date that is offered by the same hours, closed days and 15-minute grid as the availability route and is at most 2 hours away, and saves the booking with `status` `confirmed`, `visit` `arrived` and `source` `staff`. The time is the database's clock, read at the start of the transaction. 201 with the booking; 400 for a bad body; 404 if the resource or service is not found; 409 `{ "error": "No free time in the next 2 hours" }` when nothing is free (also on a closed day or outside the hours), and nothing is saved |
| `POST /api/orgs/:orgId/patients/lookup` | members | What the clinic knows about one phone number, from `{ phone }` (same rule as `customerPhone`, so the number is compared by its last 10 digits and `98765 43210` and `+91 98765 43210` match). 200 with `{ names, total, done, noShow, truncated, bookings }`: `names` are the distinct names booked under the number (at most 20, most recent first), `total` counts all its bookings including cancelled ones, `done` and `noShow` count by visit, and `bookings` are the latest 100, newest first, each with `id`, `resourceId`, `resourceName`, `serviceId`, `serviceName`, `startsAt`, `status`, `visit`, `source` and `customerName`; `truncated` is true when `total` is more than 100. 404 when the number has no bookings; 400 for a bad number or an extra field. It is a POST so the number stays out of the address; it changes nothing, so the limit on requests that change data skips it |
| `GET /api/public/:slug` | anyone | The online booking page's clinic: `{ name, resources, services, turnstileSiteKey, contactPhone, contactEmail }` (the contact fields are the ones the owner typed, or `null`), with no members, sign-in emails or bookings. An unknown, turned-off or malformed link name gets the same 404 |
| `GET /api/public/:slug/resources/:resourceId/availability?serviceId=&from=&to=` | anyone | Like the members' availability route, with the same `openWeekdays` and `closedDays`, but only start times in the next 30 days (400 for a bad query; 404 as above, or if the resource or service is not found) |
| `POST /api/public/:slug/bookings` | anyone | Book as a patient: the staff booking fields (so `customerPhone` is required and `customerEmail` optional) plus `turnstileToken` (from the bot check) and `manageToken` (the cancel link's secret, 43 base64url characters, made by the page). The optional `Idempotency-Key` works as for staff. 201 with `{ startsAt, endsAt, serviceName, resourceName, timeZone, contactPhone, contactEmail }`, never the booking's ID, the customer's details or the secret. 400 for a bad body, a start that is not offered or a failed bot check; 404 as above; 409 if a confirmed booking overlaps; 422 if the key was already used with other details; 429 `{ "error": "Daily limit reached" }` when the room has had 20 online bookings in the last 24 hours; 503 if online booking is not set up or the bot check cannot be reached (with `Retry-After: 30`) |
| `POST /api/manage/lookup` | anyone with the link | `{ token }` (the secret after `#` in `/manage#<secret>`). Before the start: `{ businessName, serviceName, resourceName, startsAt, endsAt, timeZone, status, cancelBefore, contactPhone, contactEmail, bookingSlug, started: false }`; `cancelBefore` is 24 hours before the start. From the start until 30 days after it, only `{ started: true, businessName, contactPhone, contactEmail, bookingSlug, status }`, with nothing about the visit. Never customer details or IDs. `bookingSlug` is `null` when online booking is off. A malformed or unknown secret, a staff booking and a booking that started 30 days ago or more all get the same 404 |
| `POST /api/manage/cancel` | anyone with the link | `{ token }` → cancel while more than 24 hours are left: 200 with the same fields, `status` now `cancelled`. Cancelling it again returns 200, with the short answer once the booking has started. 409 `{ "error": "Too late to cancel online" }` inside the 24 hours or after the start, and the booking stays; 404 as for lookup |

A person who is not a member of an organization gets 404, the same answer as for an organization that does not exist. Requests that change data under `/api/orgs`, `/api/invitations`, `/api/public` and `/api/manage` must send an `Origin` header that matches `BETTER_AUTH_URL` (403 otherwise). Each client address may make 100 requests that change data and 600 requests of any kind to `/api/orgs` and `/api/invitations` together in 15 minutes. On `/api/public` and `/api/manage`, each address has its own count of 300 requests in 15 minutes, and at most 5 online bookings an hour. Beyond a limit the answer is 429 with a `Retry-After` header. `WRITE_RATE_LIMIT`, `REQUEST_RATE_LIMIT`, `PUBLIC_REQUEST_RATE_LIMIT`, `PUBLIC_BOOKING_RATE_LIMIT` and `PUBLIC_DAILY_BOOKING_CAP` change the numbers.

## Run it locally

You need [Git](https://git-scm.com/), [Node.js](https://nodejs.org/) 24 (the repository pins the major version in `server/.nvmrc`) and [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or any Docker with Compose). Start Docker Desktop before step 3.

After you pull a change later, run `npm run migrate:up` in `server` again: a new feature may add a table, and the app then fails until your local database has it. Node 24.15 or newer is best; the client's test tools warn on older 24.x releases.

The commands below are for PowerShell on Windows. On macOS or Linux, use `cp` instead of `Copy-Item`; everything else is the same.

**1. Get the code.**

```powershell
git clone https://github.com/pr17-lab/SlotDesk.git
cd SlotDesk
```

**2. Create the two settings files from the examples.** The example database values work unchanged on a local machine.

```powershell
Copy-Item .env.example .env
Copy-Item server\.env.example server\.env
```

`.env` (project root) is read only by Docker Compose. `server\.env` is read by the app and the tests.

**3. Start PostgreSQL.**

```powershell
docker compose up -d
docker compose ps
```

Right after `up -d` the status says `health: starting`. Run `docker compose ps` again every few seconds until it shows `healthy` for `db`, with `0.0.0.0:5432->5432` under ports. The first start downloads the PostgreSQL image, which can take a few minutes, and also creates a second database, `slotdesk_test`, for the tests.

Docker Compose names the container and the data volume after the folder you cloned into (in lowercase). If you already have another copy of this project in a folder with the same name, the two copies share one database, and `docker compose down -v` in either one deletes it. Clone into a folder with a different name to keep them apart.

**4. Install the dependencies.** The server and the client are separate npm packages.

```powershell
cd client
npm ci
cd ..\server
npm ci
```

`npm ci` may report vulnerabilities in development and test tools. CI fails on any finding in the production dependencies and on any high or critical finding anywhere, unless the advisory is listed with a reason and an expiry date in `server/audit-exceptions.json` (checked by `server/scripts/audit-check.ts`). Do not run `npm audit fix`, which would change the locked versions.

**5. Set the auth secret.** The app refuses to start without one. Generate a secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Open `.env` in the `server` folder (the folder you are in now) and paste the output after `BETTER_AUTH_SECRET=` (no spaces, no quotes). Never commit this file; git ignores it.

**6. Create the tables.**

```powershell
npm run migrate:up
```

**7. Start the server and check it.**

```powershell
npm run dev
```

Leave it running. In a second terminal (any folder):

```powershell
curl.exe http://localhost:3000/api/health
```

You should see `{"status":"ok"}`. (In PowerShell, use `curl.exe`, not `curl`, which is a different command.)

**8. Start the client.** In another terminal, from the project folder:

```powershell
cd client
npm run dev
```

Open `http://localhost:5173`. Vite passes every `/api` request on to the server, so the browser sees one address. That is why `BETTER_AUTH_URL` in `server\.env` is `http://localhost:5173`: requests that change data must come from that origin. A `curl.exe` call straight to port 3000 that changes data needs `-H "Origin: http://localhost:5173"`. Stop each with Ctrl+C.

To try the built app the way Render runs it: `npm run build` in `client`, `npm run build` in `server`, set `BETTER_AUTH_URL=http://localhost:3000` in `server\.env`, then `npm start` in `server` and open `http://localhost:3000`. Use `localhost`, not your network address: the security headers ask browsers to load files over https, which fails on a plain http network address.

### Run the checks

From the `client` folder:

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

From the `server` folder:

```powershell
npm run typecheck
npm run lint
npm run format:check
npm run build
npm test
npm run test:db
```

- `npm test` runs the unit tests and needs no database. In `client`, they are Testing Library tests against a fake API.
- `npm run test:db` runs the database tests against `slotdesk_test`. It deletes and re-creates the tables in that database on every run and refuses to run against any database whose name does not end in `_test`. The booking race tests (30 database connections, and 10 simultaneous HTTP requests) are part of it. Some tests kill database connections on purpose, so error lines in its output (for example `Idle database client error`) are expected; what matters is the final summary.

The browser smoke test in `e2e` runs the built client and server against a real database in Chromium: it signs up, creates an example clinic and books a slot, books online as a signed-out patient, cancels with the cancel link and sees the booking in the staff list, and checks that the sign-in page looks the same in light and dark mode. To run it, build `client` and `server`, run `npm run migrate:up` in `server`, and set `BETTER_AUTH_URL=http://localhost:3000` and Cloudflare's test keys `TURNSTILE_SITE_KEY=1x00000000000000000000AA` and `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` in `server\.env`. Then, from the `e2e` folder:

```powershell
npm ci
npx playwright install chromium
npm test
```

It starts the server itself (or uses one already running on port 3000) and creates a new account in the `slotdesk` database on each run.

### If something fails

| What you see | Likely cause | Fix |
|---|---|---|
| `ECONNREFUSED` when running migrations, the server or tests | The database is not running, or the port in a URL does not match the port Docker publishes | Run `docker compose ps`. See "If port 5432 is already in use" below |
| `password authentication failed for user "slotdesk"` | An old Docker data volume kept an earlier password. PostgreSQL reads the password only when it first creates the volume | Reset the local database: `docker compose down -v`, then `docker compose up -d` (this deletes the local data) |
| The server exits at start, mentioning `BETTER_AUTH_SECRET` | The secret is missing or shorter than 32 characters | Repeat step 5 |
| `npm warn EBADENGINE` from `npm ci`, or odd errors from the tools | Node is not version 24 | Install Node 24 and run `npm ci` again |
| 403 when the client changes data | `BETTER_AUTH_URL` does not match the address in the browser | Use `http://localhost:5173` with `npm run dev`, or `http://localhost:3000` with the built app, and restart the server |

### If port 5432 is already in use

Another PostgreSQL on your machine may already use 5432. Pick another port, for example 5433, and change exactly these three lines so they agree:

- `POSTGRES_PORT=5433` in `.env`
- `DATABASE_URL=postgresql://slotdesk:changeme@localhost:5433/slotdesk` in `server\.env`
- `TEST_DATABASE_URL=postgresql://slotdesk:changeme@localhost:5433/slotdesk_test` in `server\.env`

Then run `docker compose down -v` and `docker compose up -d` again.

## Project layout

```
client/
  src/
    main.tsx, routes.tsx   start-up and the list of pages (React Router)
    api.ts                 calls to our API, with a clear message for each error
    session.ts             who is signed in, and sign-out
    pages/                 one file per page
    phone.ts               the Indian phone rule, copied from the server's, for the booking dialog
    ui.tsx                 our shared pieces (cards, fields, dialog, buttons)
    components/ui/         the shadcn/ui components they are built on
  test/                    Testing Library tests
server/
  src/
    app.ts, server.ts      the Express app, and the file that starts it
    auth.ts                Better Auth settings
    password.ts            password hashing (scrypt)
    availability.ts        time zone checks, local time to UTC, free slots
    visit.ts               the allowed visit moves (arrived, done, no-show, undo)
    phone.ts               the phone rule shared by every route
    config.ts              environment settings checked with Zod
    db.ts                  the PostgreSQL connection pool
    middleware/            origin, session, membership and role checks; errors
    routes/                health, organizations, members, invitations, resources, services, working hours, closed days, availability, bookings, patients, online booking, cancel link
    data/                  the SQL (one file per kind of data)
  migrations/              SQL migration files
  scripts/audit-check.ts   the CI dependency audit, with exceptions in audit-exceptions.json
  test/                    unit tests; test/db holds the database tests
e2e/                       the browser smoke test (Playwright)
docker-compose.yml         local PostgreSQL 17
.github/workflows/ci.yml   CI: checks, tests, the smoke test and a dependency audit
```

## More

- [DESIGN.md](DESIGN.md): the design decisions, and the reasons for them.
- [LICENSE](LICENSE): MIT.
