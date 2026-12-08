'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'

export function TrailerModal({
  open,
  title,
  youtubeId,
  onClose,
}: {
  open: boolean
  title: string
  youtubeId: string | null
  onClose: () => void
}) {
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, open])

  if (!mounted) return null

  return createPortal(
    <AnimatePresence>
      {open && youtubeId ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} official trailer`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-[#0D1014]/90 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl overflow-hidden rounded-xl border border-rule bg-[#0D1014] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-rule px-4 py-3 text-[#ECE8DF]">
              <p className="truncate font-condensed text-sm uppercase tracking-wider text-[#ECE8DF]/90">
                {`${title} · Official Trailer`}
              </p>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close trailer"
                className="press flex size-11 items-center justify-center rounded-md text-[#8A94A3] transition-colors hover:text-[#ECE8DF]"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}?autoplay=1&rel=0`}
                title={`${title} Trailer`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body
  )
}
