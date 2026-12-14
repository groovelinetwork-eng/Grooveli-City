"use client";

/**
 * Game invitations: the pending list (Games Hub and /games/invitations) and
 * notification links (/city?gameSession=…&invite=…, which the web app
 * forwards to /games/invitations with the same query).
 *
 * - Accepting is always an explicit press of Accept (POST …/join). Opening a
 *   link never joins, declines or starts anything.
 * - A link's ids are untrusted: they are validated, and only matched against
 *   the signed-in account's own invitations and games. The session itself is
 *   never fetched for an invitee (the backend shows a session only to its
 *   players), and nothing about the invitation is shown before sign-in.
 * - After accepting, the player is taken to the table. Coming back (Back,
 *   refresh) finds them already at the table, so it cannot be joined twice.
 * - The backend has no expiry for invitations; one disappears when the table
 *   starts, fills, is cancelled, or is declined. Those cases can't be told
 *   apart from outside, so they share one "no longer available" message.
 */
import { useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  isPlayableGameId,
  parseGameInviteLink,
  type GameInvitation,
} from "@grooveli/frontend-domain/api";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  InfoNotice,
  LinkButton,
  LoadingState,
  MockNotice,
} from "@/components/ui/primitives";
import { GameNav } from "@/components/games/game-shell";
import { GameCardArt } from "@/components/games/hub/hub-art";
import { useOptionalAuth } from "@/lib/auth/api-auth";
import { config } from "@/lib/config";
import { gamePlayPath, hasWebGameplay } from "@/lib/games/catalogue";
import {
  useGameInvitations,
  useGameLobby,
  useMyGameSessions,
} from "@/lib/games/hooks";
import {
  acceptFeedback,
  declineFeedback,
  formatSentAt,
  gameName,
  resolveInviteLink,
  summariseSession,
} from "@/lib/games/hub";
import type { ActionFeedback } from "@/lib/games/multiplayer";

export const INVITATIONS_PATH = "/games/invitations";

