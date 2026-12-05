
import { getBackendUrl, getDirectBackendUrl } from '@/lib/apiConfig';
import { reportContentBlocked } from '@/lib/mediaFallback';

// Backend proxy for browse, search, and recommendation data via /api/browse/*.

export interface JikanAnimeResponse {
  data: JikanAnime[];
  pagination: {
    last_visible_page: number;
    has_next_page: boolean;
    current_page: number;
    items: {
      count: number;
      total: number;
      per_page: number;
    };
  };
}

export interface JikanAnime {
  mal_id: number;
  title: string;
  title_english?: string;
  title_japanese?: string;
  images: {
    jpg: {
      image_url: string;
      small_image_url: string;
      large_image_url: string;
    };
    webp: {
      image_url: string;
      small_image_url: string;
      large_image_url: string;
    };
  };
  synopsis: string;
  status: string;
  genres: { mal_id: number; name: string; type: string }[];
  studios?: { mal_id: number; name: string; type: string }[];
  score: number;
  year: number;
  episodes: number;
  aired: {
    from: string;
    to: string;
  };
  trailer?: {
    youtube_id?: string;
    url?: string;
  };
}

export interface AnimeData {
  id: number;
  title: string;
  title_japanese?: string;
  image: string;
  category: string;
  rating: string;
  year: string;
  episodes?: number;
  similarAnime?: AnimeData[];
  synopsis?: string;
  trailerId?: string;
  studios?: string;
  // Add missing properties used in VideoPage.tsx
  type?: string;
  status?: string;
  title_english?: string; // Added for VideoPage.tsx
  duration?: string;      // Added for VideoPage.tsx
  airing?: boolean;       // Added to indicate if anime is still airing
  airingEpisodes?: number; // Number of currently aired episodes
  airedFrom?: string;     // ISO date string for when the anime started airing
}

const BACKEND_URL = getBackendUrl();
const DIRECT_BACKEND_URL = getDirectBackendUrl();
const YOUTUBE_API_KEY = import.meta.env.VITE_YOUTUBE_API_KEY;

// Client-side search re-ranking

const SEARCH_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'of', 'to', 'in', 'on', 'for', 'from', 'at', 'by',
  'season', 'part', 'episode', 'movie', 'film', 'special', 'ova', 'oad', 'ona',
]);

const SEARCH_TOKEN_SYNONYMS: Record<string, string[]> = {
  noble: ['kizoku'],
  reincarnation: ['tensei'],
  doctor: ['dr'],
  dr: ['doctor'],
  demon: ['maou'],
  king: ['ou'],
};

