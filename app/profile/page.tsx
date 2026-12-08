'use client'

import Link from 'next/link'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, Download, KeyRound, LogOut, Moon, Sun, Terminal } from 'lucide-react'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'
import { getInstallPrompt, subscribeInstallPrompt, triggerPwaInstall } from '@/components/shell/theme-sync'
import { AVATARS, getAvatar } from '@/lib/avatars'
import { isFirebaseConfigured } from '@/lib/firebase'
import { updatePasswordFirebase } from '@/lib/firebase-auth'
import { useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

export default function ProfilePage() {
  const state = useUserState()
  const [name, setName] = useState(state.user.name)
  useEffect(() => {
    setName(state.user.name)
  }, [state.user.name])
  const [stampId, setStampId] = useState<number | null>(null)
  const [savedToast, setSavedToast] = useState(false)
  const [installFeedback, setInstallFeedback] = useState('')
  const [hlsCookie, setHlsCookie] = useState('')
  const [cookieSaved, setCookieSaved] = useState(false)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pwLoading, setPwLoading] = useState(false)

  useEffect(() => {
    try {
      setHlsCookie(window.localStorage.getItem('nyanime.hlsCookie') || '')
    } catch {
      // ignore
    }
  }, [])
  const canInstall = useSyncExternalStore(
    subscribeInstallPrompt,
    () => Boolean(getInstallPrompt()),
    () => false,
  )

  const activeAvatar = getAvatar(state.user.avatarId)

  const saveName = (e: React.FormEvent) => {
    e.preventDefault()
    userActions.updateUser({ name: name.trim() || 'Animator' })
    setSavedToast(true)
    setTimeout(() => setSavedToast(false), 1600)
  }

  const pickAvatar = (id: number) => {
    userActions.updateUser({ avatarId: id })
    setStampId(id)
  }

  const handleInstall = async () => {
    const ok = await triggerPwaInstall()
    if (!ok) {
      setInstallFeedback('Use your browser menu and choose "Add to Home Screen" or "Install app".')
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto flex max-w-5xl flex-col gap-10 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="flex size-16 items-center justify-center rounded-xl border border-rule text-3xl font-bold text-paper"
              style={{ backgroundColor: `${activeAvatar.tint}22`, borderColor: `${activeAvatar.tint}66` }}
              lang="ja"
            >
              {activeAvatar.kanji}
            </div>
            <div>
              <p className="font-condensed text-sm uppercase tracking-wide text-graphite">{activeAvatar.label}</p>
              <h1 className="font-expanded text-2xl font-extrabold md:text-4xl">{state.user.name}</h1>
              <p className="text-sm text-graphite">
                {state.signedIn ? state.user.email || 'Local studio session' : 'Guest desk · local sync active'}
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            {state.signedIn ? (
              <button
                type="button"
                onClick={() => userActions.signOut()}
                className="press flex h-11 items-center gap-2 rounded-md border border-rule px-4 text-sm text-paper hover:border-blueline"
              >
                <LogOut className="size-4" aria-hidden />
                Sign out
              </button>
            ) : (
              <Link
                href="/signin"
                className="press flex h-11 items-center rounded-md bg-blueline px-5 text-sm font-medium text-[var(--on-blueline)]"
              >
                Sign in
              </Link>
            )}
          </div>
        </header>

        {/* Light table on/off + Display name */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="relative flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-5 pt-9">
            <PegHoles className="absolute left-1/2 top-3 -translate-x-1/2" />
            <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">Light table</h2>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-paper">{state.theme === 'light' ? 'Table switched on' : 'Unlit sumi table'}</p>
                <p className="text-sm text-graphite">Crossfades all paper and ink tokens.</p>
              </div>
              <button
                type="button"
                onClick={() => userActions.setTheme(state.theme === 'dark' ? 'light' : 'dark')}
                className="press flex h-11 items-center gap-2 rounded-md border border-rule bg-ink-0 px-4 text-sm text-paper hover:border-blueline"
              >
                {state.theme === 'dark' ? <Sun className="size-4 text-blueline" aria-hidden /> : <Moon className="size-4 text-blueline" aria-hidden />}
                {state.theme === 'dark' ? 'Switch on' : 'Switch off'}
              </button>
            </div>
          </div>

          <form onSubmit={saveName} className="relative flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-5 pt-9">
            <PegHoles className="absolute left-1/2 top-3 -translate-x-1/2" />
            <label htmlFor="display-name" className="font-condensed text-sm uppercase tracking-wide text-graphite">
              Display name
            </label>
            <div className="flex gap-2">
              <input
                id="display-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-11 flex-1 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper focus:border-blueline focus:outline-none"
              />
              <button type="submit" className="press h-11 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]">
                {savedToast ? 'Saved' : 'Save'}
              </button>
            </div>
          </form>
        </section>

        {/* Playback & alerts & PWA */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-5">
            <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">Playback defaults</h2>
            <ToggleRow
              label="Preferred audio"
              description={state.playback.audio === 'dub' ? 'English Dub' : 'Japanese Sub'}
              checked={state.playback.audio === 'dub'}
              onToggle={() => userActions.updatePlayback({ audio: state.playback.audio === 'dub' ? 'sub' : 'dub' })}
            />
            <ToggleRow
              label="Auto-next episode"
              description="Queue next episode with a 10s countdown ring."
              checked={state.playback.autoNext}
              onToggle={() => userActions.updatePlayback({ autoNext: !state.playback.autoNext })}
            />
            <ToggleRow
              label="Skip intro button"
              description="Show Skip Intro pill during opening themes."
              checked={state.playback.skipIntro}
              onToggle={() => userActions.updatePlayback({ skipIntro: !state.playback.skipIntro })}
            />
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-rule bg-ink-1 p-5">
            <div className="flex flex-col gap-4">
              <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">Alerts & device</h2>
              <ToggleRow
                label="Episode alerts"
                description="Notify when watching shows air."
                checked={state.alertsEnabled}
                onToggle={() => userActions.setAlertsEnabled(!state.alertsEnabled)}
              />
              <div className="flex items-center justify-between gap-4 border-t border-rule pt-3 text-sm">
                <span className="text-graphite">Sync status</span>
                <span className="flex items-center gap-2 text-paper">
                  <span className="size-2 rounded-full bg-blueline" aria-hidden />
                  {isFirebaseConfigured && state.user.uid
                    ? `Cloud Firestore · ${Object.keys(state.library).length} saved`
                    : `Local browser store · ${Object.keys(state.library).length} saved`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-rule pt-3 text-sm">
                <span className="text-graphite">Terminal sync</span>
                <Link href="/cli-login" className="flex items-center gap-1.5 text-blueline hover:underline">
                  <Terminal className="size-4" aria-hidden />
                  Authorize Ny-CLI
                </Link>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-rule pt-3">
              <button
                type="button"
                onClick={handleInstall}
                className="press flex h-11 items-center justify-center gap-2 rounded-md border border-rule bg-ink-0 px-4 text-sm text-paper hover:border-blueline"
              >
                <Download className="size-4 text-blueline" aria-hidden />
                {canInstall ? 'Install app (PWA)' : 'Install app instructions'}
              </button>
              {installFeedback ? <p className="text-sm text-graphite">{installFeedback}</p> : null}
            </div>
          </div>
        </section>

        {/* Security & Advanced Playback Settings */}
        <section id="settings" className="grid scroll-mt-24 grid-cols-1 gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-5">
            <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">
              Upstream HLS clearance cookie
            </h2>
            <p className="text-sm text-graphite">
              Advanced only: stores a browser-local cookie sent by the same-origin stream proxy for strict CDN sources.
            </p>
            <div className="flex gap-2">
              <input
                value={hlsCookie}
                onChange={(e) => setHlsCookie(e.target.value)}
                placeholder="cf_clearance=...; __cf_bm=..."
                aria-label="Upstream HLS cookie"
                className="h-11 flex-1 rounded-md border border-rule bg-ink-0 px-3 font-mono text-sm text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  try {
                    if (hlsCookie.trim()) window.localStorage.setItem('nyanime.hlsCookie', hlsCookie.trim())
                    else window.localStorage.removeItem('nyanime.hlsCookie')
                    setCookieSaved(true)
                    setTimeout(() => setCookieSaved(false), 1600)
                  } catch {
                    // ignore
                  }
                }}
                className="press h-11 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
              >
                {cookieSaved ? 'Saved' : 'Save'}
              </button>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (newPw.length < 8) {
                setPwMsg({ ok: false, text: 'New password must be at least 8 characters.' })
                return
              }
              setPwLoading(true)
              setPwMsg(null)
              try {
                await updatePasswordFirebase(curPw, newPw)
                setCurPw('')
                setNewPw('')
                setPwMsg({ ok: true, text: 'Password updated.' })
              } catch (err) {
                setPwMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update password.' })
              } finally {
                setPwLoading(false)
              }
            }}
            className="flex flex-col gap-3 rounded-xl border border-rule bg-ink-1 p-5"
          >
            <h2 className="flex items-center gap-2 font-condensed text-sm uppercase tracking-wide text-graphite">
              <KeyRound className="size-4 text-blueline" aria-hidden />
              Change password
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                placeholder="Current password"
                aria-label="Current password"
                className="h-11 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
              />
              <input
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="New password (8+ chars)"
                aria-label="New password"
                className="h-11 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
              />
            </div>
            {pwMsg ? (
              <p className={cn('text-sm', pwMsg.ok ? 'text-blueline' : 'text-destructive')}>{pwMsg.text}</p>
            ) : null}
            <button
              type="submit"
              disabled={pwLoading || !curPw || !newPw || !isFirebaseConfigured}
              className="press h-11 w-fit rounded-md border border-rule bg-ink-0 px-4 text-sm font-medium text-paper hover:border-blueline disabled:opacity-45"
            >
              {pwLoading ? 'Updating...' : isFirebaseConfigured ? 'Update password' : 'Cloud auth required'}
            </button>
          </form>
        </section>

        {/* 54-avatar cel grid */}
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">{`Avatar cels (${AVATARS.length})`}</h2>
            <span className="font-condensed text-sm text-graphite tabular">{activeAvatar.frame}</span>
          </div>
          <div className="grid grid-cols-6 gap-2.5 sm:grid-cols-9 md:grid-cols-12">
            {AVATARS.map((av) => {
              const selected = av.id === state.user.avatarId
              return (
                <button
                  key={av.id}
                  type="button"
                  onClick={() => pickAvatar(av.id)}
                  aria-label={av.label}
                  aria-pressed={selected}
                  className={cn(
                    'press relative flex aspect-square items-center justify-center rounded-lg border bg-ink-1 text-xl font-bold text-paper transition-colors',
                    selected ? 'border-blueline ring-2 ring-blueline' : 'border-rule hover:border-graphite',
                  )}
                  style={{ backgroundColor: `${av.tint}18` }}
                >
                  <span lang="ja">{av.kanji}</span>
                  {selected ? (
                    <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-blueline text-[var(--on-blueline)]">
                      <Check className="size-3" aria-hidden />
                    </span>
                  ) : null}
                  <AnimatePresence>
                    {stampId === av.id ? (
                      <motion.span
                        key={`stamp-${av.id}`}
                        aria-hidden
                        initial={{ opacity: 0.75, scale: 0.9, y: 0 }}
                        animate={{ opacity: 0, scale: 1.45, y: -12 }}
                        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                        className="pointer-events-none absolute inset-0 rounded-lg border-2 border-blueline"
                      />
                    ) : null}
                  </AnimatePresence>
                </button>
              )
            })}
          </div>
        </section>
      </div>
    </PageTransition>
  )
}

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string
  description: string
  checked: boolean
  onToggle: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-paper">{label}</p>
        <p className="text-sm text-graphite">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className="press relative h-6 w-10 shrink-0 rounded-full bg-ink-0 shadow-[inset_0_0_0_1px_var(--rule)]"
      >
        <span
          className={cn(
            'absolute left-0 top-1 block size-4 rounded-full bg-blueline transition-transform duration-[220ms] ease-[var(--ease-out)]',
            checked ? 'translate-x-5' : 'translate-x-1',
          )}
        />
      </button>
    </div>
  )
}
