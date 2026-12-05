import { getBackendUrl } from '@/lib/apiConfig';

export interface AnimeBasicInfo {
  id: string;
  malId: number;
  title: string;
  image: string;
  totalEpisodes?: number;
  status?: string;
  genres?: string[];
  releaseYear?: string;
}

interface JikanAnimeDetail {
  mal_id: number;
  title?: string;
  title_english?: string;
  images?: { jpg?: { large_image_url?: string; image_url?: string } };
  episodes?: number;
  status?: string;
  genres?: Array<{ name: string }>;
  year?: number;
}

const animeCache = new Map<number, AnimeBasicInfo>();
const BACKEND_URL = getBackendUrl();

/**
 * Fetch anime info via the backend browse proxy (which handles Jikan + AniList fallback)
 */
export const fetchAnimeInfo = async (malId: number): Promise<AnimeBasicInfo | null> => {
  // Check cache first
  const cachedInfo = animeCache.get(malId);
  if (cachedInfo) {
    return cachedInfo;
  }

  try {
    const response = await fetch(`${BACKEND_URL}/api/browse/anime/${malId}`, {
      signal: AbortSignal.timeout(15000),
    });
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const resp = await response.json();
    const anime = resp.data;
    
    if (!anime) return null;

    const animeInfo: AnimeBasicInfo = {
      id: String(anime.id),
      malId: Number(anime.id),
      title: anime.title || anime.title_english || 'Unknown Anime',
      image: anime.image || '/placeholder.svg',
      totalEpisodes: anime.episodes || 0,
      status: anime.status,
      genres: anime.category ? anime.category.split(', ').filter(Boolean) : [],
      releaseYear: anime.year || 'Unknown',
    };
    
    // Cache the result
    animeCache.set(malId, animeInfo);
    
    return animeInfo;
  } catch (error) {
    console.warn(`[Fallback] Error fetching anime info from backend for MAL ID ${malId}, attempting Jikan/AniList fallback:`, error);
    try {
      const jikanRes = await fetch(`https://api.jikan.moe/v4/anime/${malId}/full`, {
        signal: AbortSignal.timeout(7000),
      });
      if (jikanRes.ok) {
        const jikanData = (await jikanRes.json()) as { data?: JikanAnimeDetail };
        const anime = jikanData.data;
        if (anime) {
          const animeInfo: AnimeBasicInfo = {
            id: String(anime.mal_id),
            malId: Number(anime.mal_id),
            title: anime.title || anime.title_english || 'Unknown Anime',
            image: anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '/placeholder.svg',
            totalEpisodes: anime.episodes || 0,
            status: anime.status,
            genres: anime.genres ? anime.genres.map((g) => g.name) : [],
            releaseYear: anime.year ? String(anime.year) : 'Unknown',
          };
          animeCache.set(malId, animeInfo);
          return animeInfo;
        }
      }
    } catch (fallbackErr) {
      console.warn(`Jikan fallback failed for MAL ID ${malId}, trying AniList:`, fallbackErr);
    }

    try {
      const alRes = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: `query($id: Int) { Media(idMal: $id, type: ANIME) { id idMal title { english romaji } coverImage { large } episodes status genres seasonYear } }`,
          variables: { id: malId },
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (alRes.ok) {
        const alJson = (await alRes.json()) as {
          data?: {
            Media?: {
              id: number;
              idMal?: number;
              title?: { english?: string; romaji?: string };
              coverImage?: { large?: string };
              episodes?: number;
              status?: string;
              genres?: string[];
              seasonYear?: number;
            };
          };
        };
        const media = alJson?.data?.Media;
        if (media) {
          const resolvedMalId = Number(media.idMal || malId);
          const animeInfo: AnimeBasicInfo = {
            id: String(resolvedMalId),
            malId: resolvedMalId,
            title: media.title?.english || media.title?.romaji || 'Unknown Anime',
            image: media.coverImage?.large || '/placeholder.svg',
            totalEpisodes: media.episodes || 0,
            status: media.status || 'Unknown',
            genres: media.genres || [],
            releaseYear: media.seasonYear ? String(media.seasonYear) : 'Unknown',
          };
          animeCache.set(malId, animeInfo);
          return animeInfo;
        }
      }
    } catch (alErr) {
      console.error(`AniList fallback failed for MAL ID ${malId}:`, alErr);
    }
    return null;
  }
};

