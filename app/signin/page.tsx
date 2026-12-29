import type { Metadata } from 'next'
import { AuthPostersClient } from '@/components/auth/auth-posters-client'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = { title: 'Sign in' }

export default function SignInPage() {
  return (
    <PageTransition>
      <AuthPostersClient mode="signin" />
    </PageTransition>
  )
}
