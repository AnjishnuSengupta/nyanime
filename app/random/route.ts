import { redirect } from 'next/navigation'
import { getRandomId } from '@/lib/anilist'

export const dynamic = 'force-dynamic'

export async function GET() {
  const id = await getRandomId()
  redirect(`/anime/${id}`)
}
