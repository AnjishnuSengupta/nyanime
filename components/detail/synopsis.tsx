'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'

/** Clamped to ~4 lines; expands by animating grid-template-rows instead of height. */
export function Synopsis({ paragraphs }: { paragraphs: string[] }) {
  const [open, setOpen] = useState(false)
  if (!paragraphs.length) return null
  const long = paragraphs.join(' ').length > 280

  return (
    <div className="flex max-w-prose flex-col items-start gap-2">
      <div
        id="synopsis"
        className={cn(
          'grid transition-[grid-template-rows] duration-[400ms] ease-[var(--ease-out)]',
          open || !long ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className={cn('flex min-h-[6em] flex-col gap-3 overflow-hidden', !open && long && '[mask-image:linear-gradient(black_60%,transparent)]')}>
          {paragraphs.map((p, i) => (
            <p key={i} className="text-base leading-relaxed text-paper/85">
              {p}
            </p>
          ))}
        </div>
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls="synopsis"
          onClick={() => setOpen((o) => !o)}
          className="press -ml-1 rounded-sm px-1 py-1 text-sm font-medium text-blueline hover:text-paper"
        >
          {open ? 'Show less' : 'Read more'}
        </button>
      ) : null}
    </div>
  )
}