const normalizeSearchText = (value: string): string => {
  return value
    .toLowerCase()
    .replace(/\./g, ' ')
    .replace(/[:\-_/]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const tokenizeSearchText = (value: string): string[] => {
  return normalizeSearchText(value)
    .split(' ')
    .filter((token) => token.length >= 2 && !SEARCH_STOPWORDS.has(token));
};

const expandSearchTokens = (tokens: string[]): string[] => {
  const expanded = new Set<string>();
  for (const token of tokens) {
    expanded.add(token);
    for (const synonym of SEARCH_TOKEN_SYNONYMS[token] || []) {
      expanded.add(synonym);
    }
  }
  return Array.from(expanded);
};

const scoreAnimeSearchMatch = (anime: AnimeData, query: string): number => {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 0;

  const primary = normalizeSearchText(anime.title || '');
  const english = normalizeSearchText(anime.title_english || '');
  const japanese = normalizeSearchText(anime.title_japanese || '');
  const combined = `${primary} ${english} ${japanese}`.trim();

  const queryTokens = expandSearchTokens(tokenizeSearchText(query));
  const titleTokens = new Set(expandSearchTokens(tokenizeSearchText(`${anime.title || ''} ${anime.title_english || ''} ${anime.title_japanese || ''}`)));

  let score = 0;

  if (primary === qNorm || english === qNorm || japanese === qNorm) score += 250;
  if (primary.startsWith(qNorm) || english.startsWith(qNorm) || japanese.startsWith(qNorm)) score += 150;
  if (primary.includes(qNorm) || english.includes(qNorm) || japanese.includes(qNorm)) score += 100;
  if (combined.includes(qNorm)) score += 70;

  if (queryTokens.length > 0) {
    let overlap = 0;
    for (const token of queryTokens) {
      if (titleTokens.has(token)) overlap += 1;
    }
    const overlapRatio = overlap / queryTokens.length;
    score += Math.round(overlapRatio * 120);

    const allTokensPresent = queryTokens.every((token) => titleTokens.has(token));
    if (allTokensPresent) score += 80;
  }

  const rating = Number(anime.rating);
  if (Number.isFinite(rating)) {
    score += Math.round(rating * 2);
  }

  // Give a slight preference to newer entries only when title confidence ties.
  const year = Number(anime.year);
  if (Number.isFinite(year)) {
    score += Math.max(0, Math.min(8, year - 2010));
  }

  return score;
};

const rerankAnimeResults = (animes: AnimeData[], query?: string): AnimeData[] => {
  if (!query || !query.trim()) return animes;

  const scored = animes.map((anime) => ({ anime, score: scoreAnimeSearchMatch(anime, query) }));
  scored.sort((a, b) => b.score - a.score);

  // Keep broad results but prioritize matches strongly.
  return scored.map((item) => item.anime);
};

// ── Backend fetch helper ─────────────────────────────────────────────────

const BROWSE_STORAGE_PREFIX = 'nyanime:browse:v1:';
const BROWSE_FRESH_MS = 10 * 60 * 1000;
const BROWSE_STALE_MS = 24 * 60 * 60 * 1000;
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const inFlightBrowse = new Map<string, Promise<unknown>>();
let backendWakeRequestedAt = 0;

interface AniListMediaNode {
  id: number;
  idMal?: number | null;
  title?: { romaji?: string | null; english?: string | null; native?: string | null };
  coverImage?: { extraLarge?: string | null; large?: string | null };
  description?: string | null;
  status?: string | null;
  episodes?: number | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  genres?: string[] | null;
  studios?: { nodes?: Array<{ name?: string | null }> } | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  trailer?: { id?: string | null; site?: string | null } | null;
  nextAiringEpisode?: { episode?: number | null } | null;
  format?: string | null;
}

const ANILIST_MEDIA_FIELDS = `
  id idMal
  title { romaji english native }
  coverImage { extraLarge large }
  description(asHtml: false)
  status episodes seasonYear averageScore
  genres studios { nodes { name } }
  startDate { year month day }
  trailer { id site }
  nextAiringEpisode { episode }
  format
`;

function mapAniListMedia(media: AniListMediaNode): AnimeData {
  const isAiring = media.status === 'RELEASING';
  const year = media.seasonYear || media.startDate?.year;
  const airingEpisodes =
    isAiring && media.nextAiringEpisode?.episode
      ? Math.max(0, media.nextAiringEpisode.episode - 1)
      : undefined;

  return {
    id: media.idMal || media.id,
    title: media.title?.english || media.title?.romaji || 'Unknown',
    title_japanese: media.title?.native || undefined,
    title_english: media.title?.english || media.title?.romaji || 'Unknown',
    image: media.coverImage?.extraLarge || media.coverImage?.large || '/placeholder.svg',
    category: media.genres?.length ? media.genres.join(', ') : 'Unknown',
    rating: media.averageScore ? (media.averageScore / 10).toFixed(1) : 'N/A',
    year: year ? String(year) : 'Unknown',
    episodes: media.episodes || undefined,
    synopsis: media.description || undefined,
    trailerId: media.trailer?.site === 'youtube' && media.trailer.id ? media.trailer.id : undefined,
    studios: media.studios?.nodes?.map((s) => s.name).filter(Boolean).join(', ') || 'Unknown',
    status:
      media.status === 'RELEASING'
        ? 'Currently Airing'
        : media.status === 'FINISHED'
        ? 'Finished Airing'
        : media.status === 'NOT_YET_RELEASED'
        ? 'Not yet aired'
        : media.status || 'Unknown',
    type: media.format === 'MOVIE' ? 'Movie' : 'TV',
    airing: isAiring,
    airingEpisodes,
    airedFrom: media.startDate?.year
      ? `${media.startDate.year}-${String(media.startDate.month || 1).padStart(2, '0')}-${String(media.startDate.day || 1).padStart(2, '0')}`
      : undefined,
    duration: '24:00',
  };
}

async function queryAniList(query: string, variables: Record<string, unknown> = {}) {
  const res = await fetch(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(7500),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const json = (await res.json()) as { data?: Record<string, unknown>; errors?: Array<{ message?: string }> };
  if (json.errors?.length) throw new Error(json.errors[0]?.message || 'AniList GraphQL error');
  return json.data || {};
}

async function fetchAniListBrowseFallback<T>(path: string): Promise<T | null> {
  const cleanPath = path.split('?')[0];

  if (cleanPath === '/api/browse/trending' || cleanPath === '/api/browse/trendy' || cleanPath === '/api/browse/popular' || cleanPath === '/api/browse/top') {
    const sortMap: Record<string, string> = {
      '/api/browse/trending': 'TRENDING_DESC',
      '/api/browse/popular': 'POPULARITY_DESC',
      '/api/browse/top': 'SCORE_DESC',
      '/api/browse/trendy': 'FAVOURITES_DESC',
    };
    const sort = sortMap[cleanPath] || 'TRENDING_DESC';
    const data = await queryAniList(
      `query { Page(page: 1, perPage: 25) { media(type: ANIME, isAdult: false, sort: [${sort}]) { ${ANILIST_MEDIA_FIELDS} } } }`
    );
    const media = (data.Page as { media?: AniListMediaNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListMedia) } as T;
  }

  if (cleanPath === '/api/browse/seasonal') {
    const now = new Date();
    const month = now.getMonth();
    const seasonYear = now.getFullYear();
    const season = month <= 2 ? 'WINTER' : month <= 5 ? 'SPRING' : month <= 8 ? 'SUMMER' : 'FALL';
    const data = await queryAniList(
      `query($season: MediaSeason, $seasonYear: Int) { Page(page: 1, perPage: 25) { media(type: ANIME, isAdult: false, season: $season, seasonYear: $seasonYear, sort: [POPULARITY_DESC]) { ${ANILIST_MEDIA_FIELDS} } } }`,
      { season, seasonYear }
    );
    const media = (data.Page as { media?: AniListMediaNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListMedia) } as T;
  }

  if (cleanPath.startsWith('/api/browse/anime/')) {
    const numericId = parseInt(cleanPath.split('/').pop() || '', 10);
    if (!Number.isFinite(numericId) || numericId <= 0) return null;
    const data = await queryAniList(
      `query($id: Int) {
        byMal: Page(perPage: 1) { media(idMal: $id, type: ANIME) { ${ANILIST_MEDIA_FIELDS} } }
        byAnilist: Page(perPage: 1) { media(id: $id, type: ANIME) { ${ANILIST_MEDIA_FIELDS} } }
      }`,
      { id: numericId }
    );
    const byMal = (data.byMal as { media?: AniListMediaNode[] } | undefined)?.media?.[0];
    const byAnilist = (data.byAnilist as { media?: AniListMediaNode[] } | undefined)?.media?.[0];
    const media = byMal || byAnilist;
    return media ? ({ data: mapAniListMedia(media) } as T) : null;
  }

  if (cleanPath.startsWith('/api/browse/similar/')) {
    const numericId = parseInt(cleanPath.split('/').pop() || '', 10);
    if (!Number.isFinite(numericId) || numericId <= 0) return { data: [] } as T;
    const info = await queryAniList(
      `query($malId: Int) { Media(idMal: $malId, type: ANIME) { id genres } }`,
      { malId: numericId }
    );
    const mediaInfo = info.Media as { id?: number; genres?: string[] } | undefined;
    const genres = (mediaInfo?.genres || []).slice(0, 3);
    if (genres.length === 0) return { data: [] } as T;
    const recData = await queryAniList(
      `query($genreIn: [String], $idNot: Int) { Page(page: 1, perPage: 6) { media(type: ANIME, isAdult: false, genre_in: $genreIn, id_not: $idNot, sort: [POPULARITY_DESC]) { ${ANILIST_MEDIA_FIELDS} } } }`,
      { genreIn: genres, idNot: mediaInfo?.id || 0 }
    );
    const media = (recData.Page as { media?: AniListMediaNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListMedia) } as T;
  }

  if (cleanPath === '/api/browse/search') {
    const queryString = path.includes('?') ? path.split('?')[1] : '';
    const params = new URLSearchParams(queryString);
    const q = params.get('q') || undefined;
    const genre = params.get('genre') || undefined;
    const yearParam = params.get('year') ? parseInt(params.get('year') || '', 10) : NaN;
    const statusParam = params.get('status')?.toLowerCase() || '';
    const pageParam = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

    const statusMap: Record<string, string> = {
      airing: 'RELEASING',
      complete: 'FINISHED',
      upcoming: 'NOT_YET_RELEASED',
    };

    const variables: Record<string, unknown> = {
      page: pageParam,
      perPage: 25,
      ...(q ? { search: q } : {}),
      ...(genre ? { genreIn: genre.split(',').map((g) => g.trim()).filter(Boolean) } : {}),
      ...(Number.isInteger(yearParam) && yearParam > 1900 && yearParam < 2100 ? { seasonYear: yearParam } : {}),
      ...(statusMap[statusParam] ? { status: statusMap[statusParam] } : {}),
    };

    const sortClause = q ? 'SEARCH_MATCH' : 'POPULARITY_DESC';
    const data = await queryAniList(
      `query($page: Int, $perPage: Int, $search: String, $genreIn: [String], $seasonYear: Int, $status: MediaStatus) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { lastPage hasNextPage }
          media(type: ANIME, isAdult: false, sort: [${sortClause}], search: $search, genre_in: $genreIn, seasonYear: $seasonYear, status: $status) { ${ANILIST_MEDIA_FIELDS} }
        }
      }`,
      variables
    );
    const pageObj = data.Page as {
      pageInfo?: { lastPage?: number; hasNextPage?: boolean };
      media?: AniListMediaNode[];
    } | undefined;
    const anime = (pageObj?.media || []).map(mapAniListMedia);
    return {
      data: {
        anime,
        pagination: {
          hasNextPage: Boolean(pageObj?.pageInfo?.hasNextPage),
          totalPages: pageObj?.pageInfo?.lastPage || pageParam,
        },
      },
    } as T;
  }

  return null;
}

function isCacheableBrowsePath(path: string): boolean {
  const cleanPath = path.split('?')[0];
  return (
    cleanPath === '/api/browse/trending' ||
    cleanPath === '/api/browse/popular' ||
    cleanPath === '/api/browse/seasonal' ||
    cleanPath === '/api/browse/top' ||
    cleanPath === '/api/browse/trendy'
  );
}

function wakeBackendInBackground() {
  if (!BACKEND_URL) return;
  const now = Date.now();
  if (now - backendWakeRequestedAt < 30000) return;
  backendWakeRequestedAt = now;
  fetch(`${BACKEND_URL}/health`).catch(() => {});
}

function readBrowseCache<T>(path: string): { data: T; fresh: boolean } | null {
  try {
    const raw = localStorage.getItem(`${BROWSE_STORAGE_PREFIX}${path}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: T };
    if (!parsed || typeof parsed.ts !== 'number' || !parsed.data) return null;
    const age = Date.now() - parsed.ts;
    if (age > BROWSE_STALE_MS) return null;
    return { data: parsed.data, fresh: age < BROWSE_FRESH_MS };
  } catch {
    return null;
  }
}

function writeBrowseCache<T>(path: string, data: T) {
  try {
    localStorage.setItem(`${BROWSE_STORAGE_PREFIX}${path}`, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchBrowseRemote<T>(path: string): Promise<T> {
  const existing = inFlightBrowse.get(path);
  if (existing) {
    return existing as Promise<T>;
  }

  const task = (async () => {
    // 1. Primary: same-origin /api/browse/* (proxied by Cloudflare Pages Functions -> Render + edge AniList fallback)
    const primaryUrl = `${BACKEND_URL}${path}`;
    try {
      const response = await fetch(primaryUrl, {
        signal: AbortSignal.timeout(6000),
        headers: { Accept: 'application/json' },
      });
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.includes('application/json')) {
        const json = (await response.json()) as T;
        if (isCacheableBrowsePath(path)) {
          writeBrowseCache(path, json);
        }
        return json;
      }
      throw new Error(`Primary ${response.status}: ${path}`);
    } catch (primaryErr) {
      // 2. Direct Render backend (useful during local preview without edge functions)
      if (DIRECT_BACKEND_URL && DIRECT_BACKEND_URL !== BACKEND_URL) {
        try {
          const directRes = await fetch(`${DIRECT_BACKEND_URL}${path}`, {
            signal: AbortSignal.timeout(5000),
            headers: { Accept: 'application/json' },
          });
          const directCt = directRes.headers.get('content-type') || '';
          if (directRes.ok && directCt.includes('application/json')) {
            const json = (await directRes.json()) as T;
            if (isCacheableBrowsePath(path)) {
              writeBrowseCache(path, json);
            }
            return json;
          }
        } catch {
          wakeBackendInBackground();
        }
      }

      console.warn(`[Fallback] Primary browse failed for ${path}, trying direct AniList/Jikan...`, primaryErr);

      // 3. Direct AniList GraphQL fallback
      try {
        const anilistResult = await fetchAniListBrowseFallback<T>(path);
        if (anilistResult) {
          if (isCacheableBrowsePath(path)) {
            writeBrowseCache(path, anilistResult);
          }
          return anilistResult;
        }
      } catch (anilistErr) {
        console.warn('AniList fallback failed, trying Jikan:', anilistErr);
      }

      // 4. Secondary fallback: direct Jikan v4 REST
      try {
        const cleanPath = path.split('?')[0];
        let jikanUrl = '';
        if (cleanPath === '/api/browse/trending' || cleanPath === '/api/browse/trendy') {
          jikanUrl = 'https://api.jikan.moe/v4/top/anime?filter=favorite&limit=25';
        } else if (cleanPath === '/api/browse/popular') {
          jikanUrl = 'https://api.jikan.moe/v4/top/anime?filter=bypopularity&limit=25';
        } else if (cleanPath === '/api/browse/top') {
          jikanUrl = 'https://api.jikan.moe/v4/top/anime?limit=25';
        } else if (cleanPath === '/api/browse/seasonal') {
          jikanUrl = 'https://api.jikan.moe/v4/seasons/now?limit=25';
        } else if (cleanPath.startsWith('/api/browse/anime/')) {
          const id = cleanPath.split('/').pop();
          jikanUrl = `https://api.jikan.moe/v4/anime/${id}/full`;
        } else if (cleanPath === '/api/browse/search' && path.includes('?')) {
          const query = path.split('?')[1];
          jikanUrl = `https://api.jikan.moe/v4/anime?${query}&sfw=true`;
        }

        if (jikanUrl) {
          const jikanRes = await fetch(jikanUrl, { signal: AbortSignal.timeout(7500) });
          if (jikanRes.ok) {
            const jikanData = (await jikanRes.json()) as { data: JikanAnime | JikanAnime[] };
            if (cleanPath === '/api/browse/search') {
              const items = Array.isArray(jikanData.data) ? jikanData.data.map(formatAnimeData) : [];
              return { data: { anime: items, pagination: { hasNextPage: false, totalPages: 1 } } } as T;
            }
            const formatted = Array.isArray(jikanData.data)
              ? ({ data: jikanData.data.map(formatAnimeData) } as T)
              : ({ data: formatAnimeData(jikanData.data) } as T);
            if (isCacheableBrowsePath(path)) {
              writeBrowseCache(path, formatted);
            }
            return formatted;
          }
        }
      } catch (fallbackErr) {
        console.error('Jikan fallback also failed:', fallbackErr);
      }

      reportContentBlocked('catalog');
      throw primaryErr;
    } finally {
      inFlightBrowse.delete(path);
    }
  })();

  inFlightBrowse.set(path, task);
  return task;
}

