'use client'

import Link from 'next/link'
import { useCallback, useRef, useState } from 'react'
import { ArrowLeft, Mail } from 'lucide-react'
import { TurnstileWidget, isTurnstileConfigured, type TurnstileWidgetHandle } from '@/components/auth/turnstile-widget'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'
import { validateEmailPolicy } from '@/lib/email-guard'
import { isFirebaseConfigured } from '@/lib/firebase'
import { sendResetPasswordEmailFirebase } from '@/lib/firebase-auth'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const mountedAtRef = useRef<number>(Date.now())
  const turnstileRef = useRef<TurnstileWidgetHandle>(null)
  const handleTurnstileToken = useCallback((tok: string) => setTurnstileToken(tok), [])

  const handleSubmit = async (e: React.FormEvent) => {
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
    if (isTurnstileConfigured && !turnstileToken) {
      setError('Please complete the human verification challenge.')
      return
    }
    if (!isFirebaseConfigured) {
      setError('Password reset emails require cloud Firebase configuration.')
      return
    }
    setError('')
    setSending(true)
    try {
      const guardRes = await fetch('/api/auth/guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailCheck.normalized,
          action: 'reset',
          website,
          elapsedMs: Date.now() - mountedAtRef.current,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      })
      if (!guardRes.ok) {
        const guardData = (await guardRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(guardData.error || 'Request blocked by security check.')
      }
      await sendResetPasswordEmailFirebase(emailCheck.normalized)
      setSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset link.')
      turnstileRef.current?.reset()
    } finally {
      setSending(false)
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-md items-center px-4 pt-24">
        <div className="relative flex w-full flex-col gap-6 rounded-xl border border-rule bg-ink-1 p-6 pt-10 md:p-8 md:pt-12">
          <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
          <Link href="/signin" className="flex w-fit items-center gap-1.5 text-sm text-graphite hover:text-paper">
            <ArrowLeft className="size-4" aria-hidden />
            Back to Sign in
          </Link>

          <header className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Account recovery</p>
            <h1 className="font-expanded text-2xl font-extrabold">Reset password</h1>
          </header>

          {sent ? (
            <div className="flex flex-col gap-4">
              <p className="rounded-md border border-blueline/40 bg-blueline/10 p-4 text-sm text-paper">
                {`A password reset link was sent to ${email}. It expires in 1 hour.`}
              </p>
              <button
                type="button"
                onClick={() => setSent(false)}
                className="press h-11 rounded-md border border-rule bg-ink-0 text-sm text-paper hover:border-blueline"
              >
                Send again
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Email</span>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@studio.jp"
                    className="h-12 w-full rounded-md border border-rule bg-ink-0 pl-10 pr-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                  />
                </div>
              </label>
              <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden">
                <label htmlFor="reset-website">Website</label>
                <input
                  id="reset-website"
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>
              <TurnstileWidget ref={turnstileRef} action="reset" onToken={handleTurnstileToken} />
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              <button
                type="submit"
                disabled={sending || !email}
                className="press h-12 rounded-md bg-blueline font-medium text-[var(--on-blueline)] disabled:opacity-50"
              >
                {sending ? 'Sending...' : 'Send reset link'}
              </button>
            </form>
          )}
        </div>
      </div>
    </PageTransition>
  )
}
