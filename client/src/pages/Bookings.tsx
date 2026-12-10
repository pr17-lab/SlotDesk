import { useState } from 'react';
import { useFetcher } from 'react-router';
import type { Booking, Service } from '../api';
import { localDate } from '../time';
import { Badge, FormMessage, Section, SecondaryButton } from '../ui';
import { BookingDialog, CustomerContact, when } from './BookingDialogs';
import { VisitBadge } from './VisitControls';
import type { resourceAction } from './Resource';

export function Bookings({
  timeZone,
  services,
  bookings,
  closedDays,
}: {
  timeZone: string;
  services: Service[];
  bookings: Booking[];
  closedDays: string[];
}) {
  const [chosen, setChosen] = useState<Booking | null>(null);
  // A new key for every opened dialog, so it never starts with an old result.
  const [attempt, setAttempt] = useState(0);
  const fetcher = useFetcher<typeof resourceAction>({
    key: `cancel-${attempt}`,
  });
  // Only once the list has been re-read, so the row never still says
  // Confirmed beside "Booking cancelled".
  const notice =
    fetcher.state === 'idle' && fetcher.data && 'notice' in fetcher.data
      ? fetcher.data.notice
      : undefined;

  return (
    <Section title="All bookings this week" anchor="bookings">
      <FormMessage result={{ notice }} focus />
      {bookings.length === 0 ? (
        <p className="text-muted-foreground mt-4">
          No bookings in these 7 days.
        </p>
      ) : (
        <ul className="divide-border mt-4 divide-y">
          {bookings.map((booking) => {
            const time = when(booking, timeZone);
            const confirmed = booking.status === 'confirmed';
            const service = services.find((s) => s.id === booking.serviceId);
            return (
              <li
                key={booking.id}
                className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 ${confirmed ? '' : 'text-muted-foreground'}`}
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {`${time.shortDay}, ${time.range} ${time.zone}`}
                  </p>
                  <p>{booking.customerName}</p>
                  <CustomerContact booking={booking} />
                  <p className="text-muted-foreground text-sm">
                    {service?.name ?? 'Unknown service'}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {confirmed &&
                    closedDays.includes(
                      localDate(booking.startsAt, timeZone),
                    ) && <Badge>Day closed</Badge>}
                  {booking.source === 'public' && <Badge>Online</Badge>}
                  <Badge tone={confirmed ? 'accent' : 'neutral'}>
                    {confirmed ? 'Confirmed' : 'Cancelled'}
                  </Badge>
                  {/* The buttons live on Today, to keep this list short. */}
                  <VisitBadge visit={booking.visit} />
                  {confirmed && booking.visit === 'expected' && (
                    <SecondaryButton
                      small
                      type="button"
                      aria-label={`Cancel booking for ${booking.customerName} at ${time.start} on ${time.day}`}
                      onClick={() => {
                        setChosen(booking);
                        setAttempt(attempt + 1);
                      }}
                    >
                      Cancel
                    </SecondaryButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {chosen && !notice && (
        <BookingDialog
          booking={chosen}
          service={services.find((item) => item.id === chosen.serviceId)}
          timeZone={timeZone}
          fetcher={fetcher}
          confirmFirst
          onClose={() => setChosen(null)}
        />
      )}
    </Section>
  );
}
