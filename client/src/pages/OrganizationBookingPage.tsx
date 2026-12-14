import { useState, type ComponentProps } from 'react';
import { useFetcher } from 'react-router';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import type { Org } from '../api';
import {
  CopyButton,
  FormMessage,
  InlineFormButtons,
  Modal,
  Section,
  SecondaryButton,
  SecondaryLink,
  TextField,
  inlineFormStyle,
  useInlineForm,
} from '../ui';
import type { organizationAction } from './Organization';

// The form's fetcher is made by the page that shows the form, so that page
// can also show what the action answered.
export type OrgFetcher = ReturnType<
  typeof useFetcher<typeof organizationAction>
>;

// A first address from the business name: "Northside Clinic" becomes
// "northside-clinic". Empty when the name leaves fewer than 3 characters.
export function suggestAddress(name: string) {
  const address = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return address.length >= 3 ? address : '';
}

// What customers see to reach the business. The phone is required: a page
// that is on needs one, and the server refuses to turn it on without.
function ContactFields({ org }: { org: Org }) {
  return (
    <>
      <p className="font-medium">Shown to your patients</p>
      <TextField
        label="Phone number"
        name="contactPhone"
        type="tel"
        defaultValue={org.contactPhone ?? ''}
        required
        maxLength={20}
        hint="Patients call this number to change or cancel a booking."
      />
      <TextField
        label="Email (optional)"
        name="contactEmail"
        type="email"
        defaultValue={org.contactEmail ?? ''}
        maxLength={254}
      />
    </>
  );
}

// The field for the booking page's address, to turn the page on or to change
// the address. Turning on also asks for the phone and email customers see.
// Without `onClose` there is no Cancel button.
export function BookingAddressForm({
  fetcher,
  org,
  intent,
  defaultAddress,
  submitLabel,
  hint,
  onClose,
  onSubmit,
}: {
  fetcher: OrgFetcher;
  org: Org;
  intent: 'booking-on' | 'booking-address';
  defaultAddress: string;
  submitLabel: string;
  hint: string;
  onClose?: () => void;
  onSubmit?: ComponentProps<'form'>['onSubmit'];
}) {
  return (
    <fetcher.Form method="post" className="space-y-4" onSubmit={onSubmit}>
      <input type="hidden" name="intent" value={intent} />
      <TextField
        label="Booking page address"
        prefixText="/book/"
        name="bookingSlug"
        defaultValue={defaultAddress}
        required
        maxLength={40}
        hint={hint}
      />
      {intent === 'booking-on' && <ContactFields org={org} />}
      <InlineFormButtons
        submitLabel={submitLabel}
        saving={fetcher.state !== 'idle'}
        saved={Boolean(fetcher.data && 'notice' in fetcher.data)}
        onClose={onClose}
      />
    </fetcher.Form>
  );
}

// "Edit address" opens the form under the buttons. The page gives this a new
// key when the address changes, so a saved address closes it. A new address is
// not sent from here: `onChange` asks the owner first.
function EditAddress({
  org,
  slug,
  fetcher,
  onChange,
}: {
  org: Org;
  slug: string;
  fetcher: OrgFetcher;
  onChange: (newSlug: string) => void;
}) {
  const edit = useInlineForm();
  if (!edit.isOpen) {
    return (
      <SecondaryButton type="button" onClick={edit.open}>
        Edit address
      </SecondaryButton>
    );
  }
  return (
    // w-full keeps the form on its own line; the card inside is capped.
    <div className="w-full">
      <div className={`${inlineFormStyle} max-w-2xl`}>
        <BookingAddressForm
          fetcher={fetcher}
          org={org}
          intent="booking-address"
          defaultAddress={slug}
          submitLabel="Save address"
          hint="3 to 40 letters, digits or hyphens. Changing it breaks links you have shared."
          onClose={edit.close}
          onSubmit={(event) => {
            // Trimmed and lowercased, the way the server saves it.
            const typed = String(
              new FormData(event.currentTarget).get('bookingSlug'),
            )
              .trim()
              .toLowerCase();
            if (typed === slug) return;
            // Stops React Router from sending the form.
            event.preventDefault();
            onChange(typed);
          }}
        />
      </div>
    </div>
  );
}

// A change that is only sent once the owner confirms it. `newSlug` null turns
// the page off. The safe choice has the focus.
function ConfirmChange({
  fetcher,
  oldAddress,
  newAddress,
  newSlug,
  onClose,
}: {
  fetcher: OrgFetcher;
  oldAddress: string;
  newAddress: string;
  newSlug: string | null;
  onClose: () => void;
}) {
  const off = newSlug === null;
  const saving = fetcher.state !== 'idle';
  const error =
    fetcher.data && 'error' in fetcher.data ? fetcher.data : undefined;

  return (
    <Modal
      title={off ? 'Turn off the booking page?' : 'Change the address?'}
      onClose={onClose}
    >
      <p className="mt-2 wrap-break-word">
        {off
          ? `Patients can't book online, and ${oldAddress} stops working. Another clinic could take this address. Bookings already made stay, and their cancel links keep working.`
          : `${oldAddress} stops working, including links you have shared. Patients will book at ${newAddress}. Cancel links keep working.`}
      </p>
      <fetcher.Form method="post" className="mt-4 space-y-4">
        <input
          type="hidden"
          name="intent"
          value={off ? 'booking-off' : 'booking-address'}
        />
        {!off && <input type="hidden" name="bookingSlug" value={newSlug} />}
        <FormMessage result={error} />
        <div className="flex flex-wrap gap-3">
          <DialogClose
            render={
              <SecondaryButton type="button" className="h-11 px-4" autoFocus />
            }
          >
            {off ? 'Keep it on' : 'Keep old address'}
          </DialogClose>
          <Button
            type="submit"
            variant={off ? 'destructive' : 'default'}
            className="h-11 px-4"
            disabled={saving}
          >
            {saving ? 'Saving…' : off ? 'Turn off' : 'Change address'}
          </Button>
        </div>
      </fetcher.Form>
    </Modal>
  );
}

