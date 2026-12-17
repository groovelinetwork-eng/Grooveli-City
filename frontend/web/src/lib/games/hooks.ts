'use client';

/**
 * Grooveli Games hooks (API mode). Built on the app's QueryClient and auth:
 * - Keys are user-scoped (gameQueryKeys), so logout and account switches clear
 *   them with the rest of the private cache, and every query function is wrapped
 *   in the session epoch guard so a late answer for an old account is dropped.
 * - Session state only moves forward (pickNewerSession): a slow poll can never
 *   overwrite a newer move. Nothing is written to browser storage.
 * - Waiting/active multiplayer sessions poll every 2.5 s (1.2 s while another
 *   player is to move) with backoff (429 honours
 *   Retry-After); hidden tabs pause and refresh on return; finished, cancelled,
 *   practice and puzzle sessions don't poll.
 * - Actions are single-flight, never retried, and reconcile by refetching.
 * - The live channel (useGameRealtime) is opt-in and off unless
 *   NEXT_PUBLIC_GAMES_REALTIME_ORIGIN is set; see games-realtime.ts for the
 *   60-second abandonment rule it brings with it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  connectGameRealtime,
  createGameActionRunner,
  createPollBackoff,
  gamePollInterval,
  gameQueries,
  gameQueryKeys,
  isValidGameId,
  pickNewerSession,
  type CreateGameSessionRequest,
  type DrawAction,
  type GameActionOutcome,
  type GameRealtimeStatus,
  type GameSession,
  type GameSessionStatus,
  type GamesService,
  type PlayableGameId,
  type GameMoveFor,
} from '@grooveli/frontend-domain/api';
import { useOptionalAuth } from '@/lib/auth/api-auth';
import { getGamesService } from '@/lib/api/runtime';
import { config } from '@/lib/config';

const apiMode = () => config.dataMode === 'api';

function useViewer() {
  const auth = useOptionalAuth();
  return { auth, userId: auth?.session?.user.id ?? '' };
}

/**
 * One game session, kept current by HTTP polling while other players can change it.
 * `realtimeConnected` slows polling to a 15 s safety net while the live channel is up.
 */
