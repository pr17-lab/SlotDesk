import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'react-router';
import { CalendarCheck, type LucideIcon } from 'lucide-react';
import type { Org } from './api';
import { Badge as ShadcnBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

// One focus look for every link, button and field.
export const focusStyle =
  'focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2';

// Hidden until a keyboard user reaches it. It moves focus in a click handler,
// not through the address: a #main would wipe the token that the Manage and
// Invite pages keep in the hash.
export function SkipLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={`#${to}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(to)?.focus();
      }}
      className={cn(
        'sr-only focus:not-sr-only',
        'bg-card text-primary rounded-lg text-sm font-medium focus:px-3 focus:py-2',
        focusStyle,
        className,
      )}
    >
      {children}
    </a>
  );
}

type TextFieldProps = ComponentProps<'input'> & {
  label: string;
  hint?: string;
  // Fixed text shown inside the field, before what is typed.
  prefixText?: string;
};

export function TextField({
  label,
  hint,
  prefixText,
  ...inputProps
}: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const props = {
    id,
    'aria-describedby': hint ? hintId : undefined,
    ...inputProps,
  };

  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      {prefixText ? (
        <InputGroup className="mt-1">
          {/* Hidden from screen readers: the label and hint say what this is. */}
          <InputGroupAddon aria-hidden="true">{prefixText}</InputGroupAddon>
          <InputGroupInput {...props} />
        </InputGroup>
      ) : (
        <Input className="mt-1" {...props} />
      )}
      {hint && (
        <p id={hintId} className="text-muted-foreground mt-1 text-sm">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Card({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section
      aria-labelledby={id}
      className="bg-card border-border shadow-card rounded-xl border p-4 sm:p-6"
    >
      <h2 id={id} className="flex items-center gap-2 text-lg font-semibold">
        {Icon && <Icon aria-hidden="true" className="text-primary size-5" />}
        {title}
      </h2>
      {children}
    </section>
  );
}

// The app's mark: a calendar tick on the brand green.
export function LogoMark({ large = false }: { large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`bg-primary text-primary-foreground inline-flex items-center justify-center rounded-lg ${large ? 'size-12' : 'size-8'}`}
    >
      <CalendarCheck className={large ? 'size-6' : 'size-5'} />
    </span>
  );
}

// Sign-in and sign-up: one centred card under a line on what SlotDesk is for.
export function AuthCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-sm">
      <div className="flex flex-col items-center text-center">
        <LogoMark large />
        <p className="font-heading mt-4 text-xl font-semibold text-balance">
          Booking slots for small clinics and studios
        </p>
        <p className="text-muted-foreground mt-1 text-sm">
          Set your hours once. Book and cancel in two clicks.
        </p>
      </div>
      <section className="bg-card border-border shadow-card mt-8 rounded-xl border p-6">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {children}
      </section>
    </div>
  );
}

const badgeTones = {
  neutral: 'border-border bg-background text-muted-foreground',
  accent: 'border-primary/30 bg-primary/10 text-primary',
};

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: keyof typeof badgeTones;
}) {
  return (
    <ShadcnBadge variant="outline" className={badgeTones[tone]}>
      {children}
    </ShadcnBadge>
  );
}

export function RoleBadge({ role }: { role: Org['role'] }) {
  return <Badge>{role === 'owner' ? 'Owner' : 'Staff'}</Badge>;
}

// One row of a list inside a card. With `to` the name is a link, and the
// link's click area covers the whole row.
export function ListRow({
  to,
  name,
  detail,
}: {
  to?: string;
  name: string;
  detail: ReactNode;
}) {
  return (
    <li className="hover:bg-background relative -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors">
      {to ? (
        <Link
          to={to}
          className={`text-primary rounded-lg font-medium after:absolute after:inset-0 hover:underline ${focusStyle}`}
        >
          {name}
        </Link>
      ) : (
        <span className="font-medium">{name}</span>
      )}
      <span className="text-muted-foreground flex items-center gap-2 text-sm">
        {detail}
        {to && <span aria-hidden="true">›</span>}
      </span>
    </li>
  );
}

// A dialog with a dimmed page behind it. A close (Escape, the backdrop, a
// DialogClose button) finishes first; only then does the parent unmount it.
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  // Opened without a trigger, so focus goes back to what had it before. The
  // cast is because activeElement is typed as a plain Element.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  // Removed while still open means the action worked and the page moves the
  // focus itself, usually to a note. Returning false keeps Base UI from
  // pulling it back to an opener that is about to disappear.

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => !isOpen && onClose()}
    >
      <DialogContent
        showCloseButton={false}
        finalFocus={() => (open ? false : opener)}
        className="block"
      >
        <DialogTitle className="text-lg leading-snug font-semibold">
          {title}
        </DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

// The outline button with our darker input border, so it stands out on a white card.
// `small` is the compact size used in rows and toolbars.
const secondarySize = (small: boolean) => (small ? 'sm' : 'default');

export function SecondaryButton({
  className,
  small = false,
  ...props
}: ComponentProps<typeof Button> & { small?: boolean }) {
  return (
    <Button
      variant="outline"
      size={secondarySize(small)}
      className={cn('border-input', className)}
      {...props}
    />
  );
}

// Copies a link, with the link also shown in a field beside it, so it can
// still be copied by hand if the browser refuses.
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      {/* A changed button label isn't reliably read out; this is. It is always
          there, and before the button so spacing around the button is kept. */}
      <span role="status" className="sr-only">
        {copied ? 'Link copied' : ''}
      </span>
      <SecondaryButton
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          } catch {
            // The field can still be copied by hand.
          }
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </SecondaryButton>
    </>
  );
}

export function SecondaryLink({
  className,
  small = false,
  ...props
}: ComponentProps<typeof Link> & { small?: boolean }) {
  return (
    <Link
      className={cn(
        buttonVariants({ variant: 'outline', size: secondarySize(small) }),
        'border-input',
        className,
      )}
      {...props}
    />
  );
}

export function Breadcrumb({
  items,
}: {
  items: { label: string; to?: string }[];
}) {
  return (
    <nav aria-label="Breadcrumb" className="text-muted-foreground text-sm">
      <ol className="flex flex-wrap items-center gap-x-2">
        {items.map((item, index) => (
          <li key={item.label} className="flex items-center gap-x-2">
            {index > 0 && <span aria-hidden="true">›</span>}
            {item.to ? (
              <Link
                to={item.to}
                className={`rounded-lg hover:underline ${focusStyle}`}
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// What a form's action answered: an error under the form, or a success note.
// With `focus`, the note takes the focus when it appears, for a change that
// removed the button the person had just pressed.
export function FormMessage({
  result,
  focus = false,
}: {
  result: { error?: string; notice?: string } | null | undefined;
  focus?: boolean;
}) {
  const note = useRef<HTMLParagraphElement>(null);
  const notice = result?.notice;
  useEffect(() => {
    if (focus && notice) note.current?.focus();
  }, [focus, notice]);

  if (result?.error) {
    return (
      <p role="alert" className="text-destructive mt-3 text-sm">
        {result.error}
      </p>
    );
  }
  if (result?.notice) {
    return (
      <p
        ref={note}
        role="status"
        tabIndex={focus ? -1 : undefined}
        className={`bg-primary/10 text-primary motion-safe:animate-fade-in mt-3 rounded-lg px-3 py-2 text-sm font-medium ${focus ? focusStyle : ''}`}
      >
        {result.notice}
      </p>
    );
  }
  return null;
}

// A part of a page: a heading, then its content, with a thin line above it.
// A section is not a card; `action` sits beside the heading.
export function Section({
  title,
  action,
  anchor,
  children,
}: {
  title: string;
  action?: ReactNode;
  // An id for a skip link, which also makes the section take focus.
  anchor?: string;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section
      id={anchor}
      tabIndex={anchor ? -1 : undefined}
      aria-labelledby={id}
      className="border-border mt-10 border-t pt-8 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-xl font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

// "+ Add a service": the text button that opens an inline row.
export function AddButton({
  children,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-primary -ml-2"
      {...props}
    >
      <span aria-hidden="true">+</span>
      {children}
    </Button>
  );
}

// Whether an inline row is open. It starts closed.
export function useInlineForm() {
  const [isOpen, setIsOpen] = useState(false);
  return {
    isOpen,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
  };
}

// The box an inline row sits in.
export const inlineFormStyle =
  'border-border bg-card space-y-4 rounded-xl border p-4';

// The buttons at the end of an inline row. The row stays open after a save,
// so the second button reads Done once something was saved. Without `onClose`
// there is no second button, and the form is always on the page, so its submit
// stays outline.
export function InlineFormButtons({
  submitLabel,
  saving,
  saved,
  onClose,
}: {
  submitLabel: string;
  saving: boolean;
  saved: boolean;
  onClose?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-3">
      {onClose ? (
        <Button type="submit" size={secondarySize(false)} disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </Button>
      ) : (
        <SecondaryButton type="submit" disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </SecondaryButton>
      )}
      {onClose && (
        <Button type="button" variant="ghost" onClick={onClose}>
          {saved ? 'Done' : 'Cancel'}
        </Button>
      )}
    </div>
  );
}

// Clears a form's fields once its action reports success.
export function useResetOnSuccess(
  data: { error?: string; notice?: string } | null | undefined,
  form: RefObject<HTMLFormElement | null>,
) {
  useEffect(() => {
    if (data?.notice) form.current?.reset();
  }, [data, form]);
}

// How to reach the business, on every customer page that says to contact it.
// A business whose page was on before phones existed has none; the customer
// is told so instead of being left with nothing.
export function ContactLines({
  phone,
  email,
}: {
  phone: string | null;
  email: string | null;
}) {
  const link = `text-primary underline underline-offset-4 ${focusStyle}`;
  return (
    <div className="space-y-1">
      {phone ? (
        <p>
          {'Phone: '}
          <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={link}>
            {phone}
          </a>
        </p>
      ) : (
        <p>This business hasn&apos;t added a phone number yet.</p>
      )}
      {email && (
        <p>
          {'Email: '}
          <a href={`mailto:${email}`} className={link}>
            {email}
          </a>
        </p>
      )}
    </div>
  );
}
