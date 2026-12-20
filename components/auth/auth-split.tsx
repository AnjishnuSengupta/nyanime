'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { TurnstileWidget, isTurnstileConfigured, type TurnstileWidgetHandle } from '@/components/auth/turnstile-widget'
import { PegHoles } from '@/components/cel/motifs'
import { isLowEndDevice, useMediaQuery } from '@/hooks/use-client-env'
import { validateEmailPolicy } from '@/lib/email-guard'
import { isFirebaseConfigured } from '@/lib/firebase'
import {
  loginWithFirebase,
  registerWithFirebase,
  signInWithGoogleFirebase,
} from '@/lib/firebase-auth'
import { triggerCloudSyncNow } from '@/components/shell/firebase-sync'
import { userActions } from '@/lib/user-store'

export type AuthPoster = {
  id: number
  title: string
  cover: string | null
  color: string | null
}

export function AuthSplit({ mode, posters }: { mode: 'signin' | 'signup'; posters: AuthPoster[] }) {
  const router = useRouter()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const stackRef = useRef<HTMLDivElement>(null)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [website, setWebsite] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const mountedAtRef = useRef<number>(Date.now())
  const turnstileRef = useRef<TurnstileWidgetHandle>(null)
  const handleTurnstileToken = useCallback((tok: string) => setTurnstileToken(tok), [])

  useEffect(() => {
    const el = stackRef.current
    if (!el || reduced || isLowEndDevice()) return
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    if (!fine) return
    let raf = 0
    const target = { x: 0, y: 0 }
    const cur = { x: 0, y: 0 }
    const loop = () => {
      cur.x += (target.x - cur.x) * 0.08
      cur.y += (target.y - cur.y) * 0.08
      el.style.transform = `perspective(1100px) rotateX(${(-cur.y * 6).toFixed(2)}deg) rotateY(${(cur.x * 8).toFixed(2)}deg)`
      raf = Math.abs(target.x - cur.x) + Math.abs(target.y - cur.y) > 0.001 ? requestAnimationFrame(loop) : 0
    }
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      target.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1))
      target.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1))
      if (!raf) raf = requestAnimationFrame(loop)
    }
    const onLeave = () => {
      target.x = 0
      target.y = 0
      if (!raf) raf = requestAnimationFrame(loop)
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
    }
  }, [reduced])

  const getNextRoute = () => {
    if (typeof window === 'undefined') return '/library'
    const ret = new URLSearchParams(window.location.search).get('returnTo') || ''
    return ret.startsWith('/') && !ret.startsWith('//') ? ret : '/library'
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (website.trim()) {
      setError('Unable to complete request.')
      return
    }
    const emailCheck = validateEmailPolicy(email)
    if (!emailCheck.ok) {
      setError(emailCheck.reason)
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    if (isTurnstileConfigured && !turnstileToken) {
      setError('Please complete the human verification challenge.')
      return
    }
    setError('')
    const displayName = mode === 'signup' && name.trim() ? name.trim() : emailCheck.normalized.split('@')[0]

    setSubmitting(true)
    try {
      const guardRes = await fetch('/api/auth/guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailCheck.normalized,
          action: mode,
          website,
          elapsedMs: Date.now() - mountedAtRef.current,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      })
      if (!guardRes.ok) {
        const guardData = (await guardRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(guardData.error || 'Request blocked by security check.')
      }

      if (!isFirebaseConfigured) {
        userActions.signIn(displayName, emailCheck.normalized)
        router.push(getNextRoute())
        return
      }

      const profile =
        mode === 'signup'
          ? await registerWithFirebase(displayName, emailCheck.normalized, password)
          : await loginWithFirebase(emailCheck.normalized, password)
      userActions.signIn(profile.username, profile.email, profile.id, profile.avatar)
      void triggerCloudSyncNow()
      router.push(getNextRoute())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.')
      turnstileRef.current?.reset()
    } finally {
      setSubmitting(false)
    }
  }

  const googleSignIn = async () => {
    setError('')
    if (!isFirebaseConfigured) {
      userActions.signIn('Animator', 'animator@nyanime.local')
      router.push(getNextRoute())
      return
    }

    setSubmitting(true)
    try {
      const profile = await signInWithGoogleFirebase()
      userActions.signIn(profile.username, profile.email, profile.id, profile.avatar)
      void triggerCloudSyncNow()
      router.push(getNextRoute())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto grid min-h-[calc(100svh-8rem)] max-w-6xl grid-cols-1 items-center gap-10 px-4 pt-24 md:px-8 lg:grid-cols-2 lg:gap-16 lg:pt-28">
      {/* Mobile strip */}
      <div className="flex justify-center gap-3 lg:hidden" aria-hidden>
        {posters.slice(0, 3).map((p, i) => (
          <div
            key={p.id}
            className="relative aspect-[2/3] w-20 overflow-hidden rounded-md border border-rule bg-ink-1"
            style={{ transform: `rotate(${(i - 1) * 5}deg)` }}
          >
            {p.cover ? <Image src={p.cover} alt="" fill sizes="80px" className="object-cover" /> : null}
          </div>
        ))}
      </div>

      {/* Desktop cel stack */}
      <div className="hidden items-center justify-center lg:flex" aria-hidden>
        <div
          ref={stackRef}
          className="relative flex h-[440px] w-full max-w-md items-center justify-center [transform-style:preserve-3d]"
        >
          {posters.slice(0, 3).map((p, i) => (
            <div
              key={p.id}
              className="absolute aspect-[2/3] w-56 overflow-hidden rounded-lg border border-rule bg-ink-1 shadow-[18px_28px_50px_-20px_rgb(0_0_0/0.85)]"
              style={{
                transform: `translate3d(${(i - 1) * 58}px, ${(i - 1) * 14}px, ${(i - 1) * 45}px) rotate(${(i - 1) * 6}deg)`,
                boxShadow: `inset 0 1px 0 ${p.color ?? '#5b8cff'}66, 18px 28px 50px -20px rgb(0 0 0 / 0.85)`,
              }}
            >
              {p.cover ? <Image src={p.cover} alt="" fill sizes="224px" className="object-cover" /> : null}
            </div>
          ))}
        </div>
      </div>

      {/* Auth form */}
      <div className="relative mx-auto flex w-full max-w-md flex-col gap-6 rounded-xl border border-rule bg-ink-1 p-6 pt-10 md:p-8 md:pt-12">
        <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">
            {mode === 'signin' ? 'Sign in' : 'Create desk'}
          </p>
          <h1 className="font-expanded text-3xl font-extrabold">
            {mode === 'signin' ? 'Back to the table' : 'Start your binder'}
          </h1>
        </header>

        <button
          type="button"
          disabled={submitting}
          onClick={googleSignIn}
          className="press flex h-12 items-center justify-center gap-2 rounded-md border border-rule bg-ink-0 px-4 text-sm font-medium text-paper hover:border-blueline disabled:opacity-50"
        >
          Continue with Google
        </button>

        <div className="flex items-center gap-3 text-sm text-graphite">
          <span className="h-px flex-1 bg-rule" />
          <span>or</span>
          <span className="h-px flex-1 bg-rule" />
        </div>

        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {mode === 'signup' ? (
            <label className="flex flex-col gap-1.5">
              <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Display name</span>
              <input
                type="text"
                name="name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Animator"
                className="h-12 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
              />
            </label>
          ) : null}

          <label className="flex flex-col gap-1.5">
            <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Email</span>
            <input
              type="email"
              name="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@studio.jp"
              className="h-12 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Password</span>
              {mode === 'signin' ? (
                <Link href="/forgot-password" className="text-xs text-blueline hover:underline">
                  Forgot password?
                </Link>
              ) : null}
            </span>
            <input
              type="password"
              name="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              enterKeyHint="done"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="h-12 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
            />
          </label>

          {/* Honeypot trap for automated bots */}
          <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label htmlFor="auth-website">Website</label>
            <input
              id="auth-website"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <TurnstileWidget ref={turnstileRef} action={mode} onToken={handleTurnstileToken} />

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="press mt-1 flex h-12 items-center justify-center gap-2 rounded-md bg-blueline font-medium text-[var(--on-blueline)] hover:bg-blueline/90 disabled:opacity-50"
          >
            {submitting
              ? mode === 'signin'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'signin'
                ? 'Sign in'
                : 'Create account'}
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </form>

        <p className="text-center text-sm text-graphite">
          {mode === 'signin' ? (
            <>
              New to NyAnime?{' '}
              <Link href="/signup" className="text-blueline hover:underline">
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already have a desk?{' '}
              <Link href="/signin" className="text-blueline hover:underline">
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  )
}