/** Accept/decline for a list of invitations. One answer at a time; nothing is resent. */
/** `empty` is shown in place of the list, so feedback about the last answer stays visible after the list empties. */
export function InvitationList({
  invitations,
  focusId,
  compact = false,
  empty,
}: {
  invitations: readonly GameInvitation[];
  focusId?: string | null;
  compact?: boolean;
  empty?: ReactNode;
}) {
  const router = useRouter();
  const lobby = useGameLobby();
  const [working, setWorking] = useState<{
    id: string;
    what: "accept" | "decline";
  } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // Declined here: hidden at once, so the answer can't be sent twice before the refreshed list arrives.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);

  async function accept(inv: GameInvitation) {
    if (working || opening) return;
    setWorking({ id: inv.inviteId, what: "accept" });
    setFeedback(null);
    try {
      const out = await lobby.join(inv.sessionId);
      if (out.status === "applied") {
        setOpening(inv.inviteId);
        router.push(gamePlayPath(out.value.gameId, out.value.sessionId));
        return;
      }
      setFeedback(acceptFeedback(out));
    } catch {
      setFeedback({
        tone: "error",
        text: "The invitation could not be accepted. You have not joined the table.",
      });
    } finally {
      setWorking(null);
    }
  }

  async function decline(inv: GameInvitation) {
    if (working || opening) return;
    setWorking({ id: inv.inviteId, what: "decline" });
    setFeedback(null);
    try {
      const out = await lobby.decline(inv.inviteId);
      if (
        out.status === "applied" ||
        (out.status === "rejected" && out.error.category === "not-found")
      )
        setAnswered((prev) => new Set(prev).add(inv.inviteId));
      setFeedback(
        out.status === "applied"
          ? {
              tone: "info",
              text: `You declined the ${gameName(inv.gameId)} invitation from ${inv.from.displayName.trim() || "your connection"}.`,
            }
          : declineFeedback(out),
      );
    } catch {
      setFeedback({
        tone: "error",
        text: "The invitation could not be declined right now.",
      });
    } finally {
      setWorking(null);
    }
  }

  const open = invitations.filter((i) => !answered.has(i.inviteId));
  const ordered = focusId
    ? [
        ...open.filter((i) => i.inviteId === focusId),
        ...open.filter((i) => i.inviteId !== focusId),
      ]
    : open;
  return (
    <div className="stack" style={{ ["--gap" as string]: "10px" }}>
      <div role="status" aria-live="polite">
        {feedback ? (
          <InfoNotice tone={feedback.tone}>{feedback.text}</InfoNotice>
        ) : null}
      </div>
      {ordered.length === 0 ? (empty ?? null) : null}
      {ordered.length ? (
        <ul
          className={`hub-invitations${compact ? " is-compact" : ""}`}
          aria-label="Game invitations"
          data-testid="invitation-list"
        >
          {ordered.map((inv) => {
            const name = gameName(inv.gameId);
            const from = inv.from.displayName.trim() || "A connection";
            const sent = formatSentAt(inv.createdAt);
            const web =
              isPlayableGameId(inv.gameId) && hasWebGameplay(inv.gameId);
            const busyHere = working?.id === inv.inviteId;
            return (
              <li
                key={inv.inviteId}
                className={`card hub-invitation${inv.inviteId === focusId ? " is-focus" : ""}`}
                data-testid={`invitation-${inv.inviteId}`}
              >
                <GameCardArt gameId={inv.gameId} size="thumb" />
                <div className="hub-invitation-body">
                  <h3>
                    {from} invited you to {name}
                  </h3>
                  <p className="small muted">
                    {inv.players} of {inv.maxPlayers} seats taken
                    {sent ? ` · sent ${sent}` : ""}
                  </p>
                  {web ? null : (
                    <p className="small">
                      {name} can&apos;t be played on the Grooveli website yet.
                    </p>
                  )}
                </div>
                <div className="hub-invitation-actions">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void accept(inv)}
                    pending={
                      (busyHere && working?.what === "accept") ||
                      opening === inv.inviteId
                    }
                    disabled={!web || (!!working && !busyHere) || !!opening}
                    aria-label={`Accept ${from}'s ${name} invitation`}
                    data-testid="accept-invitation"
                  >
                    {opening === inv.inviteId ? "Opening the table…" : "Accept"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void decline(inv)}
                    pending={busyHere && working?.what === "decline"}
                    disabled={(!!working && !busyHere) || !!opening}
                    aria-label={`Decline ${from}'s ${name} invitation`}
                    data-testid="decline-invitation"
                  >
                    Decline
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** The signed-in account's invitations, or the reason they can't be shown. */
export function PendingInvitations({
  compact = false,
  limit,
}: {
  compact?: boolean;
  limit?: number;
}) {
  const invitations = useGameInvitations();
  if (invitations.isPending)
    return <LoadingState label="Checking your invitations" rows={1} />;
  if (invitations.isError)
    return (
      <ErrorState
        title="We couldn't load your invitations"
        retry={() => void invitations.refetch()}
      >
        <p className="small">Nothing has been accepted or declined.</p>
      </ErrorState>
    );
  const all = invitations.data ?? [];
  const shown = limit ? all.slice(0, limit) : all;
  return (
    <>
      <InvitationList
        invitations={shown}
        compact={compact}
        empty={
          <p className="small muted">
            No invitations right now. When a connection invites you to a game,
            it appears here.
          </p>
        }
      />
      {limit && all.length > limit ? (
        <LinkButton href={INVITATIONS_PATH} size="sm">
          See all {all.length} invitations
        </LinkButton>
      ) : null}
    </>
  );
}

// ── /games/invitations (also the target of notification links) ────────────
export function InvitationsPage() {
  const params = useSearchParams();
  const auth = useOptionalAuth();
  const raw = params.get("gameSession");
  const link = parseGameInviteLink(params);
  // Only validated ids are ever put back into a URL (sign-in return path).
  const here = link
    ? `${INVITATIONS_PATH}?gameSession=${encodeURIComponent(link.sessionId)}${link.inviteId ? `&invite=${encodeURIComponent(link.inviteId)}` : ""}`
    : INVITATIONS_PATH;
  const badLink = raw !== null && !link;

  let body;
  if (config.dataMode !== "api") {
    body = (
      <MockNotice title="Demo mode">
        Game invitations come from the live Grooveli Games service. This demo
        build has no game server, so there are no invitations to answer.
      </MockNotice>
    );
  } else if (
    !auth ||
    auth.status === "loading" ||
    auth.status === "revalidating"
  ) {
    body = <LoadingState label="Checking your session" rows={2} />;
  } else if (auth.status === "unavailable" || auth.status === "error") {
    body = (
      <ErrorState
        title="We can't confirm your session right now"
        retry={() => void auth.refresh()}
      >
        <p className="small">
          Grooveli could not be reached. Nothing has been accepted or declined.
        </p>
      </ErrorState>
    );
  } else if (auth.status !== "authenticated" || !auth.session) {
    body = (
      <div className="stack">
        <p className="muted">
          {link
            ? "Sign in to see this game invitation."
            : "Sign in to see your game invitations."}{" "}
          Invitations are only shown to the account they were sent to.
        </p>
        <div>
          <LinkButton
            href={`/login?next=${encodeURIComponent(here)}`}
            variant="primary"
          >
            Sign in
          </LinkButton>
        </div>
      </div>
    );
  } else {
    body = (
      <SignedInInvitations
        key={auth.session.user.id}
        viewerId={auth.session.user.id}
        link={link}
        badLink={badLink}
      />
    );
  }

  return (
    <div className="container section game-page" style={{ maxWidth: 860 }}>
      <GameNav />
      <h1 style={{ marginBottom: 12 }}>Game invitations</h1>
      {body}
    </div>
  );
}

function SignedInInvitations({
  viewerId,
  link,
  badLink,
}: {
  viewerId: string;
  link: { sessionId: string; inviteId: string | null } | null;
  badLink: boolean;
}) {
  const invitations = useGameInvitations();
  const mine = useMyGameSessions(["waiting", "active"]);
  const all = invitations.data ?? [];
  const resolved =
    link && invitations.isSuccess && mine.isSuccess
      ? resolveInviteLink(link, all, mine.data ?? [])
      : null;
  const focusId =
    resolved?.kind === "pending" ? resolved.invitation.inviteId : null;

  return (
    <div className="stack">
      {badLink ? (
        <InfoNotice>
          <strong>This invitation link isn&apos;t valid.</strong> It may be
          incomplete. Your current invitations are below.
        </InfoNotice>
      ) : null}
      {link && !resolved && (invitations.isPending || mine.isPending) ? (
        <LoadingState label="Finding this invitation" rows={1} />
      ) : null}
      {resolved?.kind === "joined" ? (
        <InfoNotice>
          <span data-testid="invite-link-joined">
            <strong>
              You&apos;re already at this {gameName(resolved.session.gameId)}{" "}
              table.
            </strong>{" "}
            {summariseSession(resolved.session, viewerId).status}.{" "}
          </span>
          <LinkButton
            href={gamePlayPath(
              resolved.session.gameId,
              resolved.session.sessionId,
            )}
            size="sm"
            variant="primary"
          >
            {resolved.session.status === "waiting"
              ? "Open lobby"
              : "Open the game"}
          </LinkButton>
        </InfoNotice>
      ) : null}
      {resolved?.kind === "unavailable" ? (
        <InfoNotice>
          <span data-testid="invite-link-unavailable">
            <strong>This invitation is no longer available.</strong> The table
            may have started, filled up or been cancelled, or the invitation was
            declined. Nothing has been joined.
          </span>
        </InfoNotice>
      ) : null}
      {resolved?.kind === "pending" ? (
        <p role="status" className="small" data-testid="invite-link-pending">
          Here is the invitation you opened. Accept to join the table, or
          decline it. Nothing happens until you choose.
        </p>
      ) : null}
      <section className="stack" aria-labelledby="pending-invitations">
        <div className="row-between">
          <h2 id="pending-invitations">Pending invitations</h2>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void Promise.all([invitations.refetch(), mine.refetch()])
            }
            pending={invitations.isFetching}
            aria-label="Refresh invitations"
          >
            Refresh
          </Button>
        </div>
        {invitations.isPending ? (
          <LoadingState label="Checking your invitations" rows={2} />
        ) : invitations.isError ? (
          <ErrorState
            title="We couldn't load your invitations"
            retry={() => void invitations.refetch()}
          >
            <p className="small">Nothing has been accepted or declined.</p>
          </ErrorState>
        ) : (
          <InvitationList
            invitations={all}
            focusId={focusId}
            empty={
              <EmptyState title="No pending invitations">
                <p className="small muted">
                  When a connection invites you to a game, it appears here and
                  in your notifications.
                </p>
              </EmptyState>
            }
          />
        )}
        <p className="small muted">
          Invitations stay until the table starts, fills up or is cancelled.{" "}
          <Badge>Up to 100</Badge> newest are shown.
        </p>
      </section>
    </div>
  );
}
