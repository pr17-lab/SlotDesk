import type { ReactNode } from 'react';
import { Form, Link, useNavigation, useRouteLoaderData } from 'react-router';
import { Button } from '@/components/ui/button';
import type { Session } from './session';
import { focusStyle, LogoMark, SkipLink } from './ui';

export function Page({
  title,
  children,
  wide = false,
  brand,
}: {
  // The browser tab's name. SlotDesk's own pages end with " · SlotDesk"; a
  // business's page does not, so a customer sees only the business.
  title: string;
  children: ReactNode;
  wide?: boolean;
  // A business's own page: its name heads the page and nothing links to
  // SlotDesk, which would send a customer to the staff sign-in.
  brand?: string;
}) {
  const width = wide ? 'max-w-6xl' : 'max-w-2xl';
  // Staff pages keep one header width so the logo and Sign out stay put as
  // staff move between pages. A business's own page matches its content.
  const headerWidth = brand ? width : 'max-w-6xl';
  // Undefined when the root loader failed, null when signed out.
  const session = useRouteLoaderData<Session>('root');
  // 'submitting' is left out: buttons already say "Saving…".
  const loading = useNavigation().state === 'loading';

  return (
    <div className="bg-background text-foreground min-h-screen font-sans">
      {/* React 19 moves this into <head>; it must be one string. */}
      <title>{brand ? title : `${title} · SlotDesk`}</title>
      <SkipLink
        to="main"
        className="focus:fixed focus:top-3 focus:left-3 focus:z-40"
      >
        Skip to main content
      </SkipLink>
      {loading && (
        <div
          role="progressbar"
          aria-label="Loading page"
          className="bg-border fixed inset-x-0 top-0 z-30 h-1 overflow-hidden"
        >
          <div className="bg-primary motion-safe:animate-loading h-full w-2/5" />
        </div>
      )}
      <header className="border-border bg-card border-b">
        <div
          className={`mx-auto flex ${headerWidth} items-center justify-between gap-4 px-4 py-3 sm:px-6`}
        >
          {brand ? (
            <span className="font-heading min-w-0 text-lg font-semibold break-words">
              {brand}
            </span>
          ) : (
            <Link
              to="/"
              className={`font-heading text-foreground flex items-center gap-2 rounded-lg text-lg font-semibold ${focusStyle}`}
            >
              <LogoMark />
              SlotDesk
            </Link>
          )}
          {session && (
            <div className="flex min-w-0 items-center gap-3">
              <span className="text-muted-foreground hidden truncate text-sm sm:block">
                {session.user.email}
              </span>
              <Form method="post" action="/sign-out" className="shrink-0">
                <Button type="submit" variant="ghost" size="sm">
                  Sign out
                </Button>
              </Form>
            </div>
          )}
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className={`mx-auto ${width} px-4 py-8 outline-none sm:px-6 sm:py-12`}
      >
        {children}
      </main>
      {brand && (
        <footer className="text-muted-foreground pb-6 text-center text-xs">
          Powered by SlotDesk
        </footer>
      )}
    </div>
  );
}
