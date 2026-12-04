import { useId } from 'react'

/** ছ (chho), the first letter of ছবি ("picture"), sliced by a cut. Same artwork as public/favicon.svg. */
const CHHO = 'M616 -103Q530 -61 451.5 -34.0Q373 -7 294.5 8.5Q216 24 128 29L141 155Q165 150 200.5 147.0Q236 144 268 144Q334 144 377.0 160.5Q420 177 441.0 207.0Q462 237 462 276Q462 325 428 349Q421 353 413 357Q410 316 388 280Q362 236 317.0 208.5Q272 181 216 181Q133 181 90.5 227.0Q48 273 48 369V510H-10V634H671V510H197V499Q202 489 209 483Q226 467 266 467Q286 467 313.5 468.5Q341 470 359 470Q429 470 477.0 453.0Q525 436 554.0 407.0Q583 378 596.5 342.0Q610 306 610 269Q610 194 571 142Q542 103 496 78Q522 72 546 65Q614 44 661 20ZM197 397Q197 396 198 394Q198 386 198 377V328Q198 307 203.5 298.0Q209 289 223 289Q238 289 250.0 299.5Q262 310 270.0 325.0Q278 340 278 353Q278 364 272.0 368.0Q266 372 251 373Q220 377 201 394Q199 395 197 397Z'
const CHHO_TRANSFORM = 'translate(62.56 183.57) scale(0.198 -0.198)'
const CUT_UPPER = '-237.4,298.7 493.4,-26.7 330.7,-392.1 -400.1,-66.7'
const CUT_LOWER = '-237.4,298.7 493.4,-26.7 656.1,338.7 -74.7,664.1'

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  // Unique ids: the mark can appear several times on one page (header, footer).
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const g = `cc-g-${id}`
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FACC15" />
          <stop offset="0.55" stopColor="#F97316" />
          <stop offset="1" stopColor="#EC4899" />
        </linearGradient>
        <clipPath id={`${g}-up`}>
          <polygon points={CUT_UPPER} />
        </clipPath>
        <clipPath id={`${g}-lo`}>
          <polygon points={CUT_LOWER} />
        </clipPath>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="60" fill="#0B0B12" />
      <rect x="11" y="11" width="234" height="234" rx="57" fill="none" stroke={`url(#${g})`} strokeWidth="6" />
      <g clipPath={`url(#${g}-lo)`} fill="#F5F5F4">
        <path d={CHHO} transform={CHHO_TRANSFORM} />
      </g>
      <g clipPath={`url(#${g}-up)`}>
        <g transform="translate(5.17 -5.59)" fill={`url(#${g})`}>
          <path d={CHHO} transform={CHHO_TRANSFORM} />
        </g>
      </g>
    </svg>
  )
}

/** "ChhobiCut" set in the display face, with "Cut" in the brand gradient. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`font-display font-bold tracking-tight ${className ?? ''}`}>
      Chhobi<span className="oc-gradient-text">Cut</span>
    </span>
  )
}
