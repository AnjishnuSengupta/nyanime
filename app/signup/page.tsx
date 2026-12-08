import type { Metadata } from 'next'
import { getHome } from '@/lib/anilist'
import { displayTitle } from '@/lib/format'
import { AuthSplit } from '@/components/auth/auth-split'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = { title: 'Sign up' }

export default async function SignUpPage() {
  const home = await getHome().catch(() => ({ trending: [] }))
  const posters = home.trending
    .filter((m) => m.coverImage.large)
    .slice(0, 3)
    .map((m) => ({
      id: m.id,
      title: displayTitle(m.title),
      cover: m.coverImage.extraLarge ?? m.coverImage.large,
      color: m.coverImage.color,
    }))

  return (
    <PageTransition>
      <AuthSplit mode="signup" posters={posters} />
    </PageTransition>
  )
}
