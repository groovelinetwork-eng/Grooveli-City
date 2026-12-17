'use client';

/**
 * Grooveli Games Hub (/games), the home of the Games Arena: a compact hero
 * (Play now, Invite friends, the way to the city's Games Zone), then for a
 * signed-in account Continue playing beside Pending invitations, then the
 * game catalogue. The catalogue stays within the first screen on desktop and
 * phones (a compact hero and two-column cards on narrow screens), and the
 * one-line summary above links to the sections.
 *
 * Data: the platform catalogue (shared, cached), and for a signed-in account
 * its waiting/active games and pending invitations — the same cached queries
 * the game pages use, refreshed on focus, never polled in the background here.
 * No 3D scene is loaded; the city is one link away. Nothing here invents
 * activity: no ratings, leaderboards, player counts or statistics.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, LinkButton, MockNotice } from '@/components/ui/primitives';
import { HubHeroArt } from '@/components/games/arena/arena-art';
import { ArenaIcon, type ArenaIconName } from '@/components/games/arena/arena-icons';
import { GamesCatalogue } from '@/components/games/games-catalogue';
import { InviteFriendsDialog } from '@/components/games/hub/friend-invite';
import { INVITATIONS_PATH, PendingInvitations } from '@/components/games/hub/invitations';
import { HISTORY_PATH } from '@/components/games/hub/game-history';
import { MyGames } from '@/components/games/hub/my-games';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { useCityHref } from '@/lib/city-link';
import { config } from '@/lib/config';
import { FRIEND_GAMES, parseInviteParams } from '@/lib/games/hub';
import { useGameInvitations, useMyGameSessions } from '@/lib/games/hooks';
import { useGamesAvailability } from '@/lib/games/use-game-availability';

function Summary() {
  const games = useMyGameSessions(['waiting', 'active']);
  const invitations = useGameInvitations();
  if (!games.isSuccess && !invitations.isSuccess) return null;
  const n = games.data?.length ?? 0;
  const turn = (games.data ?? []).filter((s) => s.status === 'active' && s.play?.myTurn && s.gameId !== 'puzzle').length;
  const inv = invitations.data?.length ?? 0;
  if (!n && !inv) return null;
  return (
    <p className="hub-summary small" data-testid="hub-summary">
      {games.isSuccess && n ? (
        <a href="#continue-playing">
          {n} {n === 1 ? 'game' : 'games'} in progress{turn ? ` · your turn in ${turn}` : ''}
        </a>
      ) : null}
      {invitations.isSuccess && inv ? (
        <a href="#game-invitations">
          {inv} {inv === 1 ? 'invitation' : 'invitations'}
        </a>
      ) : null}
    </p>
  );
}

function PanelTitle({ id, icon, children }: { id: string; icon: ArenaIconName; children: string }) {
  return (
    <h2 id={id} className="hub-panel-title">
      <ArenaIcon name={icon} />
      {children}
    </h2>
  );
}

/** Each panel body reserves the height of one game row (wider screens), so a first game or invitation
 *  arriving after the skeleton doesn't push the catalogue down. */
function SignedInPanels({ viewerId }: { viewerId: string }) {
  return (
    <div className="hub-row">
      <section className="card stack hub-panel hub-continue" id="continue-playing" aria-labelledby="hub-continue">
        <div className="row-between">
          <PanelTitle id="hub-continue" icon="my-games">
            Continue playing
          </PanelTitle>
          <Link href={HISTORY_PATH} className="small hub-panel-link">
            Past games
          </Link>
        </div>
        <div className="hub-panel-body">
          <MyGames key={viewerId} viewerId={viewerId} limit={5} />
        </div>
      </section>
      <section className="card stack hub-panel hub-invites" id="game-invitations" aria-labelledby="hub-invitations">
        <div className="row-between">
          <PanelTitle id="hub-invitations" icon="invitations">
            Invitations
          </PanelTitle>
          <Link href={INVITATIONS_PATH} className="small hub-panel-link">
            All invitations
          </Link>
        </div>
        <div className="hub-panel-body">
          <PendingInvitations key={viewerId} compact limit={3} />
        </div>
      </section>
    </div>
  );
}

