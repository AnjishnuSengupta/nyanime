'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Bell, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { setPaletteOpen } from '@/lib/palette-store'
import { useUserState } from '@/lib/user-store'
import { useNow } from '@/hooks/use-client-env'
import { getAvatar } from '@/lib/avatars'
import { AvatarBadge } from '@/components/ui/avatar-badge'
import { NyAnimeMark } from '@/components/cel/nyanime-mark'
import { GitHubStarButton } from './github-star-button'
import { RandomRiffleButton } from './random-riffle'

const NAV = [
  { href: '/', label: 'Home' },
  { href: '/browse', label: 'Browse' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/party', label: 'Party' },
  { href: '/library', label: 'Library' },
]

export function Wordmark() {
  return (
    <Link href="/" prefetch={false} className="flex items-center gap-2.5 rounded-sm" aria-label="NyAnime home">
      <NyAnimeMark />
      <span className="flex items-baseline gap-2">
        <span className="font-expanded text-lg font-extrabold tracking-tight">
          <span className="text-blueline">Ny</span>Anime
        </span>
        <span className="hidden text-sm text-graphite sm:inline" lang="ja">
          ネコアニメ
        </span>
      </span>
    </Link>
  )
}

export function SiteHeader() {
  const pathname = usePathname()
  const [scrolled, setScrolled] = useState(false)
  const state = useUserState()
  const now = useNow()

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const watchingWithAir = Object.values(state.library).filter(
    (item) =>
      item.status === 'watching' &&
      item.nextAiringEpisode &&
      !state.mutedNotifications.includes(item.id) &&
      !state.seenNotifications.includes(`${item.id}:${item.nextAiringEpisode.episode}`),
  )
  const notifCount = watchingWithAir.length
  const airingWithinHour =
    now > 0 &&
    watchingWithAir.some((item) => {
      const diff = item.nextAiringEpisode!.airingAt * 1000 - now
      return diff > 0 && diff <= 3_600_000
    })

  const avatar = getAvatar(state.user.avatarId)

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-50 pt-[env(safe-area-inset-top)] transition-[background-color,border-color] duration-200',
        scrolled ? 'border-b border-rule bg-ink-0' : 'border-b border-transparent bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 max-w-[1536px] items-center gap-2 px-3 sm:gap-4 sm:px-4 md:gap-6 md:px-8">
        <Wordmark />

        <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
          {NAV.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative rounded-sm px-3 py-2 text-sm transition-colors',
                  active ? 'text-paper' : 'text-graphite hover:text-paper',
                )}
              >
                {item.label}
                {active ? <span className="absolute inset-x-3 -bottom-0.5 h-0.5 rounded-full bg-blueline" /> : null}
              </Link>
            )
          })}
        </nav>

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="press mx-auto hidden h-10 w-full max-w-sm items-center gap-3 rounded-md border border-rule bg-ink-1/80 px-3 text-sm text-graphite transition-colors hover:border-graphite/50 lg:flex"
        >
          <Search className="size-4" aria-hidden />
          <span>Search</span>
          <kbd className="ml-auto rounded border border-rule px-1.5 font-condensed text-sm tabular">Ctrl K</kbd>
        </button>

        <div className="ml-auto flex items-center gap-0.5 sm:gap-1.5 lg:ml-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="press flex size-9 items-center justify-center rounded-md text-paper sm:size-11 lg:hidden"
            aria-label="Search"
          >
            <Search className="size-5" aria-hidden />
          </button>

          <RandomRiffleButton className="size-9 sm:size-11" />

          <Link
            href="/notifications"
            prefetch={false}
            aria-label={notifCount ? `Notifications, ${notifCount} airing soon` : 'Notifications'}
            className={cn(
              'press relative flex size-9 items-center justify-center rounded-md transition-colors hover:text-paper sm:size-11',
              pathname.startsWith('/notifications') ? 'text-paper' : 'text-graphite',
            )}
          >
            <Bell className="size-5" aria-hidden />
            {notifCount > 0 ? (
              <span
                className={cn(
                  'absolute right-1 top-1.5 flex h-3.5 min-w-5 items-center justify-center rounded-full bg-blueline px-1 font-condensed text-xs font-bold leading-none text-[var(--on-blueline)] tabular sm:right-1.5 sm:top-2',
                  airingWithinHour && 'peg-live',
                )}
              >
                {notifCount}
              </span>
            ) : null}
          </Link>

          <GitHubStarButton className="ml-0.5 sm:ml-0 sm:mr-1" />

          <Link
            href={state.signedIn ? '/profile' : '/signin'}
            prefetch={false}
            aria-label={state.signedIn ? `Profile: ${state.user.name}` : 'Sign in'}
            className={cn(
              'press hidden items-center justify-center rounded-md lg:flex',
              state.signedIn ? 'size-11' : 'h-9 shrink-0 whitespace-nowrap',
            )}
          >
            {state.signedIn ? (
              <AvatarBadge
                avatar={state.user.photoUrl || avatar.url}
                seed={state.user.name}
                alt={state.user.name}
                className="size-8"
              />
            ) : (
              <span className="inline-flex h-9 items-center whitespace-nowrap rounded-md border border-rule bg-ink-1/80 px-3 text-sm text-paper transition-colors hover:border-blueline hover:bg-ink-1">
                Sign in
              </span>
            )}
          </Link>
        </div>
      </div>
    </header>
  )
}