export function useGameSession(sessionId: string | null | undefined, opts: { realtimeConnected?: boolean } = {}) {
  const { auth, userId } = useViewer();
  const qc = useQueryClient();
  const id = isValidGameId(sessionId) ? sessionId : '';
  // A fresh backoff per account and session: one account's failures never slow another's polling.
  const backoff = useMemo(() => createPollBackoff(), [userId, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = gameQueryKeys.session(userId, id);
  const guard = auth?.epoch.guard ?? (<A extends unknown[], T>(fn: (...a: A) => Promise<T>) => fn);
  return useQuery<GameSession>({
    queryKey: [...key],
    enabled: apiMode() && !!userId && !!id,
    queryFn: guard(async ({ signal }: { signal: AbortSignal }) => {
      try {
        const incoming = await getGamesService().getSession(id, { signal });
        backoff.success();
        return pickNewerSession(qc.getQueryData<GameSession>(key), incoming);
      } catch (e) {
        backoff.failure(e);
        throw e;
      }
    }),
    staleTime: 0,
    retry: false, // the poll schedule is the retry; it backs off and stops on 401/403/404
    refetchInterval: (q) => gamePollInterval(q.state.data, backoff, opts.realtimeConnected),
    refetchIntervalInBackground: false, // hidden tab: pause
    refetchOnWindowFocus: true, // visible again: reconcile
    refetchOnReconnect: true,
  });
}

function usePrivateGameQuery<T>(factory: (svc: GamesService, userId: string) => { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number }) {
  const { auth, userId } = useViewer();
  const enabled = apiMode() && !!userId;
  const q = enabled ? factory(getGamesService(), userId) : null;
  return useQuery({
    queryKey: q ? [...q.queryKey] : ['grooveli', 'games-disabled'],
    queryFn: q && auth ? auth.epoch.guard(q.queryFn) : async () => null as T,
    staleTime: q?.staleTime ?? Infinity,
    enabled,
    refetchOnWindowFocus: true,
  });
}

/** Your waiting and active games (or the statuses given), newest activity first. */
export const useMyGameSessions = (statuses: readonly GameSessionStatus[] = ['waiting', 'active']) => usePrivateGameQuery((svc, uid) => gameQueries.sessions(svc, uid, statuses));
/** Invitations to lobbies you haven't joined. Accepting is always an explicit player action (join). */
export const useGameInvitations = () => usePrivateGameQuery((svc, uid) => gameQueries.invitations(svc, uid));
export const useGameMoves = (sessionId: string) => usePrivateGameQuery((svc, uid) => gameQueries.moves(svc, uid, sessionId));
export const useGameResult = (sessionId: string) => usePrivateGameQuery((svc, uid) => gameQueries.result(svc, uid, sessionId));

/** Single-flight runner bound to the current account; `pending` re-renders the UI. */
function useRunner(reconcile: () => Promise<unknown>, beforeSend?: () => Promise<void>) {
  const { auth } = useViewer();
  const [pending, setPending] = useState(false);
  const refs = useRef({ reconcile, beforeSend });
  refs.current = { reconcile, beforeSend };
  const runner = useMemo(() => createGameActionRunner({ reconcile: () => refs.current.reconcile(), beforeSend: () => refs.current.beforeSend?.() }), []);
  const run = useCallback(
    async <T,>(send: (svc: GamesService) => Promise<T>, onApplied?: (value: T) => void): Promise<GameActionOutcome<T>> => {
      if (!auth || !apiMode()) throw new Error('Playable games need the live Grooveli Games service.');
      const epoch = auth.epoch.current();
      if (runner.busy) return { status: 'busy' };
      setPending(true);
      try {
        const out = await runner.run(auth.epoch.guard(() => send(getGamesService())));
        // A result for an account that is no longer signed in is dropped, not cached.
        if (out.status === 'applied' && auth.epoch.current() === epoch) onApplied?.(out.value);
        return out;
      } finally {
        setPending(false);
      }
    },
    [auth, runner],
  );
  return { run, pending };
}

/** In-game actions for one session. Every action is sent once; doubtful outcomes refresh the board. */
export function useGameActions(sessionId: string) {
  const { userId } = useViewer();
  const qc = useQueryClient();
  const key = useMemo(() => [...gameQueryKeys.session(userId, sessionId)], [userId, sessionId]);
  const apply = useCallback((s: GameSession) => qc.setQueryData<GameSession>(key, (cur) => pickNewerSession(cur, s)), [qc, key]);
  const { run, pending } = useRunner(
    () => qc.refetchQueries({ queryKey: key, exact: true }),
    // An in-flight poll started before this action could answer after it: cancel it first.
    () => qc.cancelQueries({ queryKey: key, exact: true }),
  );
  const refreshLists = useCallback(() => qc.invalidateQueries({ queryKey: gameQueryKeys.sessionLists(userId) }), [qc, userId]);
  return {
    pending,
    /** `expectedSeq` must be the seq of the position the player looked at. */
    move: <G extends PlayableGameId>(gameId: G, move: GameMoveFor<G>, expectedSeq: number) => run((svc) => svc.move(sessionId, gameId, move, expectedSeq), apply),
    resign: () => run((svc) => svc.resign(sessionId), (s) => (apply(s), void refreshLists())),
    draw: (action: DrawAction) => run((svc) => svc.draw(sessionId, action), apply),
    start: () => run((svc) => svc.start(sessionId), apply),
    invite: (connectionId: string) => run((svc) => svc.invite(sessionId, connectionId)),
    leave: () =>
      run(
        (svc) => svc.leave(sessionId),
        () => {
          qc.removeQueries({ queryKey: key, exact: true });
          void refreshLists();
        },
      ),
  };
}

/** Starting, finding, accepting and declining games. Doubtful outcomes refresh the lists; nothing is resent. */
export function useGameLobby() {
  const { userId } = useViewer();
  const qc = useQueryClient();
  const refresh = useCallback(
    () => Promise.all([qc.refetchQueries({ queryKey: gameQueryKeys.sessionLists(userId) }), qc.refetchQueries({ queryKey: gameQueryKeys.invitations(userId) })]),
    [qc, userId],
  );
  const { run, pending } = useRunner(refresh);
  const seed = useCallback(
    (s: GameSession) => {
      qc.setQueryData<GameSession>(gameQueryKeys.session(userId, s.sessionId), (cur) => pickNewerSession(cur, s));
      void refresh();
    },
    [qc, refresh, userId],
  );
  return {
    pending,
    create: (gameId: PlayableGameId, request: CreateGameSessionRequest) => run((svc) => svc.createSession(gameId, request), seed),
    matchmake: (gameId: Exclude<PlayableGameId, 'puzzle'>) => run((svc) => svc.matchmake(gameId), seed),
    /** Accept an invitation (or join a lobby): only ever on an explicit player action. */
    join: (sessionId: string) => run((svc) => svc.join(sessionId), seed),
    /**
     * Invite one connection to a waiting friend table you are at. Sent once:
     * a doubtful outcome refreshes the lists and is reported, never resent.
     * 409 "Already invited" comes back as `conflict`.
     */
    invite: (sessionId: string, connectionId: string) => run((svc) => svc.invite(sessionId, connectionId)),
    decline: (inviteId: string) => run((svc) => svc.declineInvitation(inviteId), () => void refresh()),
  };
}

/**
 * Optional live channel for one multiplayer session. Off unless enabled AND an
 * origin is configured. Closes on exit, logout and account change (the effect
 * depends on the user id). Incoming sessions are merged by seq; moves stay on HTTP.
 * Closing it during an active game starts the backend's 60 s abandonment timer.
 */
export function useGameRealtime(session: GameSession | undefined, enabled: boolean) {
  const { auth, userId } = useViewer();
  const qc = useQueryClient();
  const origin = config.gamesRealtime.origin;
  const [status, setStatus] = useState<GameRealtimeStatus | 'off'>('off');
  const [away, setAway] = useState<ReadonlySet<string>>(new Set());
  const sessionId = session?.sessionId ?? '';
  // Depend on the stable epoch, not the auth object, so re-renders never reopen the channel.
  const sessionEpoch = auth?.epoch ?? null;
  const live = enabled && !!origin && apiMode() && !!sessionEpoch && !!userId && session?.kind === 'multiplayer' && (session.status === 'waiting' || session.status === 'active');

  useEffect(() => {
    if (!live || !sessionEpoch || !origin) {
      setStatus('off');
      return;
    }
    const epoch = sessionEpoch.current();
    const key = gameQueryKeys.session(userId, sessionId);
    const conn = connectGameRealtime({
      sessionId,
      origin,
      getTicket: (signal) => getGamesService().createRealtimeTicket({ signal }),
      onSession: (s) => {
        if (sessionEpoch.current() !== epoch) return; // account changed: drop
        qc.setQueryData<GameSession>(key, (cur) => pickNewerSession(cur, s));
      },
      onConnection: ({ playerId, connected }) =>
        setAway((prev) => {
          const next = new Set(prev);
          if (connected) next.delete(playerId);
          else next.add(playerId);
          return next;
        }),
      onStatus: setStatus,
    });
    return () => {
      conn.close();
      setAway((prev) => (prev.size ? new Set() : prev));
    };
  }, [live, sessionEpoch, origin, userId, sessionId, qc]);

  return { status, configured: !!origin, configError: config.gamesRealtime.error, playersAway: away };
}
