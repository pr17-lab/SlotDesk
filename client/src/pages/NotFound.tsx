import { Link } from 'react-router';
import { Page } from '../Page';
import { focusStyle } from '../ui';

export function NotFound() {
  return (
    <Page title="Page not found">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted-foreground mt-2">
        There&apos;s nothing at this address.
      </p>
      <Link
        to="/"
        className={`text-primary mt-4 inline-block rounded-lg underline ${focusStyle}`}
      >
        Go to the home page
      </Link>
    </Page>
  );
}
