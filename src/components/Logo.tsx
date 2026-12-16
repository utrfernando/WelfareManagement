/** The WelfareHub mark: a flat lotus on a signal-gold disc. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className="shrink-0">
      <circle cx="20" cy="20" r="20" fill="#f9c22e" />
      <path d="M20 8.5c3.2 3.3 4.8 6.8 4.8 10.6 0 3.4-1.6 6.2-4.8 8.3-3.2-2.1-4.8-4.9-4.8-8.3 0-3.8 1.6-7.3 4.8-10.6Z" fill="#0d0f0e" />
      <path d="M8.8 18.2c4 .2 7.2 1.7 9.3 4.5 1.1 1.5 1.7 3.1 1.8 4.9-3.6.4-6.7-.6-8.9-3-1.5-1.7-2.1-3.8-2.2-6.4Zm22.4 0c-.1 2.6-.7 4.7-2.2 6.4-2.2 2.4-5.3 3.4-8.9 3 .1-1.8.7-3.4 1.8-4.9 2.1-2.8 5.3-4.3 9.3-4.5Z" fill="#0d0f0e" />
      <rect x="12" y="29.5" width="16" height="2.4" rx="1.2" fill="#0d0f0e" />
    </svg>
  )
}
