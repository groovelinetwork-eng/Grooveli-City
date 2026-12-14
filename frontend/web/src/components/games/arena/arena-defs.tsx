/**
 * Shared SVG paint servers for the Games Arena: the gradients that give the
 * chess pieces, draughts discs, Ludo tokens and Movers crates their
 * dimensional look. Rendered once by the games layout; the CSS refers to them
 * as `fill: url(#ga-…) <fallback colour>`, so a piece drawn without them (unit
 * tests, a missing reference) still shows its flat colour.
 *
 * Zero-size and positioned off-flow (not display:none, which would stop some
 * browsers from painting the gradients).
 */
const stop = (offset: string, color: string, opacity?: number) => <stop offset={offset} stopColor={color} stopOpacity={opacity} />;

export function ArenaDefs() {
  return (
    <svg className="arena-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {/* Chess pieces: lit from the upper left. */}
        <linearGradient id="ga-ivory" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#fffdf7')}
          {stop('0.45', '#f1e6d0')}
          {stop('1', '#c4ab82')}
        </linearGradient>
        <linearGradient id="ga-ebony" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#5d6478')}
          {stop('0.4', '#2b3142')}
          {stop('1', '#0c0f17')}
        </linearGradient>
        {/* Draughts discs: domed faces and darker rims. */}
        <radialGradient id="ga-disc-ivory" cx="0.38" cy="0.32" r="0.75">
          {stop('0', '#fffaf0')}
          {stop('0.6', '#efdfc0')}
          {stop('1', '#c9a774')}
        </radialGradient>
        <radialGradient id="ga-disc-ebony" cx="0.38" cy="0.32" r="0.75">
          {stop('0', '#626a80')}
          {stop('0.55', '#2a3041')}
          {stop('1', '#0b0e15')}
        </radialGradient>
        <linearGradient id="ga-rim-ivory" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#cfb486')}
          {stop('1', '#8a6a3c')}
        </linearGradient>
        <linearGradient id="ga-rim-ebony" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#1c2130')}
          {stop('1', '#040508')}
        </linearGradient>
        <linearGradient id="ga-gold" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#ffe9a3')}
          {stop('0.55', '#f3bd36')}
          {stop('1', '#b7801a')}
        </linearGradient>
        {/* Ludo tokens. */}
        {(
          [
            ['red', '#ff8a8d', '#e5484d', '#9e2227'],
            ['green', '#7ee0a8', '#2fa66b', '#17603b'],
            ['yellow', '#ffe58a', '#f2b705', '#986f00'],
            ['blue', '#8dbdff', '#2f7de1', '#17478c'],
          ] as const
        ).map(([c, hi, mid, lo]) => (
          <radialGradient key={c} id={`ga-lu-${c}`} cx="0.36" cy="0.3" r="0.8">
            {stop('0', hi)}
            {stop('0.5', mid)}
            {stop('1', lo)}
          </radialGradient>
        ))}
        {/* Grooveli Movers warehouse. */}
        <linearGradient id="ga-crate" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#f2b76a')}
          {stop('0.5', '#d6913f')}
          {stop('1', '#a8692a')}
        </linearGradient>
        <linearGradient id="ga-crate-done" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#7fe0a6')}
          {stop('0.5', '#38a865')}
          {stop('1', '#1f7041')}
        </linearGradient>
        <linearGradient id="ga-wall-top" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#7b86c9')}
          {stop('1', '#5865ad')}
        </linearGradient>
        <linearGradient id="ga-wall-side" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#3d4886')}
          {stop('1', '#262f60')}
        </linearGradient>
        <linearGradient id="ga-floor" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#5a6582')}
          {stop('1', '#47516d')}
        </linearGradient>
        <linearGradient id="ga-floor-alt" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#535e7a')}
          {stop('1', '#414a64')}
        </linearGradient>
        <radialGradient id="ga-target" cx="0.5" cy="0.5" r="0.5">
          {stop('0', '#5ff5c0', 0.55)}
          {stop('0.7', '#1fd39a', 0.22)}
          {stop('1', '#1fd39a', 0)}
        </radialGradient>
        <linearGradient id="ga-shine" x1="0" y1="0" x2="0" y2="1">
          {stop('0', '#ffffff', 0.7)}
          {stop('1', '#ffffff', 0)}
        </linearGradient>
        {/* Rim light along a chess piece's lit (left) side. */}
        <linearGradient id="ga-rim" x1="0" y1="0" x2="1" y2="0">
          {stop('0', '#ffffff', 0.5)}
          {stop('0.3', '#ffffff', 0)}
        </linearGradient>
        {/* Ludo die face. */}
        <linearGradient id="ga-die" x1="0" y1="0" x2="1" y2="1">
          {stop('0', '#ffffff')}
          {stop('1', '#dfe3f2')}
        </linearGradient>
      </defs>
    </svg>
  );
}
