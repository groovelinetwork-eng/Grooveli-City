import { LinkButton, MockNotice } from '@/components/ui/primitives';

/** Mock mode: account security needs the live backend; the demo uses personas without passwords. */
export function DemoOnlyNotice() {
  return (
    <div className="stack">
      <MockNotice title="Demo mode">Demo personas don&apos;t have passwords or email addresses, so this page only works with the live Grooveli API.</MockNotice>
      <div>
        <LinkButton href="/login">Back to sign in</LinkButton>
      </div>
    </div>
  );
}
