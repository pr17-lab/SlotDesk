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

// The field for the booking page's address, to turn the page on or to change
// the address. Without `onClose` there is no Cancel button.
export function BookingAddressForm({
  fetcher,
  intent,
  defaultAddress,
  submitLabel,
  hint,
  onClose,
}: {
  fetcher: OrgFetcher;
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
function EditAddress({ slug, fetcher }: { slug: string; fetcher: OrgFetcher }) {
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
        intent="booking-address"
        defaultAddress={slug}
        submitLabel="Save address"
        hint="3 to 40 letters, digits or hyphens. Changing it breaks links you have shared."
        onClose={edit.close}
      />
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
                <EditAddress key={slug} slug={slug} fetcher={fetcher} />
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
