import { cn } from '@/lib/utils'

/** Animation-paper peg holes: round, wide slot, round. */
export function PegHoles({ className }: { className?: string }) {
  const hole = 'bg-ink-0 shadow-[inset_0_1px_2px_rgb(0_0_0/0.8),0_1px_0_var(--rule)]'
  return (
    <div aria-hidden className={cn('flex items-center gap-2', className)}>
      <span className={cn('size-2.5 rounded-full', hole)} />
      <span className={cn('h-2.5 w-9 rounded-full', hole)} />
      <span className={cn('size-2.5 rounded-full', hole)} />
    </div>
  )
}

/** Thin registration "+" marks at the four corners of a frame. */
export function Crosshairs({ className, inset = -10 }: { className?: string; inset?: number }) {
  const positions = [
    { top: inset, left: inset },
    { top: inset, right: inset },
    { bottom: inset, left: inset },
    { bottom: inset, right: inset },
  ]
  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0', className)}>
      {positions.map((pos, i) => (
        <span key={i} className="absolute size-3" style={pos}>
          <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-graphite/60" />
          <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-graphite/60" />
        </span>
      ))}
    </div>
  )
}

export function SectionHeading({
  eyebrow,
  title,
  action,
  id,
}: {
  eyebrow?: string
  title: string
  action?: React.ReactNode
  id?: string
}) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        {eyebrow ? <p className="font-condensed text-sm uppercase tracking-wide text-graphite">{eyebrow}</p> : null}
        <h2 id={id} className="font-expanded text-2xl font-bold text-balance md:text-3xl">
          {title}
        </h2>
      </div>
      {action}
    </div>
  )
}
