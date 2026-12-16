'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Check, Copy, Terminal } from 'lucide-react'
import { PegHoles } from '@/components/cel/motifs'
import { NyAnimeMark } from '@/components/cel/nyanime-mark'

const LINKS = [
  { href: '/browse', label: 'Browse' },
  { href: '/schedule', label: 'Schedule' },
  { href: '/library', label: 'Library' },
  { href: '/faq', label: 'FAQ' },
  { href: 'https://github.com/AnjishnuSengupta/nyanime', label: 'GitHub', external: true },
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
]

const CLI_CMD = 'npx nyanime-cli'

export function SiteFooter() {
  const [copied, setCopied] = useState(false)

  const copyCli = async () => {
    await navigator.clipboard.writeText(CLI_CMD).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <footer className="mx-auto mt-24 w-full max-w-[1536px] px-4 pb-28 md:px-8 lg:pb-10">
      <div className="relative flex flex-col gap-8 rounded-t-xl border border-b-0 border-rule bg-ink-1 px-6 pb-8 pt-10 md:px-10">
        <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
        <div className="flex flex-col justify-between gap-8 md:flex-row md:items-end">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <NyAnimeMark className="size-10" />
              <p className="font-expanded text-3xl font-extrabold">
                <span className="text-blueline">Ny</span>Anime
              </p>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-graphite">
              Ad-free anime, laid out on the light table. Metadata from AniList.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            {LINKS.map((l) =>
              l.external ? (
                <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="text-sm text-paper hover:text-blueline">
                  {l.label}
                </a>
              ) : (
                <Link key={l.href} href={l.href} prefetch={false} className="text-sm text-paper hover:text-blueline">
                  {l.label}
                </Link>
              ),
            )}
          </nav>
        </div>
        <div className="flex flex-col justify-between gap-4 border-t border-rule pt-6 text-sm text-graphite md:flex-row md:items-center">
          <div className="flex flex-wrap items-center gap-3">
            <span>Prefer the terminal? NY-CLI streams the same library:</span>
            <button
              type="button"
              onClick={copyCli}
              className="press inline-flex items-center gap-2 rounded-md border border-rule bg-ink-0 px-3 py-1.5 font-mono text-sm text-paper hover:border-blueline"
              aria-label="Copy NY-CLI install command"
            >
              <Terminal className="size-3.5 text-blueline" aria-hidden />
              <span>{CLI_CMD}</span>
              {copied ? <Check className="size-3.5 text-blueline" aria-hidden /> : <Copy className="size-3.5 text-graphite" aria-hidden />}
            </button>
          </div>
          <p className="tabular">{'NyAnime v4 · ネコアニメ'}</p>
        </div>
      </div>
    </footer>
  )
}
