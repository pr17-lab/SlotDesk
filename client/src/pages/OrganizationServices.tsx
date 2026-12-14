import { useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import type { Service } from '../api';
import { durationLabel } from '../time';
import { Button } from '@/components/ui/button';
import {
  AddButton,
  FormMessage,
  InlineFormButtons,
  Section,
  TextField,
  inlineFormStyle,
  useInlineForm,
  useResetOnSuccess,
} from '../ui';
import type { organizationAction } from './Organization';

const CHIPS = [15, 30, 45, 60, 90];

// The chip that starts picked: the service's own length if it is on a chip,
// otherwise Other.
function startChip(minutes: number) {
  return CHIPS.includes(minutes) ? String(minutes) : 'other';
}

// Tap-to-pick lengths. Radio buttons, so the keyboard and screen readers work.
function LengthChips({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">Length</legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {[...CHIPS.map(String), 'other'].map((option) => (
          <label
            key={option}
            className="border-input has-checked:bg-accent has-checked:border-primary has-checked:text-primary has-focus-visible:outline-primary cursor-pointer rounded-lg border px-3 py-1.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input
              type="radio"
              name="length"
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              className="sr-only"
            />
            {option === 'other' ? 'Other' : `${option} min`}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Adds a service, or with `service` edits it with the form filled in. An add
// form stays open after a save. The edit form's own fetcher is found by
// `fetcherKey`, so the row can tell when it was saved.
export function ServiceForm({
  service,
  fetcherKey,
  onClose,
}: {
  service?: Service;
  fetcherKey?: string;
  onClose: () => void;
}) {
  const fetcher = useFetcher<typeof organizationAction>({ key: fetcherKey });
  const form = useRef<HTMLFormElement>(null);
  useResetOnSuccess(fetcher.data, form);
  const first = startChip(service?.durationMinutes ?? 30);
  const [length, setLength] = useState(first);
  const saved = Boolean(fetcher.data && 'notice' in fetcher.data);

  return (
    <fetcher.Form
      method="post"
      ref={form}
      // Reset puts the fields back, so the chip goes back too.
      onReset={() => setLength(first)}
      className={`${inlineFormStyle} max-w-2xl`}
    >
      <input
        type="hidden"
        name="intent"
        value={service ? 'edit-service' : 'add-service'}
      />
      {service && <input type="hidden" name="id" value={service.id} />}
      <TextField
        label="Name"
        name="name"
        defaultValue={service?.name}
        required
        maxLength={100}
      />
      <LengthChips value={length} onChange={setLength} />
      {length === 'other' && (
        // No min, max or step: the browser's own check would hide ours.
        <TextField
          label="Minutes"
          name="otherMinutes"
          inputMode="numeric"
          defaultValue={service ? String(service.durationMinutes) : ''}
          required
          hint="5 to 480, in steps of 5"
        />
      )}
      <InlineFormButtons
        submitLabel={service ? 'Save' : 'Add service'}
        saving={fetcher.state !== 'idle'}
        saved={saved}
        onClose={onClose}
      />
      <FormMessage result={fetcher.data} />
    </fetcher.Form>
  );
}

// One line of the price list: the name, a dotted line, then the length.
function ServiceRow({
  service,
  isOwner,
}: {
  service: Service;
  isOwner: boolean;
}) {
  const [editing, setEditing] = useState(false);
  // A new fetcher for each opening, so the form never starts with an old result.
  const [attempt, setAttempt] = useState(0);
  const key = `edit-service-${service.id}-${attempt}`;
  const fetcher = useFetcher<typeof organizationAction>({ key });
  const saved = Boolean(fetcher.data && 'notice' in fetcher.data);

  if (editing && !saved) {
    return (
      <li className="py-2">
        <ServiceForm
          service={service}
          fetcherKey={key}
          onClose={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="flex items-baseline gap-2 py-2">
      <span className="font-medium">{service.name}</span>
      <span
        aria-hidden="true"
        className="border-border min-w-6 flex-1 border-b-2 border-dotted"
      />
      <span className="text-muted-foreground">
        {durationLabel(service.durationMinutes)}
      </span>
      {isOwner && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Edit ${service.name}`}
          onClick={() => {
            setAttempt(attempt + 1);
            setEditing(true);
          }}
        >
          Edit
        </Button>
      )}
    </li>
  );
}

export function Services({
  services,
  isOwner,
}: {
  services: Service[];
  isOwner: boolean;
}) {
  const add = useInlineForm();

  return (
    <Section title="Services">
      {services.length === 0 ? (
        <p className="text-muted-foreground mt-4">No services yet.</p>
      ) : (
        <ul className="mt-4">
          {services.map((service) => (
            <ServiceRow key={service.id} service={service} isOwner={isOwner} />
          ))}
        </ul>
      )}
      {isOwner && (
        <div className="mt-3">
          {add.isOpen ? (
            <ServiceForm onClose={add.close} />
          ) : (
            <AddButton onClick={add.open}>Add a service</AddButton>
          )}
        </div>
      )}
    </Section>
  );
}
