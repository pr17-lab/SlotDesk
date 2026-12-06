import { useState } from 'react';
import type { useFetcher } from 'react-router';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import type { Booking, Service } from '../api';
import {
  dayLabel,
  localDate,
  localTime,
  timeRange,
  zoneAbbreviation,
} from '../time';
import { Badge, FormMessage, Modal, SecondaryButton, focusStyle } from '../ui';
import type { resourceAction } from './Resource';

// "Monday 5 January", "Mon 5 Jan", "9:00–9:30 AM", "9:00 AM" and "IST" for one
// booking, in the resource's zone.
export function when(booking: Booking, timeZone: string) {
  const date = localDate(booking.startsAt, timeZone);
  return {
    day: dayLabel(date, true),
    shortDay: dayLabel(date),
    range: timeRange(booking.startsAt, booking.endsAt, timeZone),
    start: localTime(booking.startsAt, timeZone),
    zone: zoneAbbreviation(booking.startsAt, timeZone),
  };
}

// How to reach the customer: the phone as a link to call, and the email if
// there is one. A booking made before phones has only the email.
export function CustomerContact({ booking }: { booking: Booking }) {
  const { customerPhone: phone, customerEmail: email } = booking;
  return (
    <>
      {phone && (
        <p className="text-sm">
          <a
            href={`tel:${phone.replace(/[^\d+]/g, '')}`}
            className={`text-primary underline underline-offset-4 ${focusStyle}`}
          >
            {phone}
          </a>
        </p>
      )}
      {email && <p className="text-muted-foreground text-sm">{email}</p>}
    </>
  );
}

// One dialog for a booking, from the schedule or from the list. The schedule
// opens it on the details; the list's Cancel opens it on the confirm view.
// The page owns the fetcher, so it can show the notice and move the focus.
export function BookingDialog({
  booking,
  service,
  timeZone,
  fetcher,
  confirmFirst = false,
  onClose,
}: {
  booking: Booking;
  service: Service | undefined;
  timeZone: string;
  fetcher: ReturnType<typeof useFetcher<typeof resourceAction>>;
  confirmFirst?: boolean;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(confirmFirst);
  const cancelling = fetcher.state !== 'idle';
  const time = when(booking, timeZone);

  if (confirming) {
    return (
      <Modal title="Cancel booking?" onClose={onClose}>
        <p className="mt-2">
          {`${booking.customerName}, ${time.range} ${time.zone} on ${time.day}. The time becomes free again.`}
        </p>
        <fetcher.Form method="post" className="mt-4 space-y-4">
          <input type="hidden" name="intent" value="cancel" />
          <input type="hidden" name="bookingId" value={booking.id} />
          {/* Errors only: the success notice shows on the page, once it is re-read. */}
          <FormMessage
            result={
              fetcher.data && 'error' in fetcher.data ? fetcher.data : undefined
            }
          />
          <div className="flex flex-wrap gap-3">
            <DialogClose render={<SecondaryButton type="button" autoFocus />}>
              Keep booking
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={cancelling}>
              {cancelling ? 'Cancelling…' : 'Cancel booking'}
            </Button>
          </div>
        </fetcher.Form>
      </Modal>
    );
  }

  return (
    <Modal title="Booking details" onClose={onClose}>
      <p className="mt-3 font-medium">
        {`${time.shortDay}, ${time.range} ${time.zone}`}
      </p>
      <p className="mt-1">{booking.customerName}</p>
      <CustomerContact booking={booking} />
      <p className="text-muted-foreground mt-1 flex items-center gap-2 text-sm">
        {service?.name ?? 'Unknown service'}
        {booking.source === 'public' && <Badge>Online</Badge>}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <DialogClose render={<SecondaryButton type="button" />}>
          Close
        </DialogClose>
        <Button
          type="button"
          variant="destructive"
          onClick={() => setConfirming(true)}
        >
          Cancel booking
        </Button>
      </div>
    </Modal>
  );
}
