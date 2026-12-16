'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Bookmark, CalendarDays, Compass, House, User } from 'lucide-react'
import { cn } from '@/lib/utils'

const ITEMS = [
  { href: '/', label: 'Home', icon: House },
  { href: '/browse', label: 'Browse', icon: Compass },
  { href: '/schedule', label: 'Schedule', icon: CalendarDays },
  { href: '/library', label: 'Library', icon: Bookmark },
  { href: '/profile', label: 'Profile', icon: User },
]

export function BottomDock() {
  const pathname = usePathname()
  const [hidden, setHidden] = useState(false)
  const lastY = useRef(0)

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY
      const delta = y - lastY.current
      if (Math.abs(delta) > 6) {
        setHidden(delta > 0 && y > 120)
        lastY.current = y
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  if (pathname.startsWith('/watch')) return null

  return (
    <nav
      aria-label="Dock"
      className={cn(
        'fixed inset-x-0 bottom-0 z-50 border-t border-rule bg-ink-0/95 pb-[env(safe-area-inset-bottom)] transition-transform duration-300 ease-[var(--ease-out)] lg:hidden',
        hidden && 'translate-y-full',
      )}
    >
      <ul className="mx-auto flex max-w-lg items-stretch justify-between px-2">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
          return (
            <li key={label} className="flex-1">
              <Link
                href={href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className="press relative flex min-h-14 flex-col items-center justify-center gap-1 px-2"
              >
                {active ? (
                  <motion.span
                    layoutId="dock-indicator"
                    className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-blueline"
                    transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                  />
                ) : null}
                <Icon className={cn('size-5', active ? 'text-blueline' : 'text-graphite')} aria-hidden />
                <span className={cn('text-sm leading-none', active ? 'text-paper' : 'text-graphite')}>{label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
