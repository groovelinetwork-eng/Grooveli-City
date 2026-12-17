import { memo, useRef, useState, type MutableRefObject } from 'react';
import type { Group } from 'three';
import { useActiveFrame } from './sceneActive';
import { Html } from '@react-three/drei';
import type { PresenceProjection } from '@grooveli/frontend-domain/public';
import { Avatar } from './Avatar';
import { PERSON_SCALE } from './Ambient';
import type { LabelPortal } from './labels';
import { groundHeight } from '../world/layout';
import type { PlayerState } from './Player';

/** Name labels appear only for people near the player, keeping the reference view uncluttered. */
export const PRESENCE_LABEL_RADIUS = 7;
/** Live players are labelled from further away: they are the people you can meet. */
export const LIVE_LABEL_RADIUS = 14;
/** Beyond this jump a figure is placed directly instead of walking (e.g. a player entered a building elsewhere). */
const TELEPORT_DISTANCE = 12;
/** Walking speed (units/s) used to glide between position updates (they arrive at most twice a second). */
const GLIDE_SPEED = 5.5;

/**
 * Other people in the city. Live players (from the backend presence channel)
 * carry their own name and avatar; simulated ones (mock mode) carry an
 * explicit "SIM" tag so they can't be mistaken for live players. Updates
 * arrive at most twice a second, so each figure walks smoothly to its latest
 * position instead of jumping.
 */
export function PresenceAvatars({
  people,
  labels,
  labelPortal,
  player,
  reducedMotion = false,
}: {
  people: PresenceProjection[];
  labels: boolean;
  labelPortal: LabelPortal;
  player: MutableRefObject<PlayerState>;
  reducedMotion?: boolean;
}) {
  const [near, setNear] = useState<Set<string>>(() => new Set());
  const last = useRef(0);
  useActiveFrame(({ clock }) => {
    if (!labels || clock.elapsedTime - last.current < 0.3) return;
    last.current = clock.elapsedTime;
    const p = player.current.pos;
    const next = new Set(people.filter((x) => Math.hypot(x.position.x - p.x, x.position.z - p.z) <= (x.source === 'live' ? LIVE_LABEL_RADIUS : PRESENCE_LABEL_RADIUS)).map((x) => x.id));
    setNear((prev) => (prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : next));
  });
  return (
    <group>
      {people.map((p) => (
        <PresenceFigure key={p.id} person={p} label={labels && near.has(p.id)} labelPortal={labelPortal} reducedMotion={reducedMotion} />
      ))}
    </group>
  );
}

const PresenceFigure = memo(function PresenceFigure({ person, label, labelPortal, reducedMotion }: { person: PresenceProjection; label: boolean; labelPortal: LabelPortal; reducedMotion: boolean }) {
  const group = useRef<Group>(null);
  const motion = useRef(0);
  const pos = useRef({ x: person.position.x, z: person.position.z });
  const target = person.position;

  useActiveFrame((_, delta) => {
    const g = group.current;
    if (!g) return;
    const dx = target.x - pos.current.x;
    const dz = target.z - pos.current.z;
    const dist = Math.hypot(dx, dz);
    if (reducedMotion || dist > TELEPORT_DISTANCE) {
      pos.current = { x: target.x, z: target.z };
      motion.current = 0;
    } else if (dist > 0.02) {
      const step = Math.min(dist, GLIDE_SPEED * Math.min(delta, 0.1));
      pos.current = { x: pos.current.x + (dx / dist) * step, z: pos.current.z + (dz / dist) * step };
      g.rotation.y = Math.atan2(dx, dz);
      motion.current = Math.min(1, motion.current + delta * 4);
    } else {
      motion.current = Math.max(0, motion.current - delta * 4);
    }
    g.position.set(pos.current.x, groundHeight(pos.current), pos.current.z);
  });

  const live = person.source === 'live';
  return (
    <group ref={group} position={[pos.current.x, groundHeight(pos.current), pos.current.z]}>
      <Avatar avatar={person.avatar} scale={PERSON_SCALE * 0.95} motion={motion} still={reducedMotion} />
      {label ? (
        <Html portal={labelPortal} position={[0, 3.2, 0]} center zIndexRange={[10, 0]} className={`label label-presence${live ? ' is-live' : ''}`} aria-hidden="true">
          {live ? person.displayName : person.displayName.split(' ')[0]} {live ? null : <span className="sim-tag">SIM</span>}
        </Html>
      ) : null}
    </group>
  );
});
