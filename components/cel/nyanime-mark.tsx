import { cn } from '@/lib/utils'

export function NyAnimeMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden
      className={cn('size-8 shrink-0 rounded-lg', className)}
    >
      <rect width="512" height="512" rx="112" fill="var(--ink-1)" />
      <rect
        x="8"
        y="8"
        width="496"
        height="496"
        rx="104"
        stroke="var(--paper)"
        strokeOpacity="0.14"
        strokeWidth="8"
      />
      <path d="M81 316V124H131L207 246V124H253V316H203L127 194V316H81Z" fill="var(--paper)" />
      <path
        d="M277 170H325L355 258L385 170H431L365 336C353 364 333 380 299 380H275V340H295C311 340 320 333 326 316L330 305L277 170Z"
        fill="var(--blueline)"
      />
      <rect x="81" y="348" width="50" height="16" rx="8" fill="var(--blueline)" />
      <rect x="142" y="348" width="50" height="16" rx="8" fill="var(--graphite)" fillOpacity="0.55" />
      <rect x="203" y="348" width="50" height="16" rx="8" fill="var(--graphite)" fillOpacity="0.28" />
    </svg>
  )
}
