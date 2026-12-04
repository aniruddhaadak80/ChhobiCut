export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <defs>
        <linearGradient id="oc-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FACC15" />
          <stop offset="0.55" stopColor="#F97316" />
          <stop offset="1" stopColor="#EC4899" />
        </linearGradient>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="56" fill="#0B0B12" />
      <rect x="8" y="8" width="240" height="240" rx="56" fill="none" stroke="url(#oc-logo-g)" strokeWidth="8" />
      <path d="M100 62 L176 104 L100 146 Z" fill="url(#oc-logo-g)" />
      <rect x="52" y="168" width="64" height="22" rx="11" fill="#FACC15" />
      <rect x="124" y="168" width="80" height="22" rx="11" fill="#F5F5F4" />
      <rect x="84" y="200" width="88" height="18" rx="9" fill="#F5F5F4" opacity="0.55" />
    </svg>
  )
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`font-display font-bold tracking-tight ${className ?? ''}`}>
      Open<span className="oc-gradient-text">Captions</span>
    </span>
  )
}
