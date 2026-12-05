import { MailOpen } from 'lucide-react';
import {
  redirect,
  useFetcher,
  useLoaderData,
  type ActionFunctionArgs,
} from 'react-router';
import { Button } from '@/components/ui/button';
import { api, ApiError, errorToData, type Org } from '../api';
import { Page } from '../Page';
import { requireUser } from '../session';
import { browserTimeZone } from '../TimeZonePicker';
import {
  AddButton,
  Card,
  FormMessage,
  InlineFormButtons,
  ListRow,
  RoleBadge,
  SecondaryButton,
  Section,
  TextField,
  inlineFormStyle,
  useInlineForm,
} from '../ui';
import { forgetInviteToken, keptInviteToken } from './Invite';

const GONE =
  'This invite link has expired, was cancelled or was already used. Ask the owner for a new one.';

export async function homeLoader() {
  const user = await requireUser();
  const [orgs, invite] = await Promise.all([api<Org[]>('/orgs'), findInvite()]);
  return { user, orgs, invite };
}

// The invite link this tab opened, if any: who it is from, or 'gone'.
async function findInvite(): Promise<{ orgName: string } | 'gone' | null> {
  const token = keptInviteToken();
  if (!token) return null;
  try {
    return await api<{ orgName: string }>('/invitations/lookup', {
      method: 'POST',
      body: { token },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      forgetInviteToken();
      return 'gone';
    }
    throw error;
  }
}

async function answerInvite(intent: 'accept' | 'decline') {
  const token = keptInviteToken();
  if (!token) return { error: GONE };
  try {
    if (intent === 'decline') {
      await api('/invitations/decline', { method: 'POST', body: { token } });
      forgetInviteToken();
      return null;
    }
    const joined = await api<{ orgId: string }>('/invitations/accept', {
      method: 'POST',
      body: { token },
    });
    forgetInviteToken();
    return redirect(`/orgs/${joined.orgId}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      forgetInviteToken();
      return { error: GONE };
    }
    if (error instanceof ApiError && error.status === 409) {
      forgetInviteToken();
      return { error: "You're already in this business." };
    }
    return errorToData(error);
  }
}

const EXAMPLE_NAME = 'Example Clinic';

// A business to look around in: a new one with a sample room, a 30-minute
// service and weekday hours. If the sample data fails the empty business
// stays, and the message says so.
async function createExample() {
  let org: Org;
  try {
    org = await api<Org>('/orgs', {
      method: 'POST',
      body: { name: EXAMPLE_NAME },
    });
  } catch (error) {
    return errorToData(error);
  }
  try {
    const sample = await api<{ resource: { id: string } }>(
      `/orgs/${org.id}/sample-data`,
      { method: 'POST', body: { timeZone: browserTimeZone() } },
    );
    return redirect(`/orgs/${org.id}/resources/${sample.resource.id}`);
  } catch {
    return {
      error: `${EXAMPLE_NAME} was created, but adding its sample room and service failed. Open it from the list and add them yourself.`,
    };
  }
}

export async function homeAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const intent = form.get('intent');
  if (intent === 'accept' || intent === 'decline') return answerInvite(intent);
  if (intent === 'example') return createExample();
  const name = String(form.get('name')).trim();

  try {
    const org = await api<Org>('/orgs', { method: 'POST', body: { name } });
    return redirect(`/orgs/${org.id}`);
  } catch (error) {
    return errorToData(error);
  }
}

function InviteCard({
  invite,
  email,
}: {
  invite: { orgName: string } | 'gone' | null;
  email: string;
}) {
  const fetcher = useFetcher<typeof homeAction>();
  const busy = fetcher.state !== 'idle';
  const failed =
    fetcher.data && 'error' in fetcher.data ? fetcher.data : undefined;
  if (!invite && !failed) return null;

  return (
    <Card title="Invitation" icon={MailOpen}>
      {failed || invite === 'gone' || !invite ? (
        <p role="alert" className="mt-2">
          {failed?.error ?? GONE}
        </p>
      ) : (
        <>
          <p className="mt-2">
            <strong>{invite.orgName}</strong> invited you to join as staff.
          </p>
          <p className="text-muted-foreground mt-1">{`You're signed in as ${email}.`}</p>
          <fetcher.Form method="post" className="mt-4 flex flex-wrap gap-3">
            <Button type="submit" name="intent" value="accept" disabled={busy}>
              Accept
            </Button>
            <SecondaryButton
              type="submit"
              name="intent"
              value="decline"
              disabled={busy}
            >
              Decline
            </SecondaryButton>
          </fetcher.Form>
        </>
      )}
    </Card>
  );
}

export function Home() {
  const { user, orgs, invite } = useLoaderData<typeof homeLoader>();
  const fetcher = useFetcher<typeof homeAction>();
  const creating = fetcher.state !== 'idle';
  const example = useFetcher<typeof homeAction>({ key: 'example' });
  const first = orgs.length === 0;
  const add = useInlineForm();

  return (
    <Page title="Your businesses">
      <h1 className="text-3xl font-semibold tracking-tight">Your businesses</h1>

      <div className="mt-8 space-y-6">
        <InviteCard invite={invite} email={user.email} />
        {!first && (
          <ul className="divide-border divide-y">
            {orgs.map((org) => (
              <ListRow
                key={org.id}
                to={`/orgs/${org.id}`}
                name={org.name}
                detail={<RoleBadge role={org.role} />}
              />
            ))}
          </ul>
        )}
      </div>

      {first ? (
        <Section title="Create your first business">
          <p className="text-muted-foreground mt-2">
            Add the business you take bookings for, or look around with an
            example first.
          </p>
          <fetcher.Form method="post" className="mt-4 space-y-4">
            <TextField label="Name" name="name" required maxLength={100} />
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create business'}
            </Button>
            <FormMessage result={fetcher.data} />
          </fetcher.Form>
          <example.Form method="post" className="mt-4">
            <input type="hidden" name="intent" value="example" />
            <SecondaryButton type="submit" disabled={example.state !== 'idle'}>
              {example.state !== 'idle'
                ? 'Creating…'
                : 'Create an example business'}
            </SecondaryButton>
          </example.Form>
          <FormMessage result={example.data} />
        </Section>
      ) : (
        <div className="mt-3">
          {add.isOpen ? (
            <fetcher.Form method="post" className={inlineFormStyle}>
              <TextField
                label="Name"
                name="name"
                required
                maxLength={100}
                autoFocus
              />
              <InlineFormButtons
                submitLabel="Create business"
                saving={creating}
                saved={false}
                onClose={add.close}
              />
              <FormMessage result={fetcher.data} />
            </fetcher.Form>
          ) : (
            <AddButton onClick={add.open}>New business</AddButton>
          )}
          {/* An example business that was created but failed to fill stays
              here, now that the list has one entry. */}
          <FormMessage result={example.data} />
        </div>
      )}
    </Page>
  );
}
