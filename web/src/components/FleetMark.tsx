import { useId } from 'react';

export type MarkState = 'idle' | 'working' | 'attention' | 'offline';

// One lap of the orbit, in seconds, per state: the fleet sails faster the busier it is, and stops when the server is gone.
const LAP: Record<MarkState, number> = { idle: 11, working: 3.6, attention: 6, offline: 0 };
const ORBIT = 'M2 20a18 7 0 1 0 36 0a18 7 0 1 0-36 0';
// Three orbits, tilted like an atom's. Each ship starts at a different point of its lap.
const SHIPS = [{ tilt: 0, r: 1.9, begin: 0, speed: 1 }, { tilt: 60, r: 1.6, begin: -3.4, speed: 1.35 }, { tilt: 120, r: 1.4, begin: -7, speed: 0.8 }];
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The Fleet mark: a hexagonal hull around an "F", with three ships on their own orbits.
 * The ships' pace follows the fleet (see `LAP`), the hull breathes, a highlight sweeps the F, and an attention state
 * turns one ship warm. The CSS side is `.fleet-mark` in styles.css; both stop under reduced motion.
 */
export function FleetMark({ size = 28, state = 'idle', className = '' }: { size?: number; state?: MarkState; className?: string }) {
  const id = useId().replace(/:/g, '');
  const lap = LAP[state];
  const move = lap > 0 && !reduced();
  return (
    <svg className={`fleet-mark ${className}`} data-state={state} width={size} height={size} viewBox="0 0 40 40" role="img" aria-label="Fleet" fill="none" overflow="visible">
      <defs>
        <linearGradient id={`${id}-g`} x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--mark-a)' }} />
          <stop offset="1" style={{ stopColor: 'var(--mark-b)' }} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="20" cy="20" r="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--mark-a)' }} stopOpacity="0.5" />
          <stop offset="1" style={{ stopColor: 'var(--mark-b)' }} stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}-f`}><path d="M14.6 12.4h11.2v3.2h-7.5v3.3h6v3.1h-6v6.4h-3.7Z" /></clipPath>
      </defs>
      <circle className="mark-glow" cx="20" cy="20" r="19" fill={`url(#${id}-glow)`} />
      {SHIPS.map((s, i) => (
        <g key={i} transform={`rotate(${s.tilt} 20 20)`}>
          <path className="mark-track" d={ORBIT} />
          <circle className={`mark-ship${i === 2 ? ' alt' : ''}`} r={s.r} cx="0" cy="0" transform="translate(2 20)">
            {move && <animateMotion dur={`${lap / s.speed}s`} begin={`${s.begin}s`} repeatCount="indefinite" path={ORBIT.replace('M2 20', 'M0 0')} />}
          </circle>
        </g>
      ))}
      <path className="mark-hull" d="M20 4.2 33.7 12.1v15.8L20 35.8 6.3 27.9V12.1Z" stroke={`url(#${id}-g)`} strokeWidth="1.8" strokeLinejoin="round" fill="var(--mark-fill)" />
      <path className="mark-f" d="M14.6 12.4h11.2v3.2h-7.5v3.3h6v3.1h-6v6.4h-3.7Z" fill={`url(#${id}-g)`} />
      <g clipPath={`url(#${id}-f)`}><g className="mark-shine"><rect x="6" y="8" width="6" height="26" fill="#fff" transform="skewX(-20)" /></g></g>
    </svg>
  );
}

/** The mark with the wordmark beside it, for the title bar. */
export function FleetLogo({ state, size = 34 }: { state: MarkState; size?: number }) {
  return (
    <span className="fleet-logo">
      <FleetMark size={size} state={state} />
      <span className="brand">FLEET</span>
    </span>
  );
}
