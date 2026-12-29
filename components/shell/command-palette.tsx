'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { AnimatePresence, motion } from 'motion/react'
import { Clock, CornerDownLeft, Film, Search, Sparkles, User, X } from 'lucide-react'
import { quickSearchClient } from '@/lib/anilist-client'
import { displayTitle, formatLabel } from '@/lib/format'
import { setPaletteOpen, usePaletteOpen } from '@/lib/palette-store'
import { useUserState, userActions } from '@/lib/user-store'
import { lenisRef } from './smooth-scroll'
import { cn } from '@/lib/utils'

type SearchResult = {
  id: number
  kind: 'anime' | 'character' | 'studio'
  title: string
  native: string | null
  cover: string | null
  color: string | null
  meta: string
  href: string
}

type SearchPayload = {
  anime: SearchResult[]
  characters: SearchResult[]
  studios: SearchResult[]
}

const fetcher = async (q: string): Promise<SearchPayload> => {
  try {
    const res = await quickSearchClient(q)
    const anime: SearchResult[] = res.media.map((m) => ({
      id: m.id,
      kind: 'anime',
      title: displayTitle(m.title),
      native: m.title.native,
      cover: m.coverImage.large,
      color: m.coverImage.color,
      meta: [formatLabel(m.format), m.seasonYear, m.averageScore ? `★ ${(m.averageScore / 10).toFixed(1)}` : null]
        .filter(Boolean)
        .join(' · '),
      href: `/anime/${m.id}`,
    }))
    const characters: SearchResult[] = res.characters.map((c) => {
      const firstMedia = c.media.nodes[0]
      return {
        id: c.id,
        kind: 'character',
        title: c.name.full ?? c.name.native ?? 'Unknown',
        native: c.name.native,
        cover: c.image.medium,
        color: null,
        meta: firstMedia ? displayTitle(firstMedia.title) : 'Character',
        href: firstMedia ? `/anime/${firstMedia.id}` : `/browse?q=${encodeURIComponent(c.name.full ?? '')}`,
      }
    })
    const studios: SearchResult[] = res.studios.map((s) => {
      const firstMedia = s.media.nodes[0]
      return {
        id: s.id,
        kind: 'studio',
        title: s.name,
        native: null,
        cover: firstMedia?.coverImage.medium ?? null,
        color: firstMedia?.coverImage.color ?? null,
        meta: firstMedia ? displayTitle(firstMedia.title) : 'Studio',
        href: firstMedia ? `/anime/${firstMedia.id}` : `/browse?q=${encodeURIComponent(s.name)}`,
      }
    })
    if (anime.length || characters.length || studios.length) {
      return { anime, characters, studios }
    }
  } catch {
    // Fall through to backend search fallback
  }
  const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`)
  return (await r.json()) as SearchPayload
}

const SUGGESTIONS = ['isekai', 'Ghibli', '2026 fall', 'Frieren', 'Apothecary', 'Mecha']

export function CommandPalette() {
  const open = usePaletteOpen()
  const router = useRouter()
  const { recentSearches } = useUserState()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    if (open) lenisRef.current?.stop()
    else lenisRef.current?.start()
  }, [open])

  const { data, isLoading } = useSWR(
    debounced.length >= 2 ? debounced : null,
    fetcher,
    { keepPreviousData: true },
  )

  const groups = useMemo(() => {
    if (debounced.length < 2 || !data) return []
    return [
      { key: 'anime', label: 'Anime', items: data.anime ?? [] },
      { key: 'characters', label: 'Characters', items: data.characters ?? [] },
      { key: 'studios', label: 'Studios', items: data.studios ?? [] },
    ].filter((g) => g.items.length > 0)
  }, [data, debounced.length])

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])

  const close = () => {
    setPaletteOpen(false)
    setQuery('')
    setActive(0)
  }

  const openItem = (item: SearchResult) => {
    if (query.trim()) userActions.addRecentSearch(query.trim())
    close()
    router.push(item.href)
  }

  const submitQuery = (q: string) => {
    const clean = q.trim()
    if (!clean) return
    userActions.addRecentSearch(clean)
    close()
    router.push(`/browse?q=${encodeURIComponent(clean)}`)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') close()
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, Math.max(0, flat.length - 1)))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    }
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (flat[active]) openItem(flat[active])
      else if (query.trim()) submitQuery(query)
    }
  }

  let runningIndex = 0

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[60] flex items-start justify-center bg-ink-0/80 md:p-[10vh_1rem]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={close}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Search anime, characters and studios"
            data-lenis-prevent
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="acetate flex h-[100dvh] w-full flex-col overflow-hidden border-rule pt-[env(safe-area-inset-top)] md:h-auto md:max-h-[72vh] md:max-w-xl md:rounded-xl md:border md:pt-0"
          >
            <div className="flex items-center gap-3 border-b border-rule px-4">
              <Search className="size-5 shrink-0 text-graphite" aria-hidden />
              <input
                ref={inputRef}
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
                placeholder="Search anime, characters, studios"
                aria-label="Search anime, characters, studios"
                aria-controls="palette-results"
                aria-activedescendant={flat[active] ? `palette-${flat[active].kind}-${flat[active].id}` : undefined}
                enterKeyHint="search"
                autoComplete="off"
                className="h-14 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-graphite"
              />
              <button
                type="button"
                onClick={close}
                aria-label="Close search"
                className="press flex size-11 items-center justify-center rounded-md text-graphite hover:text-paper"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-3">
              {debounced.length < 2 ? (
                <div className="flex flex-col gap-5 p-2">
                  {recentSearches.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Recent</p>
                        <button
                          type="button"
                          onClick={() => userActions.clearRecentSearches()}
                          className="text-sm text-graphite hover:text-paper"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recentSearches.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              setQuery(s)
                              inputRef.current?.focus()
                            }}
                            className="press flex items-center gap-1.5 rounded-full border border-rule bg-ink-0/40 px-3 py-1.5 text-sm text-paper hover:border-blueline"
                          >
                            <Clock className="size-3.5 text-graphite" aria-hidden />
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-2">
                    <p className="font-condensed text-sm uppercase tracking-wide text-graphite">
                      Try: isekai, Ghibli, 2026 fall
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {SUGGESTIONS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setQuery(s)
                            inputRef.current?.focus()
                          }}
                          className="press rounded-full border border-rule px-3 py-1.5 text-sm text-paper hover:border-blueline"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : flat.length === 0 && !isLoading ? (
                <div className="flex flex-col gap-3 p-4">
                  <p className="text-sm text-graphite">{`Nothing on the table for "${debounced}".`}</p>
                  <button
                    type="button"
                    onClick={() => submitQuery(debounced)}
                    className="press w-fit rounded-md border border-rule px-3 py-2 text-sm text-paper hover:border-blueline"
                  >
                    {`Search all filters for "${debounced}"`}
                  </button>
                </div>
              ) : (
                <div id="palette-results" role="listbox" aria-label="Results" className="flex flex-col gap-4">
                  {groups.map((group) => (
                    <div key={group.key} className="flex flex-col gap-1">
                      <p className="px-2 font-condensed text-sm uppercase tracking-wide text-graphite">{group.label}</p>
                      <ul className="flex flex-col">
                        {group.items.map((r) => {
                          const idx = runningIndex++
                          const isSelected = idx === active
                          return (
                            <motion.li
                              key={`${r.kind}-${r.id}`}
                              id={`palette-${r.kind}-${r.id}`}
                              role="option"
                              aria-selected={isSelected}
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: Math.min(idx, 8) * 0.025, duration: 0.18 }}
                            >
                              <button
                                type="button"
                                onMouseEnter={() => setActive(idx)}
                                onClick={() => openItem(r)}
                                className={cn(
                                  'flex w-full items-center gap-3 rounded-md p-2 text-left',
                                  isSelected ? 'bg-ink-0/70 ring-1 ring-blueline/60' : '',
                                )}
                              >
                                <span
                                  className="relative flex aspect-[2/3] w-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-ink-0"
                                  style={{ backgroundColor: r.color ?? undefined }}
                                >
                                  {r.cover ? (
                                    <Image src={r.cover} alt="" fill sizes="40px" className="object-cover" />
                                  ) : r.kind === 'character' ? (
                                    <User className="size-4 text-graphite" aria-hidden />
                                  ) : r.kind === 'studio' ? (
                                    <Sparkles className="size-4 text-graphite" aria-hidden />
                                  ) : (
                                    <Film className="size-4 text-graphite" aria-hidden />
                                  )}
                                </span>
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="truncate text-sm font-medium text-paper">{r.title}</span>
                                  <span className="truncate text-sm text-graphite">{r.meta}</span>
                                </span>
                                {isSelected ? <CornerDownLeft className="size-4 text-blueline" aria-hidden /> : null}
                              </button>
                            </motion.li>
                          )
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
