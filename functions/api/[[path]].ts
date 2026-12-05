/**
 * Cloudflare Pages Function: First-party /api/* proxy & edge fallback.
 * Keeps browse, search, details, playback, CLI sync, and image fallbacks same-origin
 * on www.nyanime.qd.je so third-party blockers do not break anime loading.
 */

type CFContext = {
  request: Request;
  params?: { path?: string | string[] };
  waitUntil?: (promise: Promise<unknown>) => void;
};

const RENDER_ORIGIN = 'https://nyanime-5nwv.onrender.com';
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const ALLOWED_MEDIA_HOSTS = new Set([
  's4.anilist.co',
  'cdn.myanimelist.net',
  'media.kitsu.app',
  'media.kitsu.io',
  'artworks.thetvdb.com',
  'img1.ak.crunchyroll.com',
]);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

interface AniListNode {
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

const ANILIST_FIELDS = `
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

function mapAniListNode(media: AniListNode) {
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
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'NyAnime-Edge/1.0',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const json = (await res.json()) as { data?: Record<string, unknown>; errors?: Array<{ message?: string }> };
  if (json.errors?.length) throw new Error(json.errors[0]?.message || 'AniList GraphQL error');
  return json.data || {};
}

async function resolveBrowseEdgeFallback(subPath: string, url: URL): Promise<unknown | null> {
  if (subPath === '/browse/trending' || subPath === '/browse/popular' || subPath === '/browse/top' || subPath === '/browse/trendy') {
    const sortMap: Record<string, string> = {
      '/browse/trending': 'TRENDING_DESC',
      '/browse/popular': 'POPULARITY_DESC',
      '/browse/top': 'SCORE_DESC',
      '/browse/trendy': 'FAVOURITES_DESC',
    };
    const sort = sortMap[subPath] || 'TRENDING_DESC';
    const data = await queryAniList(
      `query { Page(page: 1, perPage: 25) { media(type: ANIME, isAdult: false, sort: [${sort}]) { ${ANILIST_FIELDS} } } }`
    );
    const media = (data.Page as { media?: AniListNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListNode) };
  }

  if (subPath === '/browse/seasonal') {
    const now = new Date();
    const month = now.getMonth();
    const seasonYear = now.getFullYear();
    const season = month <= 2 ? 'WINTER' : month <= 5 ? 'SPRING' : month <= 8 ? 'SUMMER' : 'FALL';
    const data = await queryAniList(
      `query($season: MediaSeason, $seasonYear: Int) { Page(page: 1, perPage: 25) { media(type: ANIME, isAdult: false, season: $season, seasonYear: $seasonYear, sort: [POPULARITY_DESC]) { ${ANILIST_FIELDS} } } }`,
      { season, seasonYear }
    );
    const media = (data.Page as { media?: AniListNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListNode) };
  }

  if (subPath.startsWith('/browse/anime/')) {
    const id = parseInt(subPath.split('/').pop() || '', 10);
    if (!Number.isFinite(id) || id <= 0) return null;
    const data = await queryAniList(
      `query($id: Int) {
        byMal: Page(perPage: 1) { media(idMal: $id, type: ANIME) { ${ANILIST_FIELDS} } }
        byAnilist: Page(perPage: 1) { media(id: $id, type: ANIME) { ${ANILIST_FIELDS} } }
      }`,
      { id }
    );
    const byMal = (data.byMal as { media?: AniListNode[] } | undefined)?.media?.[0];
    const byAnilist = (data.byAnilist as { media?: AniListNode[] } | undefined)?.media?.[0];
    const media = byMal || byAnilist;
    return media ? { data: mapAniListNode(media) } : null;
  }

  if (subPath.startsWith('/browse/similar/')) {
    const malId = parseInt(subPath.split('/').pop() || '', 10);
    if (!Number.isFinite(malId) || malId <= 0) return { data: [] };
    const info = await queryAniList(
      `query($malId: Int) { Media(idMal: $malId, type: ANIME) { id genres } }`,
      { malId }
    );
    const mediaInfo = info.Media as { id?: number; genres?: string[] } | undefined;
    const genres = (mediaInfo?.genres || []).slice(0, 3);
    if (genres.length === 0) return { data: [] };
    const rec = await queryAniList(
      `query($genreIn: [String], $idNot: Int) { Page(page: 1, perPage: 6) { media(type: ANIME, isAdult: false, genre_in: $genreIn, id_not: $idNot, sort: [POPULARITY_DESC]) { ${ANILIST_FIELDS} } } }`,
      { genreIn: genres, idNot: mediaInfo?.id || 0 }
    );
    const media = (rec.Page as { media?: AniListNode[] } | undefined)?.media || [];
    return { data: media.map(mapAniListNode) };
  }

  if (subPath === '/browse/search') {
    const q = url.searchParams.get('q') || undefined;
    const genre = url.searchParams.get('genre') || undefined;
    const yearParam = url.searchParams.get('year') ? parseInt(url.searchParams.get('year') || '', 10) : NaN;
    const statusParam = (url.searchParams.get('status') || '').toLowerCase();
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const statusMap: Record<string, string> = {
      airing: 'RELEASING',
      complete: 'FINISHED',
      upcoming: 'NOT_YET_RELEASED',
    };
    const variables: Record<string, unknown> = {
      page,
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
          media(type: ANIME, isAdult: false, sort: [${sortClause}], search: $search, genre_in: $genreIn, seasonYear: $seasonYear, status: $status) { ${ANILIST_FIELDS} }
        }
      }`,
      variables
    );
    const pageObj = data.Page as {
      pageInfo?: { lastPage?: number; hasNextPage?: boolean };
      media?: AniListNode[];
    } | undefined;
    return {
      data: {
        anime: (pageObj?.media || []).map(mapAniListNode),
        pagination: {
          hasNextPage: Boolean(pageObj?.pageInfo?.hasNextPage),
          totalPages: pageObj?.pageInfo?.lastPage || page,
        },
      },
    };
  }

  return null;
}

