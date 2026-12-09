'use client'

import { useState } from 'react'
import { resolveAvatar } from '@/lib/avatars'
import { cn } from '@/lib/utils'

export function AvatarBadge({
  avatar,
  seed,
  alt,
  className,
}: {
  avatar?: string | number | null
  seed?: string
  alt?: string
  className?: string
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const resolved = resolveAvatar(avatar, seed)
  const label = alt || seed || resolved.name
  const showFallback = !resolved.url || failedUrl === resolved.url

  if (showFallback) {
    return (
      <span
        aria-label={label}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-md border border-rule bg-ink-1 font-condensed text-sm font-bold uppercase text-paper',
          className,
        )}
      >
        {label.slice(0, 2)}
      </span>
    )
  }

  return (
    <img
      src={resolved.url}
      alt={label}
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(resolved.url)}
      className={cn(
        'shrink-0 rounded-md border border-rule bg-ink-1 object-cover object-top',
        className,
      )}
    />
  )
}
