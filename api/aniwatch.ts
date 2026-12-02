import type { VercelRequest, VercelResponse } from '@vercel/node';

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

function setCors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
}

async function jikanGet(path: string) {
  const res = await fetch(`https://api.jikan.moe/v4${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'nyanime/vercel-adapter' },
  });
  if (!res.ok) throw new Error(`Jikan HTTP ${res.status}`);
  return res.json() as Promise<{ data?: JikanItem | JikanItem[] }>;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const action = String(req.query.action || '');
  if (!action) return res.status(400).json({ success: false, error: 'Missing action param' });

  try {
    switch (action) {
      case 'home':
        return res.status(200).json({
          success: true,
          data: {
            spotlightAnimes: [],
            trendingAnimes: [],
            latestEpisodeAnimes: [],
            top10Animes: { today: [], week: [], month: [] },
            provider: 'nyanime-orchestrator',
            providers: ['zokoanime', 'shiro', 'hianime', 'shonen', 'animeheaven', 'vidsrc'],
          },
        });

      case 'search':
      case 'suggestions': {
        const q = String(req.query.q || '').trim();
        if (!q) return res.status(400).json({ success: false, error: 'Missing q' });
        const page = Number(req.query.page || '1') || 1;
        const limit = action === 'suggestions' ? 10 : 25;
        const jikan = await jikanGet(`/anime?q=${encodeURIComponent(q)}&page=${page}&limit=${limit}`);
        const animes = (Array.isArray(jikan.data) ? jikan.data : []).map((item) => ({
          id: `jikan::${item.mal_id}`,
          name: item.title_english || item.title || '',
          poster: item.images?.jpg?.image_url || '',
          type: item.type || 'TV',
          episodes: { sub: Number(item.episodes || 0), dub: 0 },
        }));
        if (!animes.length) return res.status(404).json({ success: false, error: 'No results found' });
        if (action === 'suggestions') {
          return res.status(200).json({ success: true, data: animes.map(({ id, name, poster }) => ({ id, name, poster })) });
        }
        return res.status(200).json({ success: true, data: { currentPage: page, totalPages: 1, hasNextPage: false, provider: 'jikan', animes } });
      }

      case 'info':
      case 'episodes': {
        const idParam = String(req.query.id || '');
        if (!idParam) return res.status(400).json({ success: false, error: 'Missing id' });
        const rawId = idParam.replace(/^jikan::/, '');
        if (!/^\d+$/.test(rawId)) return res.status(400).json({ success: false, error: 'Invalid anime ID' });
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
          return res.status(200).json({ success: true, data: { totalEpisodes: episodes.length, episodes } });
        }
        return res.status(200).json({
          success: true,
          data: {
            id: idParam,
            name: item.title_english || item.title || '',
            poster: item.images?.jpg?.image_url || '',
            description: item.synopsis || '',
            stats: { type: item.type || 'TV', status: item.status || 'Unknown', episodes: { sub: episodes.length, dub: 0 } },
            genres: Array.isArray(item.genres) ? item.genres.map((g) => g.name) : [],
            episodes: { sub: episodes, dub: [] },
          },
        });
      }

      case 'servers': {
        const episodeId = String(req.query.episodeId || '');
        if (!episodeId) return res.status(400).json({ success: false, error: 'Missing episodeId' });
        return res.status(200).json({
          success: true,
          data: { episodeId, episodeNo: 0, sub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }], dub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }], raw: [] },
        });
      }

      case 'sources': {
        const episodeId = String(req.query.episodeId || '');
        if (!episodeId) return res.status(400).json({ success: false, error: 'Missing episodeId' });
        const [rawId, epPart] = episodeId.split('::');
        const epNum = parseInt(String(epPart || '1').replace(/^ep-/, ''), 10) || 1;
        const category = req.query.category === 'dub' ? 'dub' : 'sub';
        const backendBase = (process.env.RENDER_STREAM_PROXY || process.env.BACKEND_API_URL || 'https://nyanime-5nwv.onrender.com').replace(/\/+$/, '');
        const playbackRes = await fetch(`${backendBase}/api/anime/${encodeURIComponent(rawId)}/playback?episode=${epNum}&audio=${category}`);
        if (!playbackRes.ok) return res.status(502).json({ success: false, error: 'Backend playback orchestrator unavailable' });
        const payload = await playbackRes.json() as PlaybackPayload;
        const sources = (payload.sources || []).filter((s) => s.type !== 'torrent');
        if (!sources.length) return res.status(404).json({ success: false, error: 'No streaming sources found' });
        return res.status(200).json({
          success: true,
          data: {
            headers: {},
            sources: sources.map((s) => ({
              url: s.url?.startsWith('/') ? `${backendBase}${s.url}` : s.url,
              quality: s.quality || 'auto',
              isM3U8: Boolean(s.isM3U8),
            })),
            tracks: payload.tracks || [],
            subtitles: payload.tracks || [],
          },
        });
      }

      default:
        return res.status(400).json({ success: false, error: `Unknown action: ${action}` });
    }
  } catch (error) {
    return res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Internal error' });
  }
}
