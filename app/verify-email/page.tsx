'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { CheckCircle2, Mail, RefreshCw, ShieldAlert } from 'lucide-react'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'
import { isFirebaseConfigured } from '@/lib/firebase'
import {
  refreshEmailVerifiedFirebase,
  sendVerificationEmailFirebase,
  verifyEmailCodeFirebase,
} from '@/lib/firebase-auth'
import { useUserState, userActions } from '@/lib/user-store'

export default function VerifyEmailPage() {
  const state = useUserState()
  const [status, setStatus] = useState<'idle' | 'checking' | 'verified' | 'error'>('idle')
  const [msg, setMsg] = useState('')
  const [sending, setSending] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    const oobCode = new URLSearchParams(window.location.search).get('oobCode')
    if (!oobCode || !isFirebaseConfigured) return

    setStatus('checking')
    verifyEmailCodeFirebase(oobCode)
      .then((verified) => {
        if (verified) {
          userActions.updateUser({ emailVerified: true })
          setStatus('verified')
          setMsg('Your email address has been verified.')
        } else {
          setStatus('error')
          setMsg('We could not confirm verification yet. Try refreshing your status.')
        }
      })
      .catch(() => {
        setStatus('error')
        setMsg('This verification link is invalid or expired. Request a new email below.')
      })
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const handleResend = async () => {
    if (sending || cooldown > 0) return
    setSending(true)
    setMsg('')
    try {
      await sendVerificationEmailFirebase()
      setCooldown(60)
      setMsg('Verification email sent. Check your inbox and spam folder.')
    } catch (err) {
      setStatus('error')
      setMsg(err instanceof Error ? err.message : 'Unable to send verification email.')
    } finally {
      setSending(false)
    }
  }

  const handleRefresh = async () => {
    setStatus('checking')
    setMsg('')
    try {
      const ok = await refreshEmailVerifiedFirebase()
      if (ok) {
        userActions.updateUser({ emailVerified: true })
        setStatus('verified')
        setMsg('Email verified! Your account is all set.')
      } else {
        setStatus('idle')
        setMsg('Not verified yet. Click the link in your inbox, then check again.')
      }
    } catch {
      setStatus('error')
      setMsg('Unable to check verification status right now.')
    }
  }

  const isVerified = status === 'verified' || Boolean(state.user.emailVerified)

  return (
    <PageTransition>
      <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-md items-center px-4 pt-24">
        <div className="relative flex w-full flex-col items-center gap-6 rounded-xl border border-rule bg-ink-1 p-6 pt-10 text-center md:p-8 md:pt-12">
          <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
          <div className="flex size-14 items-center justify-center rounded-xl border border-rule bg-ink-0 text-blueline">
            {isVerified ? (
              <CheckCircle2 className="size-7" aria-hidden />
            ) : status === 'error' ? (
              <ShieldAlert className="size-7 text-destructive" aria-hidden />
            ) : (
              <Mail className="size-7" aria-hidden />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Account verification</p>
            <h1 className="font-expanded text-2xl font-extrabold">
              {isVerified ? 'Email verified' : status === 'checking' ? 'Verifying...' : 'Verify your email'}
            </h1>
            {state.user.email ? <p className="text-sm text-graphite">{state.user.email}</p> : null}
          </div>

          {msg ? (
            <p
              role={status === 'error' ? 'alert' : 'status'}
              className={
                status === 'error'
                  ? 'w-full rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-paper'
                  : 'w-full rounded-md border border-blueline/40 bg-blueline/10 p-3 text-sm text-paper'
              }
            >
              {msg}
            </p>
          ) : null}

          {isVerified ? (
            <div className="flex w-full gap-2">
              <Link
                href="/profile"
                className="press flex h-11 flex-1 items-center justify-center rounded-md border border-rule bg-ink-0 text-sm text-paper hover:border-blueline"
              >
                Profile
              </Link>
              <Link
                href="/library"
                className="press flex h-11 flex-1 items-center justify-center rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)]"
              >
                Open library
              </Link>
            </div>
          ) : !state.signedIn ? (
            <Link
              href="/signin?returnTo=/verify-email"
              className="press flex h-11 w-full items-center justify-center rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)]"
            >
              Sign in to verify
            </Link>
          ) : (
            <div className="flex w-full flex-col gap-3">
              <p className="text-sm text-graphite">
                We sent a confirmation link to protect NyAnime from spam accounts. Open it from your inbox, then refresh below.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={status === 'checking'}
                  onClick={() => void handleRefresh()}
                  className="press flex h-11 flex-1 items-center justify-center gap-2 rounded-md border border-rule bg-ink-0 text-sm text-paper hover:border-blueline disabled:opacity-50"
                >
                  <RefreshCw className="size-4" aria-hidden />
                  Check status
                </button>
                <button
                  type="button"
                  disabled={sending || cooldown > 0}
                  onClick={() => void handleResend()}
                  className="press flex h-11 flex-1 items-center justify-center rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)] disabled:opacity-50"
                >
                  {sending ? 'Sending...' : cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend email'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageTransition>
  )
}
