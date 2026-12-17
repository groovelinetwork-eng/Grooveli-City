'use client';

/**
 * Inviting connections to a game (Chess, International Draughts, Ludo).
 *
 * The flow uses only verified operations:
 *   1. POST /games/{gameId}/sessions { mode: 'invite-friend' } sets up a table;
 *   2. POST /games/sessions/{id}/invitations { connectionId } once per friend.
 * The search covers every discoverable player (GET /social/people). Only
 * connections (GET /me/connections, status 'connected') can be invited — the
 * backend refuses anyone else — so other players get a Connect button
 * (POST connection request) and become invitable once they accept. There is
 * no public invite link.
 *
 * Every request is sent once. If the table was set up but an invitation
 * failed, no second table is created: the player is sent to the table's
 * lobby, where they can invite again. "Sent" means the server recorded the
 * invitation, not that the friend has seen it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GAME_NAMES, type GameActionOutcome, type GameSession } from '@grooveli/frontend-domain/api';
import { Badge, Button, ErrorState, InfoNotice, LinkButton, LoadingState } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/widgets';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { validateOtherPerson } from '@grooveli/frontend-domain/api';
import { getSocialService } from '@/lib/api/runtime';
import { invalidateSocialQueries, useSocialConnections, useSocialPeople } from '@/lib/social-source';
import { gamePlayPath } from '@/lib/games/catalogue';
import { useGameLobby, useMyGameSessions } from '@/lib/games/hooks';
import { useGamesAvailability } from '@/lib/games/use-game-availability';
import { connectedFriends, directoryPlayers, FRIEND_GAMES, INVITE_STATE_TEXT, inviteLimit, inviteState, inviteStateOk, openSeats, type Friend, type FriendGameId, type InviteState } from '@/lib/games/hub';
import { actionFeedback, type ActionFeedback } from '@/lib/games/multiplayer';

// ── Friend picker ──────────────────────────────────────────────────────────
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function FriendPicker({
  max,
  selected,
  onChange,
  exclude = [],
  statuses = {},
  disabled = false,
  initialQuery = '',
}: {
  /** Most friends that may be chosen (open seats). */
  max: number;
  selected: readonly string[];
  onChange: (ids: string[]) => void;
  /** Already at the table. */
  exclude?: readonly string[];
  /** Invitation outcome per friend, shown next to their name. */
  statuses?: Readonly<Record<string, InviteState>>;
  disabled?: boolean;
  /** Search to start with (e.g. a player's name from the 3D city). */
  initialQuery?: string;
}) {
  const auth = useOptionalAuth();
  const viewerId = auth?.session?.user.id ?? '';
  const qc = useQueryClient();
  const [q, setQ] = useState(initialQuery);
  const search = useDebounced(q.trim(), 300);
  const connections = useSocialConnections();
  const people = useSocialPeople({ q: search || undefined, pageSize: 100 });
  const searchId = useId();
  const hintId = useId();
  const connect = useMutation({
    mutationFn: async (id: string) => {
      const error = validateOtherPerson(id, viewerId);
      if (error) throw new Error(error);
      return getSocialService().requestConnection(id);
    },
    onSettled: () => invalidateSocialQueries(qc, viewerId),
  });

  const { friends, connectedIds } = useMemo(
    () => connectedFriends(connections.data ?? [], people.data?.items ?? [], viewerId),
    [connections.data, people.data, viewerId],
  );
  const others = useMemo(() => directoryPlayers(connections.data ?? [], people.data?.items ?? [], viewerId), [connections.data, people.data, viewerId]);
  const shown = friends.filter((f) => !exclude.includes(f.id));
  const shownOthers = others.filter((p) => !exclude.includes(p.id));
  const atLimit = selected.length >= max;
  // Only meaningful for an unfiltered, complete directory page.
  const hidden = !search && people.data && !people.data.hasNextPage ? connectedIds.size - friends.length : 0;

  // Only connections can be invited (backend rule): drop a choice that isn't one (e.g. from a city link).
  useEffect(() => {
    if (!connections.isSuccess) return;
    const keep = selected.filter((id) => connectedIds.has(id));
    if (keep.length !== selected.length) onChange(keep);
  }, [connections.isSuccess, connectedIds, selected, onChange]);

  function toggle(f: Friend) {
    if (selected.includes(f.id)) onChange(selected.filter((id) => id !== f.id));
    else if (!atLimit) onChange([...selected, f.id]);
  }

  if (connections.isPending) return <LoadingState label="Loading your connections" rows={2} />;
  if (connections.isError)
    return (
      <ErrorState title="We couldn't load your connections" retry={() => void connections.refetch()}>
        <p className="small">Nothing has been sent.</p>
      </ErrorState>
    );

  return (
    <div className="stack hub-picker" style={{ ['--gap' as string]: '8px' }}>
      <label htmlFor={searchId}>Search players</label>
      <input id={searchId} type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Name or headline" aria-describedby={hintId} disabled={disabled} autoComplete="off" />
      <p id={hintId} className="small muted">
        Search everyone in Grooveli City. {max === 1 ? 'Choose one connection to invite.' : `Choose up to ${max} connections to invite.`} Grooveli only lets you invite people you are connected with, so other players show a Connect button first.
      </p>
      {connectedIds.size === 0 ? (
        <InfoNotice>
          You have no connections yet. Search for a player below and send a connection request; once they accept, you can invite them to play. <Link href="/social/people">Find people to connect with</Link>.
        </InfoNotice>
      ) : null}
      {people.isPending ? <LoadingState label="Finding players" rows={1} /> : null}
      {people.isError ? (
        <ErrorState title="We couldn't search players" retry={() => void people.refetch()}>
          <p className="small">Nothing has been sent.</p>
        </ErrorState>
      ) : null}
      {people.isSuccess ? (
        <>
          {shown.length ? (
            <fieldset className="hub-picker-list" disabled={disabled}>
              <legend className="small muted">Your connections</legend>
              {shown.map((f) => {
                const checked = selected.includes(f.id);
                const st = statuses[f.id];
                return (
                  <label key={f.id} className={`hub-picker-row${checked ? ' is-checked' : ''}`}>
                    <input type="checkbox" checked={checked} disabled={!checked && atLimit} onChange={() => toggle(f)} data-testid={`friend-${f.id}`} />
                    <span className="hub-picker-avatar" aria-hidden="true">
                      {(f.name.trim()[0] ?? '?').toUpperCase()}
                    </span>
                    <span className="hub-picker-name">
                      <strong>{f.name}</strong>
                      {f.headline ? <span className="small muted">{f.headline}</span> : null}
                    </span>
                    {st ? <Badge tone={inviteStateOk(st) ? 'success' : st === 'sending' ? 'default' : 'warning'}>{INVITE_STATE_TEXT[st]}</Badge> : null}
                  </label>
                );
              })}
            </fieldset>
          ) : connectedIds.size ? (
            <p className="small muted">{search ? 'None of your connections match that search.' : 'None of your connections can be listed here.'}</p>
          ) : null}
          {shownOthers.length ? (
            <ul className="hub-picker-list hub-picker-others" aria-label="Other players" data-testid="other-players">
              {shownOthers.map((p) => (
                <li key={p.id} className="hub-picker-row">
                  <span className="hub-picker-avatar" aria-hidden="true">
                    {(p.name.trim()[0] ?? '?').toUpperCase()}
                  </span>
                  <span className="hub-picker-name">
                    <strong>{p.name}</strong>
                    {p.headline ? <span className="small muted">{p.headline}</span> : null}
                  </span>
                  {p.relation === 'sent' ? (
                    <Badge>Request sent</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant={p.relation === 'received' ? 'primary' : 'default'}
                      pending={connect.isPending && connect.variables === p.id}
                      disabled={disabled || connect.isPending}
                      onClick={() => connect.mutate(p.id)}
                      data-testid={`connect-${p.id}`}
                    >
                      {p.relation === 'received' ? 'Accept request' : 'Connect'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {search && !shown.length && !shownOthers.length ? <p className="small muted">No player matches that search.</p> : null}
          {people.data?.hasNextPage ? <p className="small muted">Showing the first 100 players. Type a name to narrow the search.</p> : null}
        </>
      ) : null}
      {connect.isError ? <InfoNotice tone="error">{connect.error instanceof Error ? connect.error.message : 'The connection request was not sent.'}</InfoNotice> : null}
      {connect.isSuccess ? <InfoNotice>Connection request sent. Once they accept, you can invite them to play.</InfoNotice> : null}
      {hidden > 0 ? (
        <p className="small muted">
          {hidden === 1 ? '1 connection is' : `${hidden} connections are`} not listed because {hidden === 1 ? 'their profile is' : 'their profiles are'} hidden from the people directory.
        </p>
      ) : null}
    </div>
  );
}

// ── Sending ────────────────────────────────────────────────────────────────
type Send = (connectionId: string) => Promise<GameActionOutcome<unknown>>;

/** Sends one invitation at a time, in order, and records each outcome. Never resends. */
function useInviteSender() {
  const [statuses, setStatuses] = useState<Record<string, InviteState>>({});
  const sending = useRef(false);
  async function sendAll(ids: readonly string[], send: Send): Promise<Record<string, InviteState>> {
    const out: Record<string, InviteState> = {};
    sending.current = true;
    try {
      for (const id of ids) {
        setStatuses((s) => ({ ...s, [id]: 'sending' }));
        let st: InviteState;
        try {
          st = inviteState(await send(id));
        } catch {
          st = 'failed';
        }
        out[id] = st;
        setStatuses((s) => ({ ...s, [id]: st }));
        if (st === 'closed') {
          // The table stopped taking invitations: the rest would fail the same way.
          for (const rest of ids.slice(ids.indexOf(id) + 1)) out[rest] = 'closed';
          setStatuses((s) => ({ ...s, ...Object.fromEntries(ids.slice(ids.indexOf(id) + 1).map((r) => [r, 'closed' as const])) }));
          break;
        }
      }
    } finally {
      sending.current = false;
    }
    return out;
  }
  return { statuses, sendAll, sending };
}

function summary(results: Record<string, InviteState>): { tone: 'info' | 'error'; text: string } {
  const all = Object.values(results);
  const ok = all.filter(inviteStateOk).length;
  if (ok === all.length) return { tone: 'info', text: ok === 1 ? 'Invitation sent. Your friend will find it in their Grooveli game invitations.' : `${ok} invitations sent. Your friends will find them in their Grooveli game invitations.` };
  if (ok === 0) return { tone: 'error', text: 'No invitation was sent. See each friend below.' };
  return { tone: 'error', text: `${ok} of ${all.length} invitations were sent. See each friend below.` };
}

// ── New friend table (Games Hub) ───────────────────────────────────────────
export function InviteFriendsDialog({ open, onClose, initialGame, initialPerson }: { open: boolean; onClose: () => void; initialGame?: FriendGameId | null; initialPerson?: { id: string; name: string } | null }) {
  const auth = useOptionalAuth();
  const userId = auth?.session?.user.id ?? '';
  // A new account starts from a clean form: nothing chosen or sent by another account carries over.
  return open ? <InviteFriendsForm key={userId} onClose={onClose} initialGame={initialGame ?? null} initialPerson={initialPerson ?? null} /> : null;
}

function InviteFriendsForm({ onClose, initialGame, initialPerson }: { onClose: () => void; initialGame: FriendGameId | null; initialPerson: { id: string; name: string } | null }) {
  const router = useRouter();
  const lobby = useGameLobby();
  const list = useMyGameSessions(['waiting', 'active']);
  const { availability } = useGamesAvailability();
  const playable = FRIEND_GAMES.filter((g) => availability(g).kind === 'available');
  const [game, setGame] = useState<FriendGameId | null>(initialGame && playable.includes(initialGame) ? initialGame : (playable[0] ?? null));
  const [selected, setSelected] = useState<string[]>(initialPerson ? [initialPerson.id] : []);
  const [phase, setPhase] = useState<'pick' | 'creating' | 'inviting' | 'done'>('pick');
  const [problem, setProblem] = useState<ActionFeedback | null>(null);
  const [table, setTable] = useState<GameSession | null>(null);
  const [results, setResults] = useState<Record<string, InviteState> | null>(null);
  const sender = useInviteSender();
  const lock = useRef(false);
  const gameGroup = useId();

  const waiting = game ? (list.data ?? []).find((s) => s.gameId === game && s.status === 'waiting') : undefined;
  const busy = phase === 'creating' || phase === 'inviting';
  const limit = game ? inviteLimit(game) : 0;

  function close() {
    if (busy) return; // requests in flight: the dialog stays until they settle
    onClose();
  }

  async function submit() {
    if (!game || !selected.length || lock.current || waiting || !list.isSuccess) return;
    lock.current = true;
    setProblem(null);
    setPhase('creating');
    try {
      const created = await lobby.create(game, { mode: 'invite-friend' });
      if (created.status !== 'applied') {
        setPhase('pick');
        setProblem(
          created.status === 'uncertain'
            ? { tone: 'error', text: "We couldn't confirm whether the table was set up. Your games have been refreshed: if it appears in Continue playing, invite friends from its lobby." }
            : actionFeedback(created, 'Setting up the table') ?? { tone: 'error', text: 'The table could not be set up. Nothing was sent.' },
        );
        return;
      }
      setTable(created.value);
      setPhase('inviting');
      const sessionId = created.value.sessionId;
      const out = await sender.sendAll(selected, (id) => lobby.invite(sessionId, id));
      setResults(out);
      setPhase('done');
    } finally {
      lock.current = false;
    }
  }

  const done = phase === 'done' && table && results;
  const s = done ? summary(results) : null;

  return (
    <Dialog
      open
      onClose={close}
      title="Play with friends"
      actions={
        done ? (
          <>
            <Button onClick={close}>Close</Button>
            <Button variant="primary" onClick={() => router.push(gamePlayPath(table.gameId, table.sessionId))} data-testid="open-friend-lobby">
              Open the lobby
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submit()} pending={busy} disabled={!game || !selected.length || !!waiting || !list.isSuccess} data-testid="send-invitations">
              {phase === 'creating' ? 'Setting up the table…' : phase === 'inviting' ? 'Sending invitations…' : selected.length > 1 ? `Set up table and invite ${selected.length}` : 'Set up table and invite'}
            </Button>
          </>
        )
      }
    >
      <div className="stack hub-invite" data-testid="invite-friends">
        {done ? (
          <>
            <InfoNotice tone={s!.tone}>{s!.text}</InfoNotice>
            <p className="small">
              Your {GAME_NAMES[table.gameId]} table is set up and waiting. It starts when the seats are filled{table.gameId === 'ludo' ? ', or when it is started from the lobby with two or three players' : ''}.
              {Object.values(results).some((r) => !inviteStateOk(r)) ? ' You can invite again from the lobby; no second table will be set up.' : ''}
            </p>
            <ul className="stack hub-invite-results" style={{ ['--gap' as string]: '4px' }} aria-label="Invitations">
              {Object.entries(results).map(([id, st]) => (
                <li key={id} className="row-between">
                  <FriendName id={id} />
                  <Badge tone={inviteStateOk(st) ? 'success' : 'warning'}>{INVITE_STATE_TEXT[st]}</Badge>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {playable.length === 0 ? (
              <InfoNotice>No game that can be played with friends is switched on right now.</InfoNotice>
            ) : (
              <fieldset className="hub-game-choice" disabled={busy}>
                <legend>Game</legend>
                {FRIEND_GAMES.map((g) => {
                  const a = availability(g);
                  const on = a.kind === 'available';
                  return (
                    <label key={g} className={`hub-game-option${game === g ? ' is-checked' : ''}${on ? '' : ' is-off'}`}>
                      <input
                        type="radio"
                        name={gameGroup}
                        value={g}
                        checked={game === g}
                        disabled={!on}
                        onChange={() => {
                          setGame(g);
                          setSelected((cur) => cur.slice(0, inviteLimit(g)));
                        }}
                      />
                      <span>{GAME_NAMES[g]}</span>
                      <span className="small muted">{on ? (g === 'ludo' ? 'up to 3 friends' : '1 friend') : a.kind === 'disabled' && a.reason === 'maintenance' ? 'maintenance' : 'not available'}</span>
                    </label>
                  );
                })}
              </fieldset>
            )}
            {!list.isSuccess ? (
              list.isError ? (
                <ErrorState title="We couldn't check your games" retry={() => void list.refetch()}>
                  <p className="small">Setting up a table is paused until we can see whether one is already waiting.</p>
                </ErrorState>
              ) : (
                <LoadingState label="Checking your games" rows={1} />
              )
            ) : null}
            {waiting && game ? (
              <InfoNotice>
                You already have a {GAME_NAMES[game]} table waiting. Invite friends from its lobby (or leave it there first) so a second table isn&apos;t set up.{' '}
                <LinkButton href={gamePlayPath(waiting.gameId, waiting.sessionId)} size="sm" variant="primary">
                  Open the lobby
                </LinkButton>
              </InfoNotice>
            ) : null}
            {problem ? <InfoNotice tone={problem.tone}>{problem.text}</InfoNotice> : null}
            {game && !waiting ? <FriendPicker max={limit} selected={selected} onChange={setSelected} statuses={sender.statuses} disabled={busy} initialQuery={initialPerson?.name ?? ''} /> : null}
            <p className="small muted">
              Pressing the button sets up a table for you and sends each friend an invitation. They join when they accept; nothing starts until the seats are filled
              {game === 'ludo' ? ' or the table is started from the lobby' : ''}. There is no computer opponent.
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** A friend's name from the cached directory (never a raw id). */
function FriendName({ id }: { id: string }) {
  const people = useSocialPeople({ pageSize: 100 });
  const name = people.data?.items.find((p) => p.id === id)?.name;
  return <span>{name ?? 'Your connection'}</span>;
}

// ── Lobby: invite to an existing table ─────────────────────────────────────
export function LobbyInvite({ session, invite, pending }: { session: Extract<GameSession, { gameId: FriendGameId }>; invite: Send; pending: boolean }) {
  const auth = useOptionalAuth();
  const userId = auth?.session?.user.id ?? '';
  return <LobbyInviteForm key={`${userId}:${session.sessionId}`} session={session} invite={invite} pending={pending} />;
}

function LobbyInviteForm({ session, invite, pending }: { session: Extract<GameSession, { gameId: FriendGameId }>; invite: Send; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, InviteState> | null>(null);
  const sender = useInviteSender();
  const seats = openSeats(session.gameId, session.players.length);
  const panelId = useId();

  async function send() {
    if (busy || !selected.length || sender.sending.current) return;
    setBusy(true);
    setResult(null);
    try {
      const out = await sender.sendAll(selected, invite);
      setResult(out);
      setSelected([]);
    } finally {
      setBusy(false);
    }
  }

  if (seats === 0) return null;
  const s = result ? summary(result) : null;
  return (
    <section className="stack hub-lobby-invite" style={{ ['--gap' as string]: '8px' }} aria-label="Invite connections">
      <div>
        <Button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={panelId} data-testid="lobby-invite-toggle">
          {open ? 'Hide invitations' : 'Invite connections'}
        </Button>
      </div>
      <div id={panelId} hidden={!open} className="stack" style={{ ['--gap' as string]: '8px' }}>
        <p className="small muted">Tables set up to play with friends take invitations. Tables opened with Find players don&apos;t; Grooveli will say so if this one doesn&apos;t.</p>
        {open ? <FriendPicker max={seats} selected={selected} onChange={setSelected} exclude={session.players.map((p) => p.playerId)} statuses={sender.statuses} disabled={busy} /> : null}
        <div role="status">{s ? <InfoNotice tone={s.tone}>{s.text}</InfoNotice> : null}</div>
        <div>
          <Button variant="primary" onClick={() => void send()} pending={busy || pending} disabled={!selected.length} data-testid="lobby-send-invitations">
            {selected.length > 1 ? `Send ${selected.length} invitations` : 'Send invitation'}
          </Button>
        </div>
      </div>
    </section>
  );
}
