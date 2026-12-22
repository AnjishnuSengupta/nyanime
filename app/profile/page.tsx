'use client'

import Link from 'next/link'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, Download, KeyRound, LogOut, Moon, RefreshCw, Sun, Terminal } from 'lucide-react'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'
import { triggerCloudSyncNow } from '@/components/shell/firebase-sync'
import { getInstallPrompt, subscribeInstallPrompt, triggerPwaInstall } from '@/components/shell/theme-sync'
import { AVATARS, findAvatarIdByUrl, getAvatar, resolveAvatar } from '@/lib/avatars'
import { AvatarBadge } from '@/components/ui/avatar-badge'
import { isFirebaseConfigured } from '@/lib/firebase'
import { updatePasswordFirebase } from '@/lib/firebase-auth'
import { useSyncStatus, useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

export default function ProfilePage() {
  const state = useUserState()
  const syncStatus = useSyncStatus()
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

  const activeAvatar = resolveAvatar(state.user.photoUrl || state.user.avatarId, state.user.name)
  const selectedPresetId = findAvatarIdByUrl(state.user.photoUrl) ?? getAvatar(state.user.avatarId).id

  const saveName = (e: React.FormEvent) => {
    e.preventDefault()
    userActions.updateUser({ name: name.trim() || 'Animator' })
    setSavedToast(true)
    setTimeout(() => setSavedToast(false), 1600)
  }

  const pickAvatar = (id: number) => {
    const preset = getAvatar(id)
    userActions.updateUser({ avatarId: preset.id, photoUrl: preset.url })
    setStampId(preset.id)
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
            <AvatarBadge
              avatar={activeAvatar.url}
              seed={state.user.name}
              alt={activeAvatar.name}
              className="size-16 rounded-xl border-rule"
            />
            <div>
              <p className="font-condensed text-sm uppercase tracking-wide text-graphite">
                {`${activeAvatar.name} · ${activeAvatar.series}`}
              </p>
              <h1 className="font-expanded text-2xl font-extrabold md:text-4xl">{state.user.name}</h1>
              <p className="flex flex-wrap items-center gap-2 text-sm text-graphite">
                <span>
                  {state.signedIn ? state.user.email || 'Local studio session' : 'Guest desk · local sync active'}
                </span>
                {state.signedIn && isFirebaseConfigured && state.user.uid ? (
                  state.user.emailVerified ? (
                    <span className="rounded bg-blueline/15 px-2 py-0.5 text-[11px] font-medium text-blueline">
                      Verified
                    </span>
                  ) : (
                    <Link
                      href="/verify-email"
                      className="rounded bg-destructive/15 px-2 py-0.5 text-[11px] font-medium text-destructive hover:underline"
                    >
                      Verify email
                    </Link>
                  )
                ) : null}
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
              <div className="flex flex-col gap-2 border-t border-rule pt-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-graphite">Sync status</span>
                  <span className="flex items-center gap-2 text-paper">
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        syncStatus.state === 'error' ? 'bg-destructive' : 'bg-blueline',
                        syncStatus.state === 'syncing' && 'animate-pulse',
                      )}
                      aria-hidden
                    />
                    {isFirebaseConfigured && state.user.uid
                      ? syncStatus.state === 'syncing'
                        ? 'Syncing Cloud Firestore...'
                        : `Cloud Firestore · ${Object.keys(state.library).length} saved · ${state.history.length} history`
                      : `Local browser store · ${Object.keys(state.library).length} saved`}
                  </span>
                </div>
                {isFirebaseConfigured && state.user.uid ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-graphite">
                      {syncStatus.state === 'error'
                        ? syncStatus.error || 'Sync failed — try again.'
                        : syncStatus.lastSyncedAt
                          ? `Last synced ${new Date(syncStatus.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : 'Auto-syncs live with Ny-CLI'}
                    </span>
                    <button
                      type="button"
                      disabled={syncStatus.state === 'syncing'}
                      onClick={() => void triggerCloudSyncNow()}
                      className="press inline-flex items-center gap-1.5 text-xs font-medium text-blueline hover:underline disabled:opacity-50"
                    >
                      <RefreshCw
                        className={cn('size-3.5', syncStatus.state === 'syncing' && 'animate-spin')}
                        aria-hidden
                      />
                      Sync now
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-1 border-t border-rule pt-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-graphite">Terminal sync</span>
                  <Link href="/cli-login" className="flex items-center gap-1.5 text-blueline hover:underline">
                    <Terminal className="size-4" aria-hidden />
                    Authorize Ny-CLI
                  </Link>
                </div>
                <p className="text-xs text-graphite">
                  Already signed into Ny-CLI with the same account? Watch history syncs automatically via Cloud Firestore — no localhost authorization needed.
                </p>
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

        {/* Curated popular anime character avatar picker */}
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <h2 className="font-condensed text-sm uppercase tracking-wide text-graphite">
                {`Character avatars (${AVATARS.length})`}
              </h2>
              <p className="text-sm text-graphite">
                Pick a popular anime character for your profile and comments.
              </p>
            </div>
            <span className="font-condensed text-sm text-paper">{activeAvatar.name}</span>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8">
            {AVATARS.map((av) => {
              const selected = av.id === selectedPresetId && activeAvatar.url === av.url
              return (
                <button
                  key={av.id}
                  type="button"
                  onClick={() => pickAvatar(av.id)}
                  aria-label={`${av.name} (${av.series})`}
                  aria-pressed={selected}
                  className={cn(
                    'press group relative flex flex-col overflow-hidden rounded-lg border bg-ink-1 text-left transition-all',
                    selected ? 'border-blueline ring-2 ring-blueline' : 'border-rule hover:border-graphite',
                  )}
                >
                  <div className="relative aspect-square w-full overflow-hidden bg-ink-0">
                    <img
                      src={av.url}
                      alt={av.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div className="flex flex-col px-2 py-1.5">
                    <span className="truncate text-xs font-medium text-paper">{av.name}</span>
                    <span className="truncate text-[11px] text-graphite">{av.series}</span>
                  </div>
                  {selected ? (
                    <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-blueline text-[var(--on-blueline)] shadow">
                      <Check className="size-3" aria-hidden />
                    </span>
                  ) : null}
                  <AnimatePresence>
                    {stampId === av.id ? (
                      <motion.span
                        key={`stamp-${av.id}`}
                        aria-hidden
                        initial={{ opacity: 0.75, scale: 0.94 }}
                        animate={{ opacity: 0, scale: 1.12 }}
                        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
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
