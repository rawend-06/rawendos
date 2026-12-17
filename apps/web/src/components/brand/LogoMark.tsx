import { useId } from 'react';

/**
 * Het RawendOS-symbool. Zelfde tekening als apps/web/brand/logo-mark.svg
 * (de bron voor favicon en app-iconen): wijzig ze samen.
 */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const tile = `${id}-tile`;
  const shine = `${id}-shine`;
  const orbit = `${id}-orbit`;
  const cut = `${id}-cut`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={tile} x1="6" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6A8BFF" />
          <stop offset="0.55" stopColor="#3B5BF5" />
          <stop offset="1" stopColor="#1E2FB8" />
        </linearGradient>
        <linearGradient id={shine} x1="32" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={orbit} x1="12" y1="44" x2="52" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#C3D2FF" />
          <stop offset="1" stopColor="#7DF3FF" />
        </linearGradient>
        <mask id={cut} maskUnits="userSpaceOnUse" x="-16" y="-16" width="96" height="96">
          <rect x="-16" y="-16" width="96" height="96" fill="#fff" />
          <path d="M10 32A22 5 0 0 0 54 32" fill="none" stroke="#000" strokeWidth="5.4" />
        </mask>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="17" fill={`url(#${tile})`} />
      <rect x="2" y="2" width="60" height="60" rx="17" fill={`url(#${shine})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="16.25" stroke="#fff" strokeOpacity="0.18" strokeWidth="1.5" />
      <g transform="rotate(-32 32 32)">
        <ellipse cx="32" cy="32" rx="22" ry="5" fill="none" stroke={`url(#${orbit})`} strokeWidth="3.2" />
        <circle cx="32" cy="32" r="9" fill="#fff" mask={`url(#${cut})`} />
        <path d="M10 32A22 5 0 0 0 54 32" fill="none" stroke={`url(#${orbit})`} strokeWidth="3.2" />
        <circle cx="54" cy="32" r="3.6" fill="#7DF3FF" />
      </g>
    </svg>
  );
}

/** Symbool met de woordnaam "RawendOS". */
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ''}`}>
      <LogoMark size={size} className="shrink-0 drop-shadow-[0_4px_14px_rgba(59,91,245,0.45)]" />
      <span className="text-[1.05rem] font-semibold tracking-[-0.02em] text-fg">
        Rawend<span className="text-gradient font-bold">OS</span>
      </span>
    </span>
  );
}
