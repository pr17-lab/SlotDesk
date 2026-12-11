import { useState } from 'react';
import type { useFetcher } from 'react-router';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import type { Service } from '../api';
import { FormMessage, Modal, SecondaryButton, TextField } from '../ui';
import type { organizationAction, Room } from './Organization';
import { PatientWarning, usePatientWarning } from './PatientWarning';

// A patient at the desk with no appointment. The server picks the earliest
// free time and marks them arrived, in one request. The page owns the
// fetcher, so it can show the notice once the list has been read again.
export function WalkInDialog({
  orgId,
  room,
  services,
  fetcher,
  onClose,
}: {
  orgId: string;
  room: Room;
  services: Service[];
  fetcher: ReturnType<typeof useFetcher<typeof organizationAction>>;
  onClose: () => void;
}) {
  const booking = fetcher.state !== 'idle';
  // What staff have typed in the phone box, to look the number up.
  const [phone, setPhone] = useState('');
  const patient = usePatientWarning(orgId, phone);
  const [only] = services;

  return (
    <Modal title={`Walk-in for ${room.name}`} onClose={onClose}>
      <p className="text-muted-foreground mt-1 text-sm">
        Books the earliest free time in the next 2 hours and marks the patient
        as arrived.
      </p>
      <fetcher.Form method="post" className="mt-4 space-y-4">
        <input type="hidden" name="intent" value="walk-in" />
        <input type="hidden" name="resourceId" value={room.id} />
        <input type="hidden" name="doctorName" value={room.name} />
        <input type="hidden" name="timeZone" value={room.timeZone} />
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
        <div>
          <Label htmlFor="walk-in-service">Service</Label>
          <NativeSelect
            id="walk-in-service"
            name="serviceId"
            required
            defaultValue={services.length === 1 ? only?.id : ''}
            className="mt-1 w-full sm:w-fit"
          >
            {services.length > 1 && (
              <NativeSelectOption value="" disabled>
                Choose a service
              </NativeSelectOption>
            )}
            {services.map((service) => (
              <NativeSelectOption key={service.id} value={service.id}>
                {`${service.name} · ${service.durationMinutes} min`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {/* Errors only: the success notice shows on the page, once it is re-read. */}
        <FormMessage
          result={
            fetcher.data && 'error' in fetcher.data ? fetcher.data : undefined
          }
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={booking}>
            {booking ? 'Booking…' : 'Book walk-in'}
          </Button>
          <DialogClose render={<SecondaryButton type="button" />}>
            Close
          </DialogClose>
        </div>
      </fetcher.Form>
    </Modal>
  );
}
