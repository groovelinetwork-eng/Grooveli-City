'use client';

/**
 * Sign-in gate and load-error views for multiplayer game screens (Chess and
 * International Draughts). Grooveli Movers keeps its own copies unchanged.
 */
import type { ReactNode } from 'react';
import { isApiError, type ApiError } from '@grooveli/frontend-domain/api';
import { ErrorState, InfoNotice, LinkButton, LoadingState } from '@/components/ui/primitives';
import { GameStateFrame } from '@/components/games/game-shell';
import { useOptionalAuth } from '@/lib/auth/api-auth';

export function GameSignedInGate({ title, home, here, signedOutText, children }: { title: string; home: string; here: string; signedOutText?: string; children: (userId: string) => ReactNode }) {
  const auth = useOptionalAuth();
  if (!auth || auth.status === 'loading' || auth.status === 'revalidating') {
    return (
      <GameStateFrame title={title} gameHref={home}>
        <LoadingState label="Checking your session" rows={2} />
      </GameStateFrame>
    );
  }
  if (auth.status === 'unavailable' || auth.status === 'error') {
    return (
      <GameStateFrame title={title} gameHref={home}>
        <ErrorState title="We can't confirm your session right now" retry={() => void auth.refresh()}>
          <p className="small">Grooveli could not be reached, so this game can&apos;t be loaded yet. Nothing has changed in it.</p>
        </ErrorState>
      </GameStateFrame>
    );
  }
  if (auth.status !== 'authenticated' || !auth.session) {
    return (
      <GameStateFrame title={title} gameHref={home}>
        <p className="muted">{auth.status === 'expired' ? 'Your session has ended. Sign in again to carry on with this game.' : (signedOutText ?? `Sign in to play ${title}. Games are saved to your Grooveli account.`)}</p>
        <div>
          <LinkButton href={`/login?next=${encodeURIComponent(here)}`} variant="primary">
            {signedOutText ? 'Sign in' : 'Sign in to play'}
          </LinkButton>
        </div>
      </GameStateFrame>
    );
  }
  return <>{children(auth.session.user.id)}</>;
}

/** Why a game could not be loaded, with the way forward. */
export function GameLoadError({ error, retry, name, home }: { error: unknown; retry: () => void; name: string; home: string }) {
  const e: ApiError | null = isApiError(error) ? error : null;
  switch (e?.category) {
    case 'not-found':
    case 'forbidden':
      return (
        <>
          <InfoNotice>
            <strong>We couldn&apos;t find this game.</strong> It may belong to another account, or the link is incomplete.
          </InfoNotice>
          <div>
            <LinkButton href={home} variant="primary">
              Go to {name}
            </LinkButton>
          </div>
        </>
      );
    case 'unauthenticated':
      return (
        <InfoNotice tone="error">
          Your session has ended. <a href={`/login?next=${encodeURIComponent(home)}`}>Sign in again</a> to carry on.
        </InfoNotice>
      );
    case 'rate-limited':
      return (
        <ErrorState title="Too many requests" retry={retry}>
          <p className="small">Grooveli is limiting requests from your account for a moment. Wait a few seconds, then try again.</p>
        </ErrorState>
      );
    case 'network':
    case 'timeout':
      return (
        <ErrorState title="No connection to Grooveli" retry={retry}>
          <p className="small">Check your connection, then try again. Nothing has changed in your game.</p>
        </ErrorState>
      );
    case 'unavailable':
    case 'server':
      return (
        <ErrorState title="Grooveli Games is unavailable" retry={retry}>
          <p className="small">The games service isn&apos;t answering right now. Your game is kept; try again in a moment.</p>
        </ErrorState>
      );
    default:
      return (
        <ErrorState title="We couldn't load your game" retry={retry}>
          <p className="small">{e?.message ?? 'Something went wrong while loading the board.'}</p>
        </ErrorState>
      );
  }
}
