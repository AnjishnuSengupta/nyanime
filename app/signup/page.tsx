import type { Metadata } from 'next'
import { AuthPostersClient } from '@/components/auth/auth-posters-client'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = { title: 'Sign up' }

export default function SignUpPage() {
  return (
    <PageTransition>
      <AuthPostersClient mode="signup" />
    </PageTransition>
  )
}
