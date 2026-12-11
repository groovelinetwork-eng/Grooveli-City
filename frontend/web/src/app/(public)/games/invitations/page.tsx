import { Suspense } from 'react';
import type { Metadata } from 'next';
import { LoadingState } from '@/components/ui/primitives';
import { InvitationsPage } from '@/components/games/hub/invitations';

export const metadata: Metadata = { title: 'Game invitations · Grooveli Games' };

/**
 * Pending game invitations. Also where notification links land: the backend's
 * `/city?gameSession=…&invite=…` is forwarded here (next.config.mjs redirects,
 * and the city app forwards it too), and nothing is joined until the player
 * presses Accept.
 */
export default function GameInvitationsRoute() {
  return (
    <Suspense fallback={<div className="container section"><LoadingState label="Loading invitations" rows={2} /></div>}>
      <InvitationsPage />
    </Suspense>
  );
}
