import {
  Form,
  Link,
  redirect,
  useActionData,
  useNavigation,
} from 'react-router';
import type { ActionFunctionArgs } from 'react-router';
import { api, ApiError, type Org } from '../api';
import { Page } from '../Page';
import { Button } from '@/components/ui/button';
import { AuthCard, focusStyle, TextField } from '../ui';
import { keptInviteToken } from './Invite';

export async function signInAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const email = String(form.get('email'));
  const password = String(form.get('password'));

  try {
    await api('/auth/sign-in/email', {
      method: 'POST',
      body: { email, password },
    });
  } catch (error) {
    // Errors go back as data so the page reloads and keeps what was typed.
    if (!(error instanceof ApiError)) throw error;
    return {
      error: error.status === 401 ? 'Wrong email or password' : error.message,
    };
  }
  return redirect(await landingPath());
}

// A person with exactly one business goes straight to it, unless an invite is
// waiting for an answer on the home page. Anything unclear: the home page.
async function landingPath() {
  if (keptInviteToken()) return '/';
  try {
    const orgs = await api<Org[]>('/orgs');
    return orgs.length === 1 ? `/orgs/${orgs[0]!.id}` : '/';
  } catch {
    return '/';
  }
}

export function SignIn() {
  const result = useActionData<typeof signInAction>();
  const submitting = useNavigation().state !== 'idle';
  const error = result && 'error' in result ? result.error : undefined;

  return (
    <Page title="Sign in">
      <AuthCard title="Sign in">
        <Form method="post" className="mt-6 space-y-4">
          <TextField
            label="Email"
            name="email"
            type="email"
            required
            autoComplete="email"
          />
          <TextField
            label="Password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
          />
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </Form>
        <p className="mt-6 text-center text-sm">
          <Link
            to="/sign-up"
            className={`text-primary rounded-lg underline ${focusStyle}`}
          >
            Create an account
          </Link>
        </p>
      </AuthCard>
    </Page>
  );
}
