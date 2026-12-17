'use client';

/**
 * Winner celebration drawn over the Ludo board: a few firework bursts in the
 * winner's colour, gold and white, and a banner with the winner's name. It
 * plays once (about four seconds) and removes itself; nothing loops. With
 * reduced motion only the banner shows, without movement. Decorative: the
 * result itself is announced and shown in the result card.
 */
import { useEffect, useRef, type CSSProperties } from 'react';
import { COLOUR_LABEL, type LudoColour } from '@/lib/games/ludo';

export const FIREWORKS_MS = 4_200;

/** Burst centres (percent of the board) and start delays (seconds). */
const BURSTS = [
  { x: 28, y: 30, delay: 0 },
  { x: 72, y: 26, delay: 0.35 },
  { x: 50, y: 52, delay: 0.75 },
  { x: 22, y: 68, delay: 1.15 },
  { x: 76, y: 66, delay: 1.5 },
  { x: 50, y: 22, delay: 1.95 },
] as const;
const SPARKS = 14;
const TONES = ['winner', 'gold', 'white'] as const;

export function LudoFireworks({ colour, winnerName, allHome, reducedMotion, onDone }: { colour: LudoColour; winnerName: string; allHome: boolean; reducedMotion: boolean; onDone: () => void }) {
  // Plays once: the timer starts on mount and isn't reset by re-renders.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), FIREWORKS_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className={`ludo-fireworks is-${colour}${reducedMotion ? ' is-still' : ''}`} aria-hidden="true" data-testid="ludo-fireworks">
      {reducedMotion
        ? null
        : BURSTS.map((b, i) => (
            <span key={i} className="ludo-burst" style={{ left: `${b.x}%`, top: `${b.y}%`, ['--delay' as string]: `${b.delay}s` } as CSSProperties}>
              <span className="ludo-burst-flash" />
              {Array.from({ length: SPARKS }, (_, k) => {
                const angle = (k / SPARKS) * Math.PI * 2 + i * 0.4;
                const reach = 15 + ((k * 7 + i * 3) % 5) * 2.4; // % of the board, varied per spark
                return (
                  <span
                    key={k}
                    className={`ludo-spark is-${TONES[(k + i) % TONES.length]}`}
                    style={{ ['--dx' as string]: `${(Math.cos(angle) * reach).toFixed(2)}cqw`, ['--dy' as string]: `${(Math.sin(angle) * reach).toFixed(2)}cqw` } as CSSProperties}
                  />
                );
              })}
            </span>
          ))}
      <p className="ludo-winner-banner">
        <strong>{winnerName}</strong> {winnerName === 'You' ? 'win' : 'wins'}!
        <span className="ludo-winner-colour">{allHome ? `${COLOUR_LABEL[colour]} brought every token home` : `${COLOUR_LABEL[colour]} takes the game`}</span>
      </p>
    </div>
  );
}
