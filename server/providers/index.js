/**
 * Unified Stream Provider Orchestrator for NyAnime.
 *
 * Combines verified Tier 1 direct HLS/MP4 providers (from ny-cli & GitHub)
 * with Tier 2 embed fallbacks, concurrently racing providers and mapping
 * streams through `/stream?url=...` with required upstream headers.
 */
import * as hianime from './hianime.js';
import * as zokoanime from './zokoanime.js';
import * as shiro from './shiro.js';
import * as shonen from './shonen.js';
import * as animetvplus from './animetvplus.js';
import * as animeheaven from './animeheaven.js';
import * as vidsrc from './vidsrc.js';
import { providerFetch, DEFAULT_UA } from './http.js';

export const TIER1_PROVIDERS = [zokoanime, shiro, hianime, shonen, animetvplus, animeheaven];
export const TIER2_PROVIDERS = [vidsrc];

const ANILIST_META_CACHE = new Map();
const META_TTL = 60 * 60 * 1000;

/**
 * Resolve canonical AniList + MAL IDs and metadata for a given ID (which may be
 * either a MAL ID or an AniList ID). Cached in-memory for 1 hour.
 */
export async function resolveAnimeMetadata(rawId, fallback = {}) {
  const numId = parseInt(rawId, 10);
  if (!Number.isInteger(numId) || numId <= 0) {
    return {
      anilistId: null,
      malId: parseInt(fallback.malId, 10) || null,
      titles: { english: fallback.titleEn || '', romaji: fallback.titleRo || '', synonyms: [] },
      year: parseInt(fallback.year, 10) || null,
      episodeCount: parseInt(fallback.episodeCount, 10) || null,
      format: fallback.isMovie ? 'MOVIE' : null,
      isMovie: Boolean(fallback.isMovie),
    };
  }

  const cacheKey = `${numId}:${fallback.malId || ''}`;
  const cached = ANILIST_META_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < META_TTL) {
    return {
      ...cached.data,
      titles: {
        english: cached.data.titles.english || fallback.titleEn || '',
        romaji: cached.data.titles.romaji || fallback.titleRo || '',
        native: cached.data.titles.native || '',
        synonyms: cached.data.titles.synonyms || [],
      },
      isMovie: cached.data.format === 'MOVIE' || Boolean(fallback.isMovie),
    };
  }

  const query = `
    query ($id: Int) {
      byAnilist: Page(perPage: 1) {
        media(id: $id, type: ANIME) {
          id idMal format episodes seasonYear
          title { english romaji native }
          synonyms
        }
      }
      byMal: Page(perPage: 1) {
        media(idMal: $id, type: ANIME) {
          id idMal format episodes seasonYear
          title { english romaji native }
          synonyms
        }
      }
    }
  `;

  try {
    const res = await providerFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({ query, variables: { id: numId } }),
      timeoutMs: 4000,
    });
    if (res.ok) {
      const json = await res.json();
      const byMal = json?.data?.byMal?.media?.[0] || null;
      const byAnilist = json?.data?.byAnilist?.media?.[0] || null;
      // Prefer exact match matching incoming malId hint, otherwise byMal (NyAnime uses MAL IDs on /watch/:id)
      const explicitMal = parseInt(fallback.malId, 10);
      let media = null;
      if (explicitMal && byAnilist?.idMal === explicitMal) media = byAnilist;
      else if (explicitMal && byMal?.idMal === explicitMal) media = byMal;
      else media = byMal || byAnilist;

      if (media) {
        const meta = {
          anilistId: media.id || numId,
          malId: media.idMal || explicitMal || numId,
          titles: {
            english: media.title?.english || fallback.titleEn || '',
            romaji: media.title?.romaji || fallback.titleRo || '',
            native: media.title?.native || '',
            synonyms: Array.isArray(media.synonyms) ? media.synonyms.slice(0, 5) : [],
          },
          year: media.seasonYear || parseInt(fallback.year, 10) || null,
          episodeCount: media.episodes || parseInt(fallback.episodeCount, 10) || null,
          format: media.format || (fallback.isMovie ? 'MOVIE' : null),
          isMovie: media.format === 'MOVIE' || Boolean(fallback.isMovie),
        };
        ANILIST_META_CACHE.set(cacheKey, { data: meta, ts: Date.now() });
        return meta;
      }
    }
  } catch (err) {
    console.warn(`[providers] AniList metadata lookup failed for ${numId}:`, err.message);
  }

  return {
    anilistId: numId,
    malId: parseInt(fallback.malId, 10) || numId,
    titles: { english: fallback.titleEn || '', romaji: fallback.titleRo || '', synonyms: [] },
    year: parseInt(fallback.year, 10) || null,
    episodeCount: parseInt(fallback.episodeCount, 10) || null,
    format: fallback.isMovie ? 'MOVIE' : null,
    isMovie: Boolean(fallback.isMovie),
  };
}

