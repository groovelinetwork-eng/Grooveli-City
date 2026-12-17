import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { PresenceProjection } from '@grooveli/frontend-domain/public';
import { connectLivePresence, createPresenceTicket, type LivePresenceConnection, type LivePresenceState } from '@grooveli/frontend-domain/api';
import { cityConfig } from './config';
import { cityApiClient } from '../services/api';
import { districtAt, type Vec2 } from '../world/layout';
import type { PlayerState } from '../scene/Player';

/** How often the city reports where you are (the client sends at most every 550 ms, and only changes or a keepalive). */
const REPORT_MS = 600;

/**
 * What the HUD says about other players:
 * - `mock`: mock mode (simulated people only);
 * - `not-configured` / `misconfigured`: no valid VITE_REALTIME_ORIGIN;
 * - `guest`: not signed in (the presence channel needs an account);
 * - otherwise the live channel's own state.
 */
export type LivePresenceView = 'mock' | 'not-configured' | 'misconfigured' | 'guest' | LivePresenceState;

export function livePresenceText(view: LivePresenceView, count: number): string | null {
  switch (view) {
    case 'open':
      return count === 1 ? '1 player online' : `${count} players online`;
    case 'connecting':
    case 'reconnecting':
      return 'Connecting to players…';
    case 'not-configured':
      return 'Live players not set up';
    case 'misconfigured':
      return 'Live players misconfigured';
    case 'guest':
    case 'signed-out':
      return 'Sign in to see players';
    case 'replaced':
      return 'City open in another tab';
    case 'unavailable':
      return 'Live players unavailable';
    case 'failed':
      return 'Players offline · reload to retry';
    default:
      return null;
  }
}

/**
 * Live presence for a signed-in visitor in API mode: connects to the backend
 * presence channel, reports the player's district, position and status, and
 * hands every visible player to `onPeople`. Nothing is simulated here.
 */
export function useLivePresence({
  enabled,
  running,
  signedIn,
  player,
  inside,
  onPeople,
}: {
  /** API mode. */
  enabled: boolean;
  /** The 3D city is running (not the directory fallback). */
  running: boolean;
  signedIn: boolean;
  player: MutableRefObject<PlayerState>;
  /** Inside a building: you are reported at the street spot you entered from, as "in-building". */
  inside: boolean;
  onPeople: (people: PresenceProjection[]) => void;
}): LivePresenceView {
  const origin = cityConfig.realtimeOrigin;
  const active = enabled && running && signedIn && !!origin?.ok;
  const [state, setState] = useState<LivePresenceState>('connecting');
  const connection = useRef<LivePresenceConnection | null>(null);
  const people = useRef(onPeople);
  people.current = onPeople;

  useEffect(() => {
    if (!active || !origin?.ok) return;
    setState('connecting');
    const conn = connectLivePresence({
      origin: origin.origin,
      getTicket: (signal) => createPresenceTicket(cityApiClient, signal),
      onPeople: (list) => people.current(list),
      // 'closed' only follows our own close() (unmount, sign-out): the next state comes from the next connection.
      onState: (next) => next !== 'closed' && setState(next),
    });
    connection.current = conn;
    return () => {
      conn.close();
      connection.current = null;
      people.current([]);
    };
  }, [active, origin]);

  // Report where you are. Outside: the live position; inside a building: the last street position.
  const street = useRef<Vec2 | null>(null);
  const previous = useRef<Vec2 | null>(null);
  useEffect(() => {
    if (!active) return;
    const report = () => {
      const conn = connection.current;
      if (!conn) return;
      const pos = player.current.pos;
      if (!inside) street.current = { x: pos.x, z: pos.z };
      const at = street.current ?? { x: pos.x, z: pos.z };
      const moved = !!previous.current && Math.hypot(at.x - previous.current.x, at.z - previous.current.z) > 0.05;
      previous.current = at;
      conn.update({ district: districtAt(at) ?? 'plaza', position: at, status: inside ? 'in-building' : moved ? 'exploring' : 'idle' });
    };
    report();
    const id = setInterval(report, REPORT_MS);
    return () => clearInterval(id);
  }, [active, inside, player]);

  if (!enabled) return 'mock';
  if (!origin) return 'not-configured';
  if (!origin.ok) return 'misconfigured';
  if (!signedIn) return 'guest';
  return state;
}
