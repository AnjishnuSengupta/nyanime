'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Shuffle } from 'lucide-react'
import { useMediaQuery } from '@/hooks/use-client-env'
import { fetchPool } from '@/lib/cloud-pool'
import { cn } from '@/lib/utils'

type RiffleItem = {
  id: number
  title: string
  cover: string | null
  color: string | null
}

export function RandomRiffleButton({ className, label = 'Random anime' }: { className?: string; label?: string }) {
  const router = useRouter()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [stack, setStack] = useState<RiffleItem[] | null>(null)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)

  const trigger = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetchPool('/api/random-stack', { kind: 'next-only' })
      const data = (await res.json()) as { items?: RiffleItem[] }
      const items = data.items ?? []
      if (!items.length) {
        router.push('/random')
        setBusy(false)
        return
      }
      if (reduced || items.length === 1) {
        router.push(`/anime/${items[items.length - 1].id}`)
        setBusy(false)
        return
      }
      setStack(items)
      setActive(0)
      items.forEach((_, idx) => {
        if (idx === 0) return
        setTimeout(() => setActive(idx), idx * 130)
      })
      const target = items[items.length - 1]
      setTimeout(() => {
        setStack(null)
        setBusy(false)
        router.push(`/anime/${target.id}`)
      }, items.length * 130 + 260)
    } catch {
      setBusy(false)
      router.push('/random')
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={trigger}
        disabled={busy}
        className={cn(
          'press flex size-11 items-center justify-center rounded-md text-graphite transition-colors hover:text-paper disabled:opacity-60',
          className,
        )}
        aria-label={label}
        title={label}
      >
        <Shuffle className={cn('size-5', busy && 'text-blueline')} aria-hidden />
      </button>

      <AnimatePresence>
        {stack ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            aria-live="polite"
            className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6 bg-ink-0/88 p-6"
          >
            <div className="relative aspect-[2/3] w-48 [perspective:1000px] sm:w-56">
              {stack.map((item, i) => {
                const peeled = i < active
                const current = i === active
                return (
                  <motion.div
                    key={item.id}
                    initial={{ rotateX: 0, rotateY: 0, y: (stack.length - i) * 3, scale: 0.96 }}
                    animate={
                      peeled
                        ? { opacity: 0, rotateX: 18, rotateY: -26, x: -36, y: -40, z: 40 }
                        : { opacity: 1, rotateX: 0, rotateY: 0, x: 0, y: (stack.length - 1 - i) * 3, scale: current ? 1 : 0.97 }
                    }
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    style={{
                      zIndex: stack.length - i,
                      transformOrigin: '0% 0%',
                      boxShadow: `inset 0 1px 0 ${item.color ?? '#5b8cff'}66, 0 20px 44px -20px rgb(0 0 0 / 0.85)`,
                    }}
                    className="absolute inset-0 overflow-hidden rounded-lg border border-rule bg-ink-1"
                  >
                    {item.cover ? (
                      <Image src={item.cover} alt={item.title} fill sizes="224px" className="object-cover" />
                    ) : null}
                  </motion.div>
                )
              })}
            </div>
            <p className="max-w-xs truncate text-center font-display text-lg font-bold text-paper">
              {stack[active]?.title}
            </p>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  )
}