async function browseFetch<T>(path: string): Promise<T> {
  const cached = readBrowseCache<T>(path);
  if (cached) {
    if (!cached.fresh) {
      void fetchBrowseRemote<T>(path).catch(() => {});
    }
    return cached.data;
  }
  return fetchBrowseRemote<T>(path);
}

// ── Genre ID map (kept for URL parameter construction) ───────────────────
const GENRE_ID_MAP: Record<string, number> = {
  'action': 1,
  'adventure': 2,
  'comedy': 4,
  'drama': 8,
  'fantasy': 10,
  'horror': 14,
  'mystery': 7,
  'romance': 22,
  'sci-fi': 24,
  'slice of life': 36,
  'sports': 30,
  'supernatural': 37,
  'suspense': 41,
  'ecchi': 9,
  'mecha': 18,
  'music': 19,
  'psychological': 40,
  'school': 23,
  'shounen': 27,
  'shoujo': 25,
  'seinen': 42,
  'isekai': 62,
  'military': 38,
  'historical': 13,
  'martial arts': 17,
  'space': 29,
  'vampire': 32,
  'harem': 35,
  'parody': 20,
  'samurai': 21,
  'super power': 31,
};

// Helper to format API data to our app format (kept for backward compatibility
// with any code path that receives raw Jikan data from other endpoints)
const formatAnimeData = (anime: JikanAnime): AnimeData => {
  // Determine airing status directly from Jikan API data (no overrides)
  const airing = anime.status === "Currently Airing";
  const effectiveEpisodes = anime.episodes;
  const effectiveStatus = anime.status;
  
  // We no longer calculate airingEpisodes from the start date manually because it's highly inaccurate due to hiatuses, delays, or double-episode releases. We will rely on the streaming API's episode list to determine the actual number of aired episodes.
  const airingEpisodes: number | undefined = undefined;

  
  return {
    id: anime.mal_id,
    title: anime.title,
    title_japanese: anime.title_japanese || undefined,
    image: anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '/placeholder.svg',
    category: anime.genres ? anime.genres.map(genre => genre.name).join(", ") : "Unknown",
    rating: anime.score ? anime.score.toString() : "N/A",
    year: anime.year ? anime.year.toString() : "Unknown",
    episodes: effectiveEpisodes || undefined,
    synopsis: anime.synopsis,
    trailerId: anime.trailer?.youtube_id,
    studios: anime.studios ? anime.studios.map(studio => studio.name).join(", ") : "Unknown",
    duration: "24:00", // Default duration if not available
    title_english: anime.title_english || anime.title, // Use English title from API, fallback to regular title
    status: effectiveStatus,
    type: (effectiveEpisodes ?? anime.episodes) === 1 ? "Movie" : "TV",
    airing: airing,
    airingEpisodes: airingEpisodes,
    airedFrom: anime.aired?.from || undefined
  };
};

