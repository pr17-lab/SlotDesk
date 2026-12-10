import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Form, Link, useFetcher, useSubmit } from 'react-router';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import type { Booking, Service, Slot } from '../api';
import {
  addDays,
  dayLabel,
  emptyDayReason,
  localDate,
  localMinutes,
  localTime,
  timeRange,
  zoneAbbreviation,
} from '../time';
import {
  FormMessage,
  Modal,
  SecondaryButton,
  SecondaryLink,
  SkipLink,
  TextField,
  focusStyle,
} from '../ui';
import { BookingDialog } from './BookingDialogs';
import { PatientWarning, usePatientWarning } from './PatientWarning';
import type { resourceAction } from './Resource';

// A free slot or a confirmed booking, placed in one day's column.
type Item = { startsAt: string; endsAt: string; booking?: Booking };

// The dialog that is open, if any.
type OpenDialog =
  { kind: 'book'; slot: Slot } | { kind: 'details'; booking: Booking };

// Where an item sits in the grid. From `md` up, these CSS variables place it
// in its day's column and its time's row; below `md` they do nothing.
function cell(column: number, row: number, span?: number) {
  // CSSProperties has no custom properties, so React gets them through a cast.
  return { '--col': column, '--row': row, '--span': span } as CSSProperties;
}
const placed =
  'md:[grid-column:var(--col)] md:[grid-row:var(--row)/span_var(--span,1)]';

// The schedule is the page's main part, so it is a plain heading and not a
// card. `toolbar` sits beside the heading.
function ScheduleSection({
  toolbar,
  children,
}: {
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section aria-labelledby={id} className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <h2 id={id} className="text-xl font-semibold">
          Schedule
        </h2>
        {toolbar}
      </div>
      {children}
    </section>
  );
}

function BookDialog({
  orgId,
  slot,
  service,
  timeZone,
  fetcher,
  onClose,
}: {
  orgId: string;
  slot: Slot;
  service: Service;
  timeZone: string;
  fetcher: ReturnType<typeof useFetcher<typeof resourceAction>>;
  onClose: () => void;
}) {
  const booking = fetcher.state !== 'idle';
  const date = localDate(slot.startsAt, timeZone);
  // One key for every try in this dialog, so a retry after a lost answer
  // gets the same booking back instead of a 409.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  // What staff have typed in the phone box, to look the number up.
  const [phone, setPhone] = useState('');
  const patient = usePatientWarning(orgId, phone);

  return (
    <Modal
      title={`Book ${localTime(slot.startsAt, timeZone)}, ${dayLabel(date, true)}`}
      onClose={onClose}
    >
      <p className="text-muted-foreground mt-1 text-sm">
        {`${service.name} · ${service.durationMinutes} min`}
      </p>
      <fetcher.Form method="post" className="mt-4 space-y-4">
        <input type="hidden" name="intent" value="book" />
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
        <input type="hidden" name="startsAt" value={slot.startsAt} />
        <input type="hidden" name="timeZone" value={timeZone} />
        <input type="hidden" name="serviceId" value={service.id} />
        <TextField
          label="Patient's name"
          name="customerName"
          required
          maxLength={100}
          autoFocus
        />
        <TextField
          label="Phone number"
          name="customerPhone"
          type="tel"
          required
          maxLength={20}
          hint="10-digit mobile number"
          onChange={(event) => setPhone(event.target.value)}
        />
        <PatientWarning patient={patient} />
        <TextField
          label="Email (optional)"
          name="customerEmail"
          type="email"
          maxLength={254}
        />
        {/* Errors only: the success notice shows on the page, once it is re-read. */}
        <FormMessage
          result={
            fetcher.data && 'error' in fetcher.data ? fetcher.data : undefined
          }
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={booking}>
            {booking ? 'Booking…' : 'Book'}
          </Button>
          <DialogClose render={<SecondaryButton type="button" />}>
            Close
          </DialogClose>
        </div>
      </fetcher.Form>
    </Modal>
  );
}

