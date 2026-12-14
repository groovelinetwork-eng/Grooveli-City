'use client';

/**
 * The die. It only ever shows a value the server sent: the roll waiting to
 * be used, or the last roll. While a roll request is in flight it shows a
 * blank, tumbling die (no pips), so the animation can never suggest a result;
 * with reduced motion it stays still. Nothing here produces a number.
 */
import type { LudoColour } from '@/lib/games/ludo';

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[30, 30], [70, 70]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[30, 30], [70, 30], [30, 70], [70, 70]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[30, 26], [70, 26], [30, 50], [70, 50], [30, 74], [70, 74]],
};

export function LudoDice({ value, rolling, current, colour }: { value: number | null; rolling: boolean; current: boolean; colour: LudoColour | null }) {
  const label = rolling ? 'Rolling the die' : value ? `Die showing ${value}${current ? '' : ' (last roll)'}` : 'Die not rolled yet';
  return (
    <div className={`ludo-die${rolling ? ' is-rolling' : ''}${current ? ' is-current' : ''}${colour ? ` is-${colour}` : ''}`} role="img" aria-label={label} data-testid="ludo-die" data-value={rolling ? '' : (value ?? '')}>
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <rect x="6" y="10" width="88" height="88" rx="18" className="ludo-die-edge" />
        <rect x="6" y="4" width="88" height="88" rx="18" className="ludo-die-face" />
        {!rolling && value
          ? PIPS[value]!.map(([x, y], i) => <circle key={i} cx={x} cy={y - 2} r="8.5" className="ludo-die-pip" />)
          : null}
        {!rolling && !value ? (
          <text x="50" y="62" textAnchor="middle" className="ludo-die-blank">
            ?
          </text>
        ) : null}
      </svg>
    </div>
  );
}