// Find trailer for anime using YouTube API if not provided by Jikan
const findAnimeTrailer = async (animeTitle: string): Promise<string | undefined> => {
  if (!YOUTUBE_API_KEY) return undefined;
  
  try {
    const searchQuery = encodeURIComponent(`${animeTitle} anime official trailer`);
    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${searchQuery}&type=video&maxResults=1&key=${YOUTUBE_API_KEY}`
    );
    
    if (!response.ok) {
      throw new Error(`YouTube API responded with ${response.status}: ${response.statusText}`);
    }
    
    const data = await response.json();
    if (data.items && data.items.length > 0) {
      return data.items[0].id.videoId;
    }
    return undefined;
  } catch (error) {
    console.error("Error fetching trailer from YouTube:", error);
    return undefined;
  }
};

// ── Browse fetchers (all go through backend /api/browse/* routes) ─────────

// Fetch trending/popular anime
export const fetchTrendingAnime = async (): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>('/api/browse/trending');
    return resp.data || [];
  } catch (error) {
    console.error("Error fetching trending anime:", error);
    return [];
  }
};

// Fetch popular anime of all time
export const fetchPopularAnime = async (): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>('/api/browse/popular');
    return resp.data || [];
  } catch (error) {
    console.error("Error fetching popular anime:", error);
    return [];
  }
};

// Fetch all-time top-ranked anime (by score, unfiltered)
export const fetchTopAnime = async (): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>('/api/browse/top');
    return resp.data || [];
  } catch (error) {
    console.error("Error fetching top anime:", error);
    return [];
  }
};

// Fetch "trendy" anime — ranked by current favorite count (buzz, not raw member count)
export const fetchTrendyAnime = async (): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>('/api/browse/trendy');
    return resp.data || [];
  } catch (error) {
    console.error("Error fetching trendy anime:", error);
    return [];
  }
};

// Fetch seasonal anime (current season)
export const fetchSeasonalAnime = async (): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>('/api/browse/seasonal');
    return resp.data || [];
  } catch (error) {
    console.error("Error fetching seasonal anime:", error);
    return [];
  }
};

// Search anime by title with multiple filters
export const searchAnime = async (
  query?: string,
  genre?: string,
  year?: string,
  status?: string,
  page: number = 1
): Promise<{ anime: AnimeData[], pagination: { hasNextPage: boolean, totalPages: number } }> => {
  try {
    // Build query params for the backend search route
    const params = new URLSearchParams();
    if (query) params.set('q', query);

    // Pass genre strings directly to the backend
    if (genre) {
      params.set('genre', genre);
    }

    if (year) params.set('year', year);

    if (status) {
      const statusMap: Record<string, string> = {
        Airing: 'airing',
        Completed: 'complete',
        Upcoming: 'upcoming',
      };
      params.set('status', statusMap[status] || status);
    }

    params.set('page', String(page));

    const resp = await browseFetch<{
      data: { anime: AnimeData[], pagination: { hasNextPage: boolean, totalPages: number } }
    }>(`/api/browse/search?${params.toString()}`);

    const result = resp.data;

    // Client-side re-ranking for relevance (same logic as before)
    const ranked = rerankAnimeResults(result.anime || [], query);

    return {
      anime: ranked,
      pagination: result.pagination || { hasNextPage: false, totalPages: 0 },
    };
  } catch (error) {
    console.error("Error searching anime:", error);
    return { anime: [], pagination: { hasNextPage: false, totalPages: 0 } };
  }
};

// Get anime by ID
export const getAnimeById = async (id: number): Promise<AnimeData | null> => {
  try {
    const resp = await browseFetch<{ data: AnimeData }>(`/api/browse/anime/${id}`);

    if (!resp.data) return null;

    let animeData = resp.data;

    // If no trailer ID is available, try to find one using YouTube API
    if (!animeData.trailerId && YOUTUBE_API_KEY) {
      const youtubeTrailerId = await findAnimeTrailer(animeData.title);
      animeData = { ...animeData, trailerId: youtubeTrailerId };
    }

    // Get similar anime (recommendations)
    const similarAnime = await getSimilarAnime(id);

    return {
      ...animeData,
      similarAnime
    };
  } catch (error) {
    console.error(`Error fetching anime with ID ${id}:`, error);
    return null;
  }
};

// Get similar anime recommendations
export const getSimilarAnime = async (id: number): Promise<AnimeData[]> => {
  try {
    const resp = await browseFetch<{ data: AnimeData[] }>(`/api/browse/similar/${id}`);
    return resp.data || [];
  } catch (error) {
    console.error(`Error fetching similar anime for ID ${id}:`, error);
    return [];
  }
};

// Get genres list (static — Jikan genre list rarely changes)
export const fetchGenres = async (): Promise<string[]> => {
  return Object.keys(GENRE_ID_MAP).map(
    genre => genre.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  );
};