export function Schedule({
  orgId,
  timeZone,
  services,
  service,
  slots,
  bookings,
  windows,
  closedDays,
  from,
  to,
  today,
}: {
  orgId: string;
  timeZone: string;
  services: Service[];
  service: Service | undefined;
  slots: Slot[];
  bookings: Booking[];
  windows: { weekday: number }[];
  closedDays: string[];
  from: string;
  to: string;
  today: string;
}) {
  // One value, so two dialogs can never be open together. A dialog is hidden
  // while a notice shows, and the notice only goes away when the next dialog
  // opens, which replaces this value. A button that dismisses the notice would
  // bring the old dialog back: it must clear this value too.
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // A new key for every opened dialog, so it never starts with the last
  // result. Booking and cancelling are two fetchers, each with its own notice.
  const [attempt, setAttempt] = useState(0);
  const fetcher = useFetcher<typeof resourceAction>({ key: `book-${attempt}` });
  const cancelFetcher = useFetcher<typeof resourceAction>({
    key: `schedule-cancel-${attempt}`,
  });
  const submit = useSubmit();
  const newBlock = useRef<HTMLLIElement>(null);
  // The phone shows one day; until one is picked it is today, or the first
  // day of a range that does not hold today.
  const [picked, setPicked] = useState<string | null>(null);
  const days = Array.from({ length: 7 }, (_, index) => addDays(from, index));
  const shownDay =
    picked && days.includes(picked)
      ? picked
      : days.includes(today)
        ? today
        : days[0];

  const newBookingId =
    fetcher.data && 'bookingId' in fetcher.data
      ? fetcher.data.bookingId
      : undefined;
  const hasNewBlock = bookings.some(
    (booking) => booking.id === newBookingId && booking.status === 'confirmed',
  );
  // The new block only exists once the page has reloaded after booking, so
  // wait for it, then move the focus there.
  useEffect(() => {
    if (hasNewBlock) newBlock.current?.focus();
  }, [hasNewBlock]);

  if (!service) {
    return (
      <ScheduleSection>
        <p className="mt-2">
          Add a service on the clinic page to start booking.
        </p>
        <Link
          to={`/orgs/${orgId}`}
          className={`text-primary mt-2 inline-block rounded-lg font-medium hover:underline ${focusStyle}`}
        >
          Go to the clinic page
        </Link>
      </ScheduleSection>
    );
  }

  // A notice shows only once the page has been re-read, so the grid never
  // still shows the old state beside "Booking cancelled".
  const bookNotice =
    fetcher.state === 'idle' && fetcher.data && 'notice' in fetcher.data
      ? fetcher.data.notice
      : undefined;
  const cancelNotice =
    cancelFetcher.state === 'idle' &&
    cancelFetcher.data &&
    'notice' in cancelFetcher.data
      ? cancelFetcher.data.notice
      : undefined;
  const notice = cancelNotice ?? bookNotice;

  // The link keeps the chosen service; no `from` means today.
  function rangeLink(start: string) {
    return `?${new URLSearchParams({ from: start, service: service?.id ?? '' })}`;
  }

  const items: Item[] = [
    ...slots,
    ...bookings
      .filter((booking) => booking.status === 'confirmed')
      .map((booking) => ({ ...booking, booking })),
  ];
  const dates = new Map(
    items.map((item) => [item, localDate(item.startsAt, timeZone)]),
  );
  const dayItems = days.map((day) =>
    items
      .filter((item) => dates.get(item) === day)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
  );

  // A day with a free time needs no reason. Without one, anything left on it
  // is a booking.
  const openWeekdays = windows.map((window) => window.weekday);
  function reasonFor(day: string, dayIndex: number) {
    const entries = dayItems[dayIndex];
    if (entries.some((item) => !item.booking)) return undefined;
    // A day off, even on a working weekday. Its bookings are flagged below.
    if (closedDays.includes(day)) return 'Closed';
    const hasBookings = entries.length > 0;
    return emptyDayReason({ day, today, openWeekdays, hasBookings });
  }

  // One row for each distinct local start time. The server steps from the
  // start of each working window, so the rows are not always 15 minutes apart.
  // Each item's minutes are worked out once: Intl formatters are slow to make.
  const startMinutes = new Map(
    items.map((item) => [item, localMinutes(item.startsAt, timeZone)]),
  );
  const startOf = (item: Item) => startMinutes.get(item) ?? 0;
  const rowMinutes = [...new Set(startMinutes.values())].sort((a, b) => a - b);
  // Row 1 is the day headers, so the time rows start at 2.
  const rowOf = (item: Item) => rowMinutes.indexOf(startOf(item)) + 2;
  // The label for each row comes from the first item that starts then.
  const rows = rowMinutes.map(
    (minutes) => items.find((item) => startOf(item) === minutes) as Item,
  );
  // A booking covers every row from its start up to, not including, its end.
  function spanOf(item: Item) {
    const start = startOf(item);
    let end = localMinutes(item.endsAt, timeZone);
    if (end <= start) end += 1440; // it ends at or after the next midnight
    return rowMinutes.filter((minutes) => minutes >= start && minutes < end)
      .length;
  }

  return (
    <ScheduleSection
      toolbar={
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <Form method="get" className="w-full sm:w-auto">
            <input type="hidden" name="from" value={from} />
            <Label htmlFor="service">Service</Label>
            <NativeSelect
              id="service"
              name="service"
              value={service.id}
              onChange={(event) => submit(event.currentTarget.form)}
              className="mt-1 w-full sm:w-fit"
            >
              {services.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {`${item.name} · ${item.durationMinutes} min`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Form>
          <div className="flex flex-wrap gap-2">
            <SecondaryLink small to={rangeLink(addDays(from, -7))}>
              Previous 7 days
            </SecondaryLink>
            <SecondaryLink small to={rangeLink(today)}>
              Today
            </SecondaryLink>
            <SecondaryLink small to={rangeLink(addDays(from, 7))}>
              Next 7 days
            </SecondaryLink>
          </div>
        </div>
      }
    >
      <SkipLink to="bookings" className="focus:mt-3 focus:block focus:w-fit">
        Skip to bookings list
      </SkipLink>
      <p className="mt-3 text-sm">
        <span className="font-medium">{`${dayLabel(from)} to ${dayLabel(to)}`}</span>
        <span className="text-muted-foreground">
          {` · times in ${zoneAbbreviation(new Date(), timeZone)}`}
        </span>
      </p>
      <FormMessage result={{ notice }} focus={Boolean(cancelNotice)} />

      {/* Phone only: one day at a time. From md up all seven columns show. */}
      <div
        role="group"
        aria-label="Day"
        className="mt-4 grid grid-cols-7 gap-1 md:hidden"
      >
        {days.map((day) => {
          const on = day === shownDay;
          return (
            <Button
              key={day}
              type="button"
              size="sm"
              variant={on ? 'default' : 'outline'}
              aria-pressed={on}
              onClick={() => setPicked(day)}
              className={`px-0 text-xs ${on ? '' : 'border-input'}`}
            >
              {dayLabel(day).split(' ').slice(0, 2).join(' ')}
            </Button>
          );
        })}
      </div>

      {/* One grid for phone and laptop. From md up, each day's <li> and its
          list use display: contents, so all their items join this grid. */}
      <ol className="mt-4 md:grid md:grid-cols-[auto_repeat(7,minmax(0,1fr))] md:gap-x-2 md:gap-y-1">
        {/* Fills the corner above the times, so the pinned day headers have
            no gap on the left. */}
        <li
          aria-hidden="true"
          className="bg-background hidden md:sticky md:top-0 md:z-10 md:col-start-1 md:row-start-1 md:block"
        />
        {rows.map((row) => (
          <li
            key={startOf(row)}
            aria-hidden="true"
            data-time-label
            style={cell(1, rowOf(row))}
            className="text-muted-foreground hidden pt-2 text-xs whitespace-nowrap md:[grid-column:var(--col)] md:[grid-row:var(--row)] md:block"
          >
            {localTime(row.startsAt, timeZone)}
          </li>
        ))}
        {days.map((day, dayIndex) => {
          const reason = reasonFor(day, dayIndex);
          const hasItems = dayItems[dayIndex].length > 0;
          return (
            <li
              key={day}
              data-shown={day === shownDay}
              className={`border-border bg-card mb-3 rounded-lg border md:contents ${day === shownDay ? '' : 'max-md:hidden'}`}
            >
              <h3
                style={cell(dayIndex + 2, 1)}
                className="bg-card border-border md:bg-background flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-2 text-sm font-semibold md:sticky md:top-0 md:z-10 md:[grid-column:var(--col)] md:[grid-row:var(--row)]"
              >
                {dayLabel(day)}
                {day === today && (
                  <span className="bg-primary text-primary-foreground rounded-full px-2 py-0.5 text-xs font-medium">
                    Today
                  </span>
                )}
                {/* With no free time, the items are blocks: no empty cell to say it in. */}
                {reason && hasItems && (
                  <span className="text-muted-foreground basis-full text-xs font-normal">
                    {reason}
                  </span>
                )}
              </h3>
              {!hasItems ? (
                <p
                  data-day={day}
                  style={cell(dayIndex + 2, 2, Math.max(rows.length, 1))}
                  className={`text-muted-foreground p-2 text-sm ${placed}`}
                >
                  {reason}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-2 p-2 md:contents">
                  {/* shortcut: two items with the same start on one day (a
                      daylight-saving fall-back) overlap in one cell; stack them
                      if that ever matters. */}
                  {dayItems[dayIndex].map((item) =>
                    item.booking ? (
                      <li
                        key={item.booking.id}
                        ref={item.booking.id === newBookingId ? newBlock : null}
                        tabIndex={-1}
                        data-day={day}
                        data-new={item.booking.id === newBookingId || undefined}
                        style={cell(dayIndex + 2, rowOf(item), spanOf(item))}
                        className={`flex rounded-lg ${placed} ${focusStyle} ${item.booking.id === newBookingId ? 'motion-safe:animate-fade-in' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (item.booking) {
                              setDialog({
                                kind: 'details',
                                booking: item.booking,
                              });
                            }
                            setAttempt(attempt + 1);
                          }}
                          className={`bg-primary text-primary-foreground hover:bg-primary/90 flex-1 rounded-lg px-1.5 py-1 text-left text-sm shadow-sm transition-colors ${focusStyle}`}
                        >
                          <span aria-hidden="true">
                            <span className="block text-xs font-medium">
                              {timeRange(item.startsAt, item.endsAt, timeZone)}
                            </span>
                            <span className="line-clamp-2">
                              {item.booking.customerName}
                            </span>
                          </span>
                          <span className="sr-only">
                            {`Booked ${timeRange(item.startsAt, item.endsAt, timeZone)}, ${item.booking.customerName}`}
                          </span>
                          {closedDays.includes(day) && (
                            <span className="block text-xs font-semibold">
                              Day closed
                            </span>
                          )}
                        </button>
                      </li>
                    ) : (
                      <li
                        key={item.startsAt}
                        data-day={day}
                        style={cell(dayIndex + 2, rowOf(item))}
                        className={placed}
                      >
                        <button
                          type="button"
                          aria-label={`Book ${localTime(item.startsAt, timeZone)} on ${dayLabel(day, true)}`}
                          onClick={() => {
                            setDialog({ kind: 'book', slot: item });
                            setAttempt(attempt + 1);
                          }}
                          className={`bg-card border-border text-primary hover:border-primary hover:ring-primary w-full rounded-lg border px-2 py-1 text-sm font-medium transition-colors hover:ring-1 ${focusStyle}`}
                        >
                          {/* The row already shows the time on a laptop. */}
                          <span className="md:hidden">
                            {localTime(item.startsAt, timeZone)}
                          </span>
                          <span className="text-muted-foreground hidden font-normal md:inline">
                            Free
                          </span>
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ol>

      {dialog?.kind === 'book' && !notice && (
        <BookDialog
          key={attempt}
          orgId={orgId}
          slot={dialog.slot}
          service={service}
          timeZone={timeZone}
          fetcher={fetcher}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'details' && !notice && (
        <BookingDialog
          key={attempt}
          booking={dialog.booking}
          service={services.find(
            (item) => item.id === dialog.booking.serviceId,
          )}
          timeZone={timeZone}
          fetcher={cancelFetcher}
          onClose={() => setDialog(null)}
        />
      )}
    </ScheduleSection>
  );
}
