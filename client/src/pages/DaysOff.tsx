import { CalendarOff } from 'lucide-react';
import { Link, useFetcher } from 'react-router';
import { Button } from '@/components/ui/button';
import { dayLabel } from '../time';
import { Card, FormMessage, SecondaryButton, TextField } from '../ui';
import type { resourceAction } from './Resource';

// One day the room was just closed for, and how many confirmed bookings are
// still on it. The server counts; the screen only words it.
export type CloseWarning = { date: string; confirmedBookings: number };

function warningText(warning: CloseWarning) {
  const day = dayLabel(warning.date);
  return warning.confirmedBookings === 1
    ? `1 booking is still on ${day}. Call this patient, then cancel it.`
    : `${warning.confirmedBookings} bookings are still on ${day}. Call these patients, then cancel them.`;
}

// Closing keeps the bookings already on a day: SlotDesk sends no messages, so
// cancelling them here would leave the patients not knowing. The warning says
// who to call, and links to the day.
export function DaysOff({
  orgId,
  resourceId,
  closedDays,
  today,
  lastDay,
}: {
  orgId: string;
  resourceId: string;
  closedDays: string[];
  today: string;
  // The latest date the server accepts: a year from today.
  lastDay: string;
}) {
  // One fetcher for closing and reopening, so only the latest answer shows.
  const fetcher = useFetcher<typeof resourceAction>();
  const busy = fetcher.state !== 'idle';
  const data = fetcher.data;
  const warnings: CloseWarning[] =
    data && 'warnings' in data && Array.isArray(data.warnings)
      ? data.warnings
      : [];
  const reopened = Boolean(data && 'reopened' in data && data.reopened);

  return (
    <Card title="Days off" icon={CalendarOff}>
      <p className="text-muted-foreground mt-1 text-sm">
        Close a day when the doctor is not taking bookings, like leave. Bookings
        already on that day stay until you cancel them.
      </p>
      <fetcher.Form method="post" className="mt-4 space-y-4">
        <input type="hidden" name="intent" value="close-days" />
        <div className="grid max-w-lg gap-4 sm:grid-cols-2">
          <TextField
            label="From"
            name="from"
            type="date"
            required
            min={today}
            max={lastDay}
          />
          <TextField
            label="To (leave empty for one day)"
            name="to"
            type="date"
            min={today}
            max={lastDay}
          />
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Close these days'}
        </Button>
      </fetcher.Form>
      <FormMessage result={data} focus={reopened} />
      {warnings.length > 0 && (
        <ul
          role="alert"
          className="border-destructive/40 mt-3 space-y-2 rounded-lg border p-3 text-sm"
        >
          {warnings.map((warning) => (
            <li key={warning.date}>
              <span>{warningText(warning)}</span>{' '}
              <Link
                to={`/orgs/${orgId}/resources/${resourceId}?from=${warning.date}`}
                className="text-primary font-medium underline"
              >
                {`Show ${dayLabel(warning.date)} on the schedule`}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <h3 className="mt-6 font-medium">Coming days off</h3>
      {closedDays.length === 0 ? (
        <p className="text-muted-foreground mt-1 text-sm">
          No days off coming up.
        </p>
      ) : (
        <ul className="divide-border mt-1 divide-y">
          {closedDays.map((date) => (
            <li
              key={date}
              className="flex items-center justify-between gap-3 py-2"
            >
              <span>{dayLabel(date)}</span>
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="reopen-day" />
                <input type="hidden" name="date" value={date} />
                <SecondaryButton
                  small
                  type="submit"
                  disabled={busy}
                  aria-label={`Reopen ${dayLabel(date)}`}
                >
                  Reopen
                </SecondaryButton>
              </fetcher.Form>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
