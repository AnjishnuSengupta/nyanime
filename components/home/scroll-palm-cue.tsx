'use client'

import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Light Table scroll cue shown after 15s of inactivity at the top spotlight:
 * a closed palm with a twitching index finger inviting the viewer to scroll.
 */
export function ScrollPalmCue({
  visible,
  reduced,
  onScrollNow,
  className,
}: {
  visible: boolean
  reduced: boolean
  onScrollNow: () => void
  className?: string
}) {
  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.94 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className={cn('pointer-events-auto z-20', className)}
        >
          <button
            type="button"
            onClick={onScrollNow}
            aria-label="Scroll down to the rest of the home page"
            className="acetate press group flex min-h-11 items-center gap-3 rounded-full border border-paper/25 px-4 py-2 text-paper shadow-[0_12px_36px_rgb(0_0_0/0.45)] transition-colors hover:border-blueline/80"
          >
            {/* Closed palm with twitching finger */}
            <motion.span
              className="relative flex size-9 shrink-0 items-center justify-center rounded-full border border-paper/20 bg-ink-0/65"
              animate={
                reduced
                  ? undefined
                  : {
                      y: [0, 2, 0, 1.5, 0],
                    }
              }
              transition={
                reduced
                  ? undefined
                  : {
                      duration: 2.2,
                      repeat: Number.POSITIVE_INFINITY,
                      ease: 'easeInOut',
                    }
              }
            >
              <svg
                viewBox="0 0 36 36"
                fill="none"
                className="size-6"
                aria-hidden
              >
                {/* Curled palm & knuckles (closed palm silhouette) */}
                <path
                  d="M11.5 18.2V14.8C11.5 13.7 12.4 12.8 13.5 12.8C14.6 12.8 15.5 13.7 15.5 14.8V17.6"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.9"
                />
                {/* Curled middle / ring / pinky fingers tucked into closed palm */}
                <path
                  d="M19.8 14.5C19.8 13.4 20.7 12.6 21.8 12.6C22.8 12.6 23.7 13.4 23.7 14.5V17.4M23.7 15.3C23.7 14.3 24.5 13.5 25.5 13.5C26.5 13.5 27.3 14.3 27.3 15.3V20.5C27.3 24.4 24.6 27.4 20.7 27.9H17.2C14.2 27.9 11.7 25.8 11.2 22.9L10.3 18.6C10.1 17.5 10.9 16.5 12 16.5C12.8 16.5 13.6 17 13.9 17.8L14.9 20.1"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.92"
                />
                {/* Palm heel fold */}
                <path
                  d="M15.2 21.2C17.2 20.6 19.8 20.8 21.8 21.8"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  opacity="0.45"
                />

                {/* Index finger extending & twitching in blueline blue */}
                <motion.g
                  style={{ originX: '17.6px', originY: '16.8px' }}
                  animate={
                    reduced
                      ? undefined
                      : {
                          y: [0, 3.2, 0.5, 3.6, 0, 0],
                          rotate: [0, 6, -1, 7, 0, 0],
                        }
                  }
                  transition={
                    reduced
                      ? undefined
                      : {
                          duration: 1.85,
                          times: [0, 0.16, 0.3, 0.46, 0.68, 1],
                          repeat: Number.POSITIVE_INFINITY,
                          ease: 'easeInOut',
                        }
                  }
                >
                  <path
                    d="M15.7 17.2V9.3C15.7 8.1 16.6 7.2 17.7 7.2C18.8 7.2 19.7 8.1 19.7 9.3V17.4"
                    stroke="var(--blueline)"
                    strokeWidth="1.85"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Nail tick */}
                  <path
                    d="M17.1 9.1H18.3"
                    stroke="var(--blueline)"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </motion.g>

                {/* Animation twitch ticks around fingertip */}
                <motion.g
                  animate={
                    reduced
                      ? undefined
                      : {
                          opacity: [0.15, 0.95, 0.25, 0.95, 0.15, 0.15],
                          y: [0, 2, 0.5, 2.5, 0, 0],
                        }
                  }
                  transition={
                    reduced
                      ? undefined
                      : {
                          duration: 1.85,
                          times: [0, 0.16, 0.3, 0.46, 0.68, 1],
                          repeat: Number.POSITIVE_INFINITY,
                          ease: 'easeInOut',
                        }
                  }
                >
                  <path
                    d="M13.2 8.4L11.7 7.3M22.2 8.4L23.7 7.3"
                    stroke="var(--blueline)"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </motion.g>
              </svg>
            </motion.span>

            <span className="flex flex-col text-left leading-tight">
              <span className="font-condensed text-[11px] uppercase tracking-[0.16em] text-paper">
                Scroll to explore
              </span>
              <span className="text-[11px] text-paper/70">
                Schedule &amp; shelves below
              </span>
            </span>

            <ChevronDown
              className="size-4 text-blueline transition-transform duration-300 group-hover:translate-y-0.5"
              aria-hidden
            />
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