async function handleMediaProxy(url: URL): Promise<Response> {
  const src = url.searchParams.get('src') || '';
  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return new Response('Invalid media URL', { status: 400, headers: CORS_HEADERS });
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) {
    return new Response('Media host not allowed', { status: 403, headers: CORS_HEADERS });
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NyAnime/1.0)',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      return new Response('Upstream image unavailable', { status: upstream.status, headers: CORS_HEADERS });
    }
    const headers = new Headers(CORS_HEADERS);
    headers.set('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
    headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    return new Response(upstream.body, { status: 200, headers });
  } catch {
    return new Response('Media fetch failed', { status: 502, headers: CORS_HEADERS });
  }
}

export const onRequest = async (context: CFContext): Promise<Response> => {
  const { request } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';

  if (request.method === 'GET' && subPath === '/media') {
    return handleMediaProxy(url);
  }

  const targetUrl = `${RENDER_ORIGIN}/api${subPath}${url.search}`;
  const isBrowseGet = request.method === 'GET' && subPath.startsWith('/browse/');

  const forwardedHeaders = new Headers();
  for (const headerName of ['accept', 'content-type', 'authorization', 'x-firebase-uid', 'range']) {
    const val = request.headers.get(headerName);
    if (val) forwardedHeaders.set(headerName, val);
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers: forwardedHeaders,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      signal: AbortSignal.timeout(isBrowseGet ? 4500 : 25000),
    });

    if (isBrowseGet && upstream.ok) {
      const ct = upstream.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const headers = new Headers(CORS_HEADERS);
        headers.set('Content-Type', 'application/json; charset=utf-8');
        headers.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
        headers.set('X-Proxy-Source', 'render');
        return new Response(upstream.body, { status: upstream.status, headers });
      }
    }

    if (!isBrowseGet) {
      const headers = new Headers(CORS_HEADERS);
      const upstreamCt = upstream.headers.get('content-type');
      if (upstreamCt) headers.set('Content-Type', upstreamCt);
      const xSource = upstream.headers.get('x-data-source');
      if (xSource) headers.set('X-Data-Source', xSource);
      return new Response(upstream.body, { status: upstream.status, headers });
    }
  } catch {
    // Fall through to edge AniList fallback for /api/browse/*
  }

  if (isBrowseGet) {
    if (context.waitUntil) {
      context.waitUntil(fetch(`${RENDER_ORIGIN}/health`).catch(() => {}));
    }
    try {
      const edgeData = await resolveBrowseEdgeFallback(subPath, url);
      if (edgeData) {
        return new Response(JSON.stringify(edgeData), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=120, stale-while-revalidate=600',
            'X-Proxy-Source': 'edge-anilist',
          },
        });
      }
    } catch {
      // Fall through to 503
    }
  }

  return new Response(JSON.stringify({ error: 'Upstream service temporarily unavailable' }), {
    status: 503,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
