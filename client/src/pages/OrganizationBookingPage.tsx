import { useFetcher } from 'react-router';
import type { Org } from '../api';
import {
  CopyButton,
  FormMessage,
  InlineFormButtons,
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
      <p className="font-medium">Shown to your customers</p>
      <TextField
        label="Phone number"
        name="contactPhone"
        type="tel"
        defaultValue={org.contactPhone ?? ''}
        required
        maxLength={20}
        hint="Customers call this number to change or cancel a booking."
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
}: {
  fetcher: OrgFetcher;
  org: Org;
  intent: 'booking-on' | 'booking-address';
  defaultAddress: string;
  submitLabel: string;
  hint: string;
  onClose?: () => void;
}) {
  return (
    <fetcher.Form method="post" className="space-y-4">
      <input type="hidden" name="intent" value={intent} />
      <TextField
        label="Booking page address"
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
// key when the address changes, so a saved address closes it.
function EditAddress({
  org,
  slug,
  fetcher,
}: {
  org: Org;
  slug: string;
  fetcher: OrgFetcher;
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
    <div className={`${inlineFormStyle} w-full`}>
      <BookingAddressForm
        fetcher={fetcher}
        org={org}
        intent="booking-address"
        defaultAddress={slug}
        submitLabel="Save address"
        hint="3 to 40 letters, digits or hyphens. Changing it breaks links you have shared."
        onClose={edit.close}
      />
    </div>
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
      <div className={inlineFormStyle}>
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
      <p className="text-muted-foreground text-sm">Shown to your customers</p>
      {org.contactPhone ? (
        <p>{`Phone: ${org.contactPhone}`}</p>
      ) : (
        <p>
          {isOwner
            ? 'No phone number yet. Customers are told this business has not added one.'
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

  return (
    <Section title="Booking page">
      {slug ? (
        <div className="mt-4 space-y-4">
          <div>
            <p className="text-muted-foreground text-sm">Customers book at</p>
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
                />
                <fetcher.Form method="post">
                  <input type="hidden" name="intent" value="booking-off" />
                  <SecondaryButton
                    type="submit"
                    disabled={fetcher.state !== 'idle'}
                  >
                    Turn off
                  </SecondaryButton>
                </fetcher.Form>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-card border-border mt-4 space-y-4 rounded-xl border p-4">
          <p>Your booking page is off. Customers can&apos;t book online.</p>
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
      <FormMessage result={fetcher.data} />
    </Section>
  );
}
