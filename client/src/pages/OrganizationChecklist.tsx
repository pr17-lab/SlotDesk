import type { ComponentProps, ReactNode } from 'react';
import { Link, useFetcher } from 'react-router';
import { Button, buttonVariants } from '@/components/ui/button';
import type { Org, Service } from '../api';
import {
  FormMessage,
  SecondaryButton,
  SecondaryLink,
  inlineFormStyle,
  useInlineForm,
} from '../ui';
import { BookingAddressForm, suggestAddress } from './OrganizationBookingPage';
import { ServiceForm } from './OrganizationServices';
import { AddRoomForm } from './OrganizationToday';
import type { organizationAction, Room } from './Organization';

// One numbered step. A done step shows a tick instead of its number.
function Step({
  number,
  done,
  children,
}: {
  number: number;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-medium ${done ? 'bg-primary text-primary-foreground' : 'border-primary text-primary border'}`}
      >
        {done ? '✓' : number}
      </span>
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </li>
  );
}

// The step's button: solid when it is the next step, outline otherwise. Only
// one button on the page is solid.
function StepButton({
  solid,
  ...props
}: { solid: boolean } & ComponentProps<typeof Button>) {
  return solid ? (
    <Button type="button" {...props} />
  ) : (
    <SecondaryButton type="button" {...props} />
  );
}

// The link to a room's page, solid or outline like a step button.
function HoursLink({
  solid,
  to,
  children,
}: {
  solid: boolean;
  to: string;
  children: string;
}) {
  return solid ? (
    <Link to={to} className={buttonVariants()}>
      {children}
    </Link>
  ) : (
    <SecondaryLink to={to}>{children}</SecondaryLink>
  );
}

// The title of a step that is done.
function DoneTitle({ children }: { children: string }) {
  return (
    <p className="text-muted-foreground">
      <span className="sr-only">Done: </span>
      {children}
    </p>
  );
}

// Shown to the owner until the business has a room with hours and a service.
// Each step opens its form right here. A tinted box: the only one on the page.
export function Checklist({
  org,
  rooms,
  services,
}: {
  org: Org;
  rooms: Room[];
  services: Service[];
}) {
  const roomForm = useInlineForm();
  const serviceForm = useInlineForm();
  const bookingForm = useInlineForm();
  const booking = useFetcher<typeof organizationAction>({
    key: 'checklist-booking',
  });

  const withoutHours = rooms.filter((room) => room.windows.length === 0);
  const [firstWithoutHours] = withoutHours;
  const hasRooms = rooms.length > 0;
  const hoursSet = hasRooms && withoutHours.length === 0;
  const hasServices = services.length > 0;
  // The first of steps 1 to 3 that is not done is the next one.
  const next = !hasRooms ? 1 : !hoursSet ? 2 : !hasServices ? 3 : 0;

  return (
    <section
      aria-labelledby="checklist-title"
      className="bg-accent border-primary/20 mt-8 rounded-xl border p-4 sm:p-6"
    >
      <h2 id="checklist-title" className="text-xl font-semibold">
        Set up your business
      </h2>
      <ol className="mt-4 space-y-5">
        <Step number={1} done={hasRooms}>
          {hasRooms ? (
            <DoneTitle>Add a room or staff member</DoneTitle>
          ) : (
            !roomForm.isOpen && (
              <StepButton solid={next === 1} onClick={roomForm.open}>
                Add a room or staff member
              </StepButton>
            )
          )}
          {roomForm.isOpen && <AddRoomForm onClose={roomForm.close} />}
        </Step>

        <Step number={2} done={hoursSet}>
          {hoursSet ? (
            <DoneTitle>Set working hours</DoneTitle>
          ) : (
            <>
              {firstWithoutHours ? (
                <HoursLink
                  solid={next === 2}
                  to={`/orgs/${org.id}/resources/${firstWithoutHours.id}`}
                >
                  {`Set hours for ${firstWithoutHours.name}`}
                </HoursLink>
              ) : (
                <p>Set working hours</p>
              )}
              <p className="text-muted-foreground text-sm">
                Working hours are set on each room&apos;s page.
              </p>
              {rooms.length > 1 && (
                <p className="text-muted-foreground text-sm">
                  {`${withoutHours.length} of ${rooms.length} still ${withoutHours.length === 1 ? 'needs' : 'need'} them`}
                </p>
              )}
            </>
          )}
        </Step>

        <Step number={3} done={hasServices}>
          {hasServices ? (
            <DoneTitle>Add a service</DoneTitle>
          ) : (
            !serviceForm.isOpen && (
              <StepButton solid={next === 3} onClick={serviceForm.open}>
                Add a service
              </StepButton>
            )
          )}
          {serviceForm.isOpen && <ServiceForm onClose={serviceForm.close} />}
        </Step>

        <Step number={4} done={Boolean(org.bookingSlug)}>
          {org.bookingSlug ? (
            <DoneTitle>Turn on your booking page</DoneTitle>
          ) : (
            !bookingForm.isOpen && (
              <div className="flex flex-wrap items-center gap-3">
                <StepButton solid={false} onClick={bookingForm.open}>
                  Turn on your booking page
                </StepButton>
                <span className="text-muted-foreground text-sm">Optional</span>
              </div>
            )
          )}
          {bookingForm.isOpen && (
            <div className={inlineFormStyle}>
              <BookingAddressForm
                fetcher={booking}
                org={org}
                intent="booking-on"
                defaultAddress={suggestAddress(org.name)}
                submitLabel="Turn on"
                hint="3 to 40 letters, digits or hyphens."
                onClose={bookingForm.close}
              />
              <FormMessage result={booking.data} />
            </div>
          )}
        </Step>
      </ol>
    </section>
  );
}