// What customers are shown, while the page is on. The owner's "Edit contact
// details" swaps the text for the form. The page gives this a new key when the
// details change, so saving closes the form. A page that was turned on before
// phones existed has no phone: the owner is asked for one.
function ContactDetails({
  org,
  isOwner,
  fetcher,
}: {
  org: Org;
  isOwner: boolean;
  fetcher: OrgFetcher;
}) {
  const edit = useInlineForm();
  if (edit.isOpen) {
    return (
      <div className={`${inlineFormStyle} max-w-2xl`}>
        <fetcher.Form method="post" className="space-y-4">
          <input type="hidden" name="intent" value="contact-details" />
          <ContactFields org={org} />
          <InlineFormButtons
            submitLabel="Save contact details"
            saving={fetcher.state !== 'idle'}
            saved={Boolean(fetcher.data && 'notice' in fetcher.data)}
            onClose={edit.close}
          />
        </fetcher.Form>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-sm">Shown to your patients</p>
      {org.contactPhone ? (
        <p>{`Phone: ${org.contactPhone}`}</p>
      ) : (
        <p>
          {isOwner
            ? 'No phone number yet. Patients are told this clinic has not added one.'
            : 'No phone number yet.'}
        </p>
      )}
      {org.contactEmail && <p>{`Email: ${org.contactEmail}`}</p>}
      {isOwner && (
        <SecondaryButton type="button" onClick={edit.open}>
          {org.contactPhone ? 'Edit contact details' : 'Add a phone number'}
        </SecondaryButton>
      )}
    </div>
  );
}

// The customer booking page: while it is on, its real address with the part
// the owner chose marked; while it is off, a quiet box to turn it on. Staff
// see the address while it is on and nothing while it is off.
export function BookingPage({ org, isOwner }: { org: Org; isOwner: boolean }) {
  const fetcher = useFetcher<typeof organizationAction>({
    key: 'booking-page',
  });
  const slug = org.bookingSlug;
  const address = `${window.location.origin}/book/`;
  const idle = fetcher.state === 'idle';

  // The change being asked about: a new address, or null to turn the page off.
  const [asking, setAsking] = useState<{ newSlug: string | null } | null>(null);
  // Saved, so the dialog is done with. Forgotten here, or the next save would
  // bring it back.
  if (asking && idle && fetcher.data && 'notice' in fetcher.data) {
    setAsking(null);
  }
  // Resetting drops what the last save answered, so a dialog opens clean and
  // its error does not stay on the page after it closes.
  function ask(newSlug: string | null) {
    fetcher.reset();
    setAsking({ newSlug });
  }
  function stopAsking() {
    if (idle) fetcher.reset();
    setAsking(null);
  }

  return (
    <Section title="Booking page">
      {slug ? (
        <div className="mt-4 space-y-4">
          <div>
            <p className="text-muted-foreground text-sm">Patients book at</p>
            <p className="break-all">
              {address}
              <mark className="bg-accent text-primary rounded px-1 font-medium">
                {slug}
              </mark>
            </p>
          </div>
          <ContactDetails
            key={`${org.contactPhone}|${org.contactEmail}`}
            org={org}
            isOwner={isOwner}
            fetcher={fetcher}
          />
          <div className="flex flex-wrap gap-3">
            <CopyButton text={address + slug} />
            <SecondaryLink
              to={`/book/${slug}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open page
            </SecondaryLink>
            {isOwner && (
              <>
                <EditAddress
                  key={slug}
                  org={org}
                  slug={slug}
                  fetcher={fetcher}
                  onChange={ask}
                />
                <SecondaryButton
                  type="button"
                  disabled={!idle}
                  onClick={() => ask(null)}
                >
                  Turn off
                </SecondaryButton>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-card border-border mt-4 space-y-4 rounded-xl border p-4">
          <p>Your booking page is off. Patients can&apos;t book online.</p>
          <BookingAddressForm
            fetcher={fetcher}
            org={org}
            intent="booking-on"
            defaultAddress={suggestAddress(org.name)}
            submitLabel="Turn on"
            hint="3 to 40 letters, digits or hyphens."
          />
        </div>
      )}
      {/* Shown once the page has reloaded. It takes the focus, because the
          button that was pressed is usually gone by then. While a dialog is
          open, the dialog shows the error. */}
      <FormMessage result={idle && !asking ? fetcher.data : null} focus />
      {asking && slug && (
        <ConfirmChange
          fetcher={fetcher}
          oldAddress={address + slug}
          newAddress={address + asking.newSlug}
          newSlug={asking.newSlug}
          onClose={stopAsking}
        />
      )}
    </Section>
  );
}
