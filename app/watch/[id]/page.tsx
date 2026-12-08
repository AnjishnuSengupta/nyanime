import { redirect } from 'next/navigation'

export default async function WatchAnimeIndexPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/watch/${id}/1`)
}