function toProxiedSource(candidate, latency) {
  if (candidate.type === 'embed') {
    return {
      url: candidate.embedUrl || candidate.url,
      embedUrl: candidate.embedUrl || candidate.url,
      quality: candidate.provider,
      type: 'embed',
      isM3U8: false,
      score: 40,
      providerName: candidate.provider,
      latency,
      tracks: [],
    };
  }

  const headersObj = candidate.headers && Object.keys(candidate.headers).length > 0 ? candidate.headers : null;
  const hParam = headersObj ? Buffer.from(JSON.stringify(headersObj)).toString('base64') : '';
  const proxyUrl = hParam
    ? `/stream?url=${encodeURIComponent(candidate.url)}&h=${hParam}`
    : `/stream?url=${encodeURIComponent(candidate.url)}`;

  const tracks = Array.isArray(candidate.subtitleTracks)
    ? candidate.subtitleTracks
        .filter((t) => t?.url)
        .map((t) => ({
          lang: t.lang || 'English',
          url: hParam
            ? `/stream?url=${encodeURIComponent(t.url)}&h=${hParam}`
            : `/stream?url=${encodeURIComponent(t.url)}`,
        }))
    : [];

  // Score: HLS > MP4, slightly prefer lower latency
  const baseScore = candidate.type === 'hls' ? 95 : 85;
  return {
    url: proxyUrl,
    rawUrl: candidate.url,
    quality: candidate.provider,
    type: candidate.type || (candidate.isM3U8 ? 'hls' : 'mp4'),
    isM3U8: Boolean(candidate.isM3U8 || candidate.type === 'hls'),
    score: baseScore,
    providerName: candidate.provider,
    latency,
    tracks,
  };
}

async function runProvider(provider, context) {
  const start = Date.now();
  try {
    const candidates = await provider.resolve({
      ...context,
      signal: AbortSignal.timeout(10000),
    });
    const latency = Date.now() - start;
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { provider: provider.name, tier: provider.tier, ok: false, latency, sources: [] };
    }
    return {
      provider: provider.name,
      tier: provider.tier,
      ok: true,
      latency,
      sources: candidates.map((c) => toProxiedSource(c, latency)),
    };
  } catch (err) {
    return {
      provider: provider.name,
      tier: provider.tier,
      ok: false,
      latency: Date.now() - start,
      error: err.message,
      sources: [],
    };
  }
}

/**
 * Resolve playback sources across all verified Tier 1 & Tier 2 providers.
 */
export async function resolveAllProviders(context) {
  const tier1Results = await Promise.all(TIER1_PROVIDERS.map((p) => runProvider(p, context)));

  const sources = [];
  const seenUrls = new Set();

  for (const res of tier1Results) {
    if (res.ok) {
      console.info(`[providers] ✓ ${res.provider} (${res.sources.length} source(s), ${res.latency}ms)`);
      for (const s of res.sources) {
        if (s.rawUrl && seenUrls.has(s.rawUrl)) {
          // Merge extra subtitle tracks into existing entry if helpful
          const existing = sources.find((x) => x.rawUrl === s.rawUrl);
          if (existing && s.tracks?.length && (!existing.tracks || existing.tracks.length === 0)) {
            existing.tracks = s.tracks;
          }
          continue;
        }
        if (s.rawUrl) seenUrls.add(s.rawUrl);
        sources.push(s);
      }
    } else {
      console.info(`[providers] ✗ ${res.provider} (${res.latency}ms): ${res.error}`);
    }
  }

  // Run Tier 2 embed fallback (VidSrc) only when Tier 1 yielded fewer than 2 streams
  if (sources.length < 2) {
    const tier2Results = await Promise.all(TIER2_PROVIDERS.map((p) => runProvider(p, context)));
    for (const res of tier2Results) {
      if (res.ok) {
        console.info(`[providers] ✓ ${res.provider} [tier2] (${res.latency}ms)`);
        sources.push(...res.sources);
      } else {
        console.info(`[providers] ✗ ${res.provider} [tier2] (${res.latency}ms): ${res.error}`);
      }
    }
  }

  // Clean internal rawUrl before sending to client
  return sources.map(({ rawUrl: _rawUrl, ...publicSource }) => publicSource);
}