export function GamesHub() {
  const auth = useOptionalAuth();
  const { availability } = useGamesAvailability();
  const cityHref = useCityHref({ district: 'plaza' });
  const [inviting, setInviting] = useState(false);
  const [invitePerson, setInvitePerson] = useState<{ id: string; name: string } | null>(null);
  const api = config.dataMode === 'api';
  const viewerId = api && auth?.status === 'authenticated' ? (auth.session?.user.id ?? '') : '';
  const signedOut = api && (auth?.status === 'anonymous' || auth?.status === 'expired');
  // Session not known yet (API mode): hold the panels' place so the catalogue doesn't jump when they arrive.
  const authPending = api && !viewerId && !signedOut;
  const canInvite = FRIEND_GAMES.some((g) => availability(g).kind === 'available');

  // "Invite to play" from the 3D city: /games?invite=<profileId>&name=<display name>.
  useEffect(() => {
    if (!viewerId) return;
    const person = parseInviteParams(window.location.search);
    if (!person) return;
    setInvitePerson(person);
    setInviting(true);
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    url.searchParams.delete('name');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [viewerId]);

  return (
    <div className="container section game-page hub-page">
      <section className="hub-hero" aria-labelledby="hub-title">
        <div className="hub-hero-art" aria-hidden="true">
          <HubHeroArt />
        </div>
        <div className="hub-hero-text">
          <p className="arena-eyebrow">Grooveli Games Arena</p>
          <h1 id="hub-title">
            Games <span className="hub-hero-accent">Hub</span>
          </h1>
          <p className="hub-hero-lead">Play, challenge your connections and enjoy classic games between the serious stuff. Your games are saved to your Grooveli account.</p>
          <div className="hub-hero-actions">
            <a className="btn btn-primary btn-lg" href="#explore-games">
              <ArenaIcon name="play" />
              Play now
            </a>
            {viewerId ? (
              <Button className="btn-lg btn-outline" onClick={() => setInviting(true)} disabled={!canInvite} data-testid="open-invite-friends">
                <ArenaIcon name="friends" />
                Invite friends
              </Button>
            ) : signedOut ? (
              <LinkButton href={`/login?next=${encodeURIComponent('/games')}`} className="btn-lg btn-outline">
                <ArenaIcon name="friends" />
                Sign in to play with friends
              </LinkButton>
            ) : null}
          </div>
          {viewerId && !canInvite ? <p className="small hub-hero-note">No game that can be played with friends is switched on right now.</p> : null}
          <a className="hub-hero-city small" href={cityHref}>
            <ArenaIcon name="city" />
            Visit the Games Zone in the city
          </a>
        </div>
      </section>
      {!api ? (
        <div className="hub-notice">
          <MockNotice title="Demo mode">Games are played on the live Grooveli Games service. This demo build lists them but cannot start or simulate a game, invitation or result.</MockNotice>
        </div>
      ) : null}
      {viewerId ? (
        // The slot keeps its height while the summary loads, so the panels below don't jump down when it appears.
        <div className="hub-summary-slot">
          <Summary key={viewerId} />
        </div>
      ) : null}
      {viewerId ? (
        <SignedInPanels viewerId={viewerId} />
      ) : signedOut ? (
        <section className="card hub-panel hub-signin" aria-labelledby="hub-your-games">
          <div className="stack" style={{ ['--gap' as string]: '4px' }}>
            <PanelTitle id="hub-your-games" icon="my-games">
              Your games
            </PanelTitle>
            <p className="small muted">Sign in to continue your games, answer invitations from your connections and see your past results.</p>
          </div>
          <LinkButton href={`/login?next=${encodeURIComponent('/games')}`} variant="primary" size="sm">
            Sign in
          </LinkButton>
        </section>
      ) : authPending ? (
        <div className="hub-row hub-row-pending" aria-hidden="true" data-testid="hub-panels-pending">
          {[0, 1].map((i) => (
            <div key={i} className="card stack hub-panel">
              <div className="skeleton hub-pending-title" />
              <div className="hub-panel-body">
                <div className="skeleton" style={{ height: 56 }} />
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <section id="explore-games" aria-labelledby="hub-games" className="hub-explore">
        <div className="row-between hub-explore-head">
          <PanelTitle id="hub-games" icon="hub">
            Explore games
          </PanelTitle>
          {viewerId ? (
            <Link href={HISTORY_PATH} className="small hub-panel-link">
              Game history
            </Link>
          ) : null}
        </div>
        <GamesCatalogue />
      </section>
      {viewerId ? <InviteFriendsDialog
          open={inviting}
          initialPerson={invitePerson}
          onClose={() => {
            setInviting(false);
            setInvitePerson(null);
          }}
        /> : null}
    </div>
  );
}
