'use client'

import { useEffect, useState } from 'react'
import { getHomeClient } from '@/lib/anilist-client'
import { displayTitle } from '@/lib/format'
import { AuthSplit } from './auth-split'

type AuthPoster = {
  id: number
  title: string
  cover: string | null
  color: string | null
}

export function AuthPostersClient({ mode }: { mode: 'signin' | 'signup' }) {
  const [posters, setPosters] = useState<AuthPoster[]>([])

  useEffect(() => {
    let active = true
    getHomeClient()
      .then((home) => {
        if (!active) return
        setPosters(
          home.trending
            .filter((m) => m.coverImage.large)
            .slice(0, 3)
            .map((m) => ({
              id: m.id,
              title: displayTitle(m.title),
              cover: m.coverImage.extraLarge ?? m.coverImage.large,
              color: m.coverImage.color,
            })),
        )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  return <AuthSplit mode={mode} posters={posters} />
}
