export type Title = {
  romaji: string | null
  english: string | null
  native: string | null
}

export type Media = {
  id: number
  idMal: number | null
  title: Title
  coverImage: { extraLarge: string | null; large: string | null; color: string | null }
  bannerImage: string | null
  description: string | null
  genres: string[]
  averageScore: number | null
  episodes: number | null
  duration: number | null
  status: string | null
  season: string | null
  seasonYear: number | null
  format: string | null
  studios: { nodes: { name: string }[] }
  nextAiringEpisode: { episode: number; airingAt: number } | null
  trailer?: { id: string | null; site: string | null } | null
}

export type AiringItem = {
  id: number
  episode: number
  airingAt: number
  media: {
    id: number
    isAdult: boolean
    popularity: number
    title: Title
    coverImage: { large: string | null; color: string | null }
    format: string | null
  }
}

export type Character = {
  role: string
  node: { id: number; name: { full: string | null; native: string | null }; image: { large: string | null } }
  voiceActors: { id: number; name: { full: string | null; native: string | null }; image: { medium: string | null } }[]
}

export type Relation = {
  relationType: string
  node: {
    id: number
    type: string
    format: string | null
    status: string | null
    seasonYear: number | null
    title: Title
    coverImage: { large: string | null; color: string | null }
  }
}

export type MediaDetail = Media & {
  source: string | null
  streamingEpisodes: { title: string | null; thumbnail: string | null }[]
  episodeDetails?: Record<
    number,
    { title: string | null; brief: string | null; thumbnail: string | null; airedAt: number | null }
  >
  characters: { edges: Character[] }
  relations: { edges: Relation[] }
  recommendations: { nodes: { mediaRecommendation: Media | null }[] }
  airingSchedule: { nodes: { episode: number; airingAt: number }[] }
}

export type Episode = {
  number: number
  title: string | null
  brief?: string | null
  airedAt: number | null
  thumbnail: string | null
  aired: boolean
}
