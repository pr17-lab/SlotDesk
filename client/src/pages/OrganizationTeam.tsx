import { useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import type { Invitation, Member } from '../api';
import { expiresIn } from '../time';
import {
  AddButton,
  CopyButton,
  FormMessage,
  InlineFormButtons,
  Modal,
  RoleBadge,
  SecondaryButton,
  Section,
  TextField,
  inlineFormStyle,
  useInlineForm,
  useResetOnSuccess,
} from '../ui';
import type { organizationAction } from './Organization';

function MemberRow({
  member,
  onRemove,
}: {
  member: Member;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="font-medium">{member.name}</p>
        <p className="text-muted-foreground text-sm break-all">
          {member.email}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <RoleBadge role={member.role} />
        {member.role === 'staff' && (
          <SecondaryButton
            small
            type="button"
            aria-label={`Remove ${member.name}`}
            onClick={onRemove}
          >
            Remove
          </SecondaryButton>
        )}
      </div>
    </li>
  );
}

// A waiting invite, with a new link or a cancel. Two invites may have the
// same label, so every button names its row and the page tells them apart by
// id, never by label.
function InviteRow({
  invitation,
  now,
  onNewLink,
  busy,
}: {
  invitation: Invitation;
  now: number;
  onNewLink: () => void;
  busy: boolean;
}) {
  const cancel = useFetcher<typeof organizationAction>();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="font-medium">{invitation.label}</p>
        <p className="text-muted-foreground text-sm">
          {`Invite not accepted yet · ${expiresIn(invitation.expiresAt, now)}`}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <SecondaryButton
          small
          type="button"
          aria-label={`New link for ${invitation.label}`}
          disabled={busy}
          onClick={onNewLink}
        >
          New link
        </SecondaryButton>
        <cancel.Form method="post">
          <input type="hidden" name="intent" value="cancel-invite" />
          <input type="hidden" name="id" value={invitation.id} />
          <SecondaryButton
            small
            type="submit"
            aria-label={`Cancel invite for ${invitation.label}`}
            disabled={cancel.state !== 'idle'}
          >
            Cancel invite
          </SecondaryButton>
        </cancel.Form>
      </div>
    </li>
  );
}

// Owner only: the people in the business and the invites still waiting, in
// one list. Invite links are made here and shown once.
export function Team({
  members,
  invitations,
  now,
}: {
  members: Member[];
  invitations: Invitation[];
  now: number;
}) {
  // One fetcher for making a link and for a new link, since both show the
  // link they made.
  const invite = useFetcher<typeof organizationAction>();
  const inviteForm = useInlineForm();
  const form = useRef<HTMLFormElement>(null);
  useResetOnSuccess(invite.data, form);
  const busy = invite.state !== 'idle';
  const token =
    invite.data && 'token' in invite.data ? invite.data.token : undefined;
  const warning =
    invite.data && 'warning' in invite.data ? invite.data.warning : undefined;
  const link = token && `${window.location.origin}/invite#${token}`;

  // A new fetcher for each removal, so the dialog opens clean every time.
  const [chosen, setChosen] = useState<Member | null>(null);
  const [attempt, setAttempt] = useState(0);
  const remove = useFetcher<typeof organizationAction>({
    key: `remove-${attempt}`,
  });
  const removed = remove.data && 'notice' in remove.data;

  return (
    <Section title="Team">
      <p className="text-muted-foreground mt-2">
        People who can sign in and manage bookings, like your receptionist. To
        take bookings for a doctor, add them under Today instead.
      </p>
      <ul className="divide-border mt-4 divide-y">
        {members.map((member) => (
          <MemberRow
            key={member.userId}
            member={member}
            onRemove={() => {
              setChosen(member);
              setAttempt(attempt + 1);
            }}
          />
        ))}
        {invitations.map((invitation) => (
          <InviteRow
            key={invitation.id}
            invitation={invitation}
            now={now}
            busy={busy}
            onNewLink={() =>
              invite.submit(
                {
                  intent: 'renew-invite',
                  id: invitation.id,
                  label: invitation.label,
                },
                { method: 'post' },
              )
            }
          />
        ))}
      </ul>

      {removed && chosen && (
        <FormMessage result={{ notice: `${chosen.name} was removed` }} focus />
      )}

      <div className="mt-3">
        {inviteForm.isOpen ? (
          <invite.Form
            method="post"
            ref={form}
            className={`${inlineFormStyle} max-w-2xl`}
          >
            <input type="hidden" name="intent" value="invite" />
            <TextField
              label="Who is it for?"
              name="label"
              required
              maxLength={100}
              hint="Only you see this, to tell your links apart"
            />
            <InlineFormButtons
              submitLabel="Create invite link"
              saving={busy}
              saved={Boolean(token)}
              onClose={inviteForm.close}
            />
          </invite.Form>
        ) : (
          <AddButton onClick={inviteForm.open}>Invite someone</AddButton>
        )}
      </div>

      {link ? (
        <div className="mt-4 space-y-3">
          <TextField
            label="Invite link"
            value={link}
            readOnly
            onFocus={(event) => event.target.select()}
          />
          <p className="text-muted-foreground text-sm">
            Send this link to them yourself. It works once, for 7 days. You
            won&apos;t see it again.
          </p>
          {warning && (
            <p role="alert" className="text-destructive text-sm">
              {warning}
            </p>
          )}
          <CopyButton key={link} text={link} />
        </div>
      ) : (
        <FormMessage result={invite.data} />
      )}

      {chosen && !removed && (
        <Modal title={`Remove ${chosen.name}?`} onClose={() => setChosen(null)}>
          <p className="mt-2">
            {`${chosen.email} loses access to this clinic at once. You can invite them again later.`}
          </p>
          <remove.Form method="post" className="mt-4 space-y-4">
            <input type="hidden" name="intent" value="remove-member" />
            <input type="hidden" name="userId" value={chosen.userId} />
            <FormMessage result={remove.data} />
            <div className="flex flex-wrap gap-3">
              <DialogClose render={<SecondaryButton type="button" />}>
                Keep
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={remove.state !== 'idle'}
              >
                {remove.state !== 'idle' ? 'Removing…' : 'Remove'}
              </Button>
            </div>
          </remove.Form>
        </Modal>
      )}
    </Section>
  );
}
