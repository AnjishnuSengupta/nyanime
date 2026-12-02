/**
 * Cloudflare Pages Function: /aniwatch compatibility endpoint
 * Uses Jikan API for search/metadata and AniList/Render backend for playback orchestration.
 * Replaces legacy dead Consumet endpoints so Cloudflare Pages deployments never call offline hosts.
 */
type CFContext = {
  request: Request;
  env?: Record<string, string>;
};

interface JikanItem {
  mal_id?: number;
  title?: string;
  title_english?: string;
  images?: { jpg?: { image_url?: string } };
  type?: string;
  status?: string;
  synopsis?: string;
  episodes?: number;
  genres?: Array<{ name?: string }>;
}

interface PlaybackSource {
  url?: string;
  quality?: string;
  isM3U8?: boolean;
  type?: string;
}

interface PlaybackPayload {
  sources?: PlaybackSource[];
  tracks?: unknown[];
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

function ok(data: unknown, cacheSecs = 60) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, s-maxage=${cacheSecs}, stale-while-revalidate=300`,
      ...corsHeaders,
    },
  });
}

function fail(status: number, message: string) {
  return new Response(JSON.stringify({ success: false, error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

async function jikanGet(path: string) {
  const res = await fetch(`https://api.jikan.moe/v4${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'nyanime/cloudflare-pages' },
  });
  if (!res.ok) throw new Error(`Jikan HTTP ${res.status}`);
  return res.json() as Promise<{ data?: JikanItem | JikanItem[] }>;
}

export const onRequest = async (context: CFContext) => {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...corsHeaders, 'Access-Control-Max-Age': '86400' },
    });
  }

  const params = new URL(request.url).searchParams;
  const action = params.get('action');
  if (!action) return fail(400, 'Missing action param');

  try {
    switch (action) {
      case 'home':
        return ok({
          spotlightAnimes: [],
          trendingAnimes: [],
          latestEpisodeAnimes: [],
          top10Animes: { today: [], week: [], month: [] },
          provider: 'nyanime-orchestrator',
          providers: ['zokoanime', 'shiro', 'hianime', 'shonen', 'animeheaven', 'vidsrc'],
        }, 30);

      case 'search':
      case 'suggestions': {
        const q = params.get('q')?.trim();
        if (!q) return fail(400, 'Missing q');
        const page = Number(params.get('page') || '1') || 1;
        const limit = action === 'suggestions' ? 10 : 25;
        const jikan = await jikanGet(`/anime?q=${encodeURIComponent(q)}&page=${page}&limit=${limit}`);
        const animes = (Array.isArray(jikan.data) ? jikan.data : []).map((item) => ({
          id: `jikan::${item.mal_id}`,
          name: item.title_english || item.title || '',
          poster: item.images?.jpg?.image_url || '',
          type: item.type || 'TV',
          episodes: { sub: Number(item.episodes || 0), dub: 0 },
        }));
        if (!animes.length) return fail(404, 'No results found');
        if (action === 'suggestions') {
          return ok(animes.map(({ id, name, poster }) => ({ id, name, poster })), 60);
        }
        return ok({ currentPage: page, totalPages: 1, hasNextPage: false, provider: 'jikan', animes }, 120);
      }

      case 'info':
      case 'episodes': {
        const idParam = params.get('id');
        if (!idParam) return fail(400, 'Missing id');
        const rawId = idParam.replace(/^jikan::/, '');
        if (!/^\d+$/.test(rawId)) return fail(400, 'Invalid anime ID');
        const jikan = await jikanGet(`/anime/${rawId}`);
        const item = (!Array.isArray(jikan.data) && jikan.data) ? jikan.data : {};
        const count = Math.max(1, Number(item.episodes || 1));
        const episodes = Array.from({ length: count }, (_, idx) => ({
          number: idx + 1,
          title: `Episode ${idx + 1}`,
          episodeId: `${rawId}::ep-${idx + 1}`,
          isFiller: false,
        }));
        if (action === 'episodes') {
          return ok({ totalEpisodes: episodes.length, episodes }, 300);
        }
        return ok({
          id: idParam,
          name: item.title_english || item.title || '',
          poster: item.images?.jpg?.image_url || '',
          description: item.synopsis || '',
          stats: {
            type: item.type || 'TV',
            status: item.status || 'Unknown',
            episodes: { sub: episodes.length, dub: 0 },
          },
          genres: Array.isArray(item.genres) ? item.genres.map((g) => g.name) : [],
          episodes: { sub: episodes, dub: [] },
        }, 300);
      }

      case 'servers': {
        const episodeId = params.get('episodeId');
        if (!episodeId) return fail(400, 'Missing episodeId');
        return ok({
          episodeId,
          episodeNo: 0,
          sub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          dub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          raw: [],
        }, 60);
      }

      case 'sources': {
        const episodeId = params.get('episodeId');
        if (!episodeId) return fail(400, 'Missing episodeId');
        const [rawId, epPart] = episodeId.split('::');
        const epNum = parseInt(String(epPart || '1').replace(/^ep-/, ''), 10) || 1;
        const category = params.get('category') === 'dub' ? 'dub' : 'sub';
        const backendBase = (env?.RENDER_STREAM_PROXY || env?.BACKEND_API_URL || 'https://nyanime-5nwv.onrender.com').replace(/\/+$/, '');
        const playbackRes = await fetch(`${backendBase}/api/anime/${encodeURIComponent(rawId)}/playback?episode=${epNum}&audio=${category}`);
        if (!playbackRes.ok) return fail(502, 'Backend playback orchestrator unavailable');
        const payload = await playbackRes.json() as PlaybackPayload;
        const sources = (payload.sources || []).filter((s) => s.type !== 'torrent');
        if (!sources.length) return fail(404, 'No streaming sources found');
        return ok({
          headers: {},
          sources: sources.map((s) => ({
            url: s.url?.startsWith('/') ? `${backendBase}${s.url}` : s.url,
            quality: s.quality || 'auto',
            isM3U8: Boolean(s.isM3U8),
          })),
          tracks: payload.tracks || [],
          subtitles: payload.tracks || [],
        }, 0);
      }

      default:
        return fail(400, `Unknown action: ${action}`);
    }
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : 'Internal error');
  }
};
