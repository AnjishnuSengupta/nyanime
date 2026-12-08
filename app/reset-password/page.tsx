'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Eye, EyeOff, Lock } from 'lucide-react'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'
import { confirmResetPasswordFirebase, verifyResetCodeFirebase } from '@/lib/firebase-auth'

export default function ResetPasswordPage() {
  const router = useRouter()
  const [oobCode, setOobCode] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [checking, setChecking] = useState(true)
  const [validCode, setValidCode] = useState(false)

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('oobCode')
    setOobCode(code)
    if (!code) {
      setChecking(false)
      return
    }
    verifyResetCodeFirebase(code)
      .then((resEmail) => {
        setEmail(resEmail)
        setValidCode(true)
      })
      .catch(() => setValidCode(false))
      .finally(() => setChecking(false))
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (!oobCode) return

    setError('')
    setSaving(true)
    try {
      await confirmResetPasswordFirebase(oobCode, password)
      router.push('/signin')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-md items-center px-4 pt-24">
        <div className="relative flex w-full flex-col gap-6 rounded-xl border border-rule bg-ink-1 p-6 pt-10 md:p-8 md:pt-12">
          <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
          <header className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Account recovery</p>
            <h1 className="font-expanded text-2xl font-extrabold">Set new password</h1>
            {email ? <p className="text-sm text-graphite">{email}</p> : null}
          </header>

          {checking ? (
            <p className="text-sm text-graphite">Verifying reset code...</p>
          ) : !validCode ? (
            <div className="flex flex-col gap-4">
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-paper">
                This password reset link is missing, invalid, or expired.
              </p>
              <Link
                href="/forgot-password"
                className="press flex h-11 items-center justify-center rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)]"
              >
                Request new link
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-condensed text-sm uppercase tracking-wide text-graphite">New password</span>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" aria-hidden />
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="h-12 w-full rounded-md border border-rule bg-ink-0 pl-10 pr-10 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-graphite hover:text-paper"
                  >
                    {showPw ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Confirm password</span>
                <input
                  type={showPw ? 'text' : 'password'}
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat new password"
                  className="h-12 w-full rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                />
              </label>

              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

              <button
                type="submit"
                disabled={saving}
                className="press h-12 rounded-md bg-blueline font-medium text-[var(--on-blueline)] disabled:opacity-50"
              >
                {saving ? 'Updating...' : 'Save password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </PageTransition>
  )
}