/**
 * Fetch multiple anime infos in parallel (no rate limiting needed — backend handles it)
 */
export const fetchMultipleAnimeInfo = async (malIds: number[]): Promise<(AnimeBasicInfo | null)[]> => {
  return Promise.all(malIds.map(id => fetchAnimeInfo(id)));
};

/**
 * Search anime by title using the backend search proxy
 */
export const searchAnimeByTitle = async (title: string): Promise<AnimeBasicInfo[]> => {
  try {
    const response = await fetch(
      `${BACKEND_URL}/api/browse/search?q=${encodeURIComponent(title)}&page=1`,
      { signal: AbortSignal.timeout(15000) }
    );
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const resp = await response.json();
    const result = resp.data;

    if (!result?.anime) return [];

    return result.anime.slice(0, 10).map((anime: Record<string, unknown>): AnimeBasicInfo => {
      return {
        id: String(anime.id),
        malId: Number(anime.id),
        title: String(anime.title || anime.title_english || 'Unknown Anime'),
        image: String(anime.image || '/placeholder.svg'),
        totalEpisodes: Number(anime.episodes) || 0,
        status: String(anime.status || 'Unknown'),
        genres: anime.category ? String(anime.category).split(', ').filter(Boolean) : [],
        releaseYear: String(anime.year || 'Unknown'),
      };
    });
  } catch (error) {
    console.warn(`[Fallback] Error searching anime from backend, attempting Jikan fallback:`, error);
    try {
      const jikanRes = await fetch(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&sfw=true`);
      if (jikanRes.ok) {
        const jikanData = (await jikanRes.json()) as { data?: JikanAnimeDetail[] };
        if (!jikanData.data) return [];
        
        return jikanData.data.slice(0, 10).map((anime): AnimeBasicInfo => {
          return {
            id: String(anime.mal_id),
            malId: Number(anime.mal_id),
            title: String(anime.title || anime.title_english || 'Unknown Anime'),
            image: String(anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '/placeholder.svg'),
            totalEpisodes: Number(anime.episodes) || 0,
            status: String(anime.status || 'Unknown'),
            genres: anime.genres ? anime.genres.map((g) => g.name) : [],
            releaseYear: anime.year ? String(anime.year) : 'Unknown',
          };
        });
      }
    } catch (fallbackErr) {
      console.error(`Jikan search fallback failed:`, fallbackErr);
    }
    return [];
  }
};

/**
 * Get anime info with fallback to search if MAL ID fetch fails
 */
export const getAnimeInfoWithFallback = async (malId: number, title?: string): Promise<AnimeBasicInfo> => {
  // Try to fetch by MAL ID first
  const animeInfo = await fetchAnimeInfo(malId);
  
  if (animeInfo) {
    return animeInfo;
  }
  
  // If MAL ID fetch fails and we have a title, try searching
  if (title) {
    const searchResults = await searchAnimeByTitle(title);
    if (searchResults.length > 0) {
      return searchResults[0];
    }
  }
  
  // Return fallback data
  return {
    id: malId.toString(),
    malId,
    title: title || `Anime ${malId}`,
    image: '/placeholder.svg',
    totalEpisodes: 0,
    status: 'Unknown',
    genres: [],
    releaseYear: 'Unknown',
  };
};

/**
 * Clear the anime cache (useful for testing or memory management)
 */
export const clearAnimeCache = () => {
  animeCache.clear();
};
