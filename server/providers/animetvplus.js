/**
 * AniTVPlus / UQLoad stream provider — ported from Seanime-Providers/animetvplus.
 * Tier 1: Direct HLS (.m3u8) + VTT subtitles resolved via MAL ID (sub).
 */
import { providerFetch, unpackDeanEdwards, DEFAULT_UA } from './http.js';
import { findBestMatch } from './match.js';

export const name = 'animetvplus';
export const tier = 1;

const SEARCH_BASE = 'https://search.animetvplus.site';
const EMBED_BASE = 'https://embed.animetvplus.site';

function extractUqloadSubtitles(playerConfig, embedUrl) {
  const tracksMatch = String(playerConfig).match(/\btracks\s*:\s*\[([\s\S]*?)\]/);
  if (!tracksMatch) return [];
  const trackObjects = tracksMatch[1].match(/\{[^{}]*\}/g) || [];
  const subs = [];
  for (let i = 0; i < trackObjects.length; i++) {
    const track = trackObjects[i];
    const readStr = (key) => {
      const m = new RegExp(`(?:["']?${key}["']?)\\s*:\\s*(["'])(.*?)\\1`, 's').exec(track);
      return m?.[2]?.replace(/\\([\\"'])/g, '$1');
    };
    const file = readStr('file');
    const kind = readStr('kind');
    const label = readStr('label');
    if (!file || !/^(?:captions|subtitles)$/i.test(kind || '')) continue;
    if (/upload captions/i.test(label || '') || /\/empty\.srt(?:$|[?#])/i.test(file)) continue;
    try {
      const url = new URL(file, embedUrl).toString();
      if (/^https?:/i.test(url)) {
        subs.push({ lang: label || `Subtitle ${i + 1}`, url });
      }
    } catch {
      // ignore invalid URL
    }
  }
  return subs;
}

async function resolveMalIdFromSearch(context, signal) {
  const query = context.titles?.english || context.titles?.romaji;
  if (!query) return null;
  const res = await providerFetch(`${SEARCH_BASE}/v1/search?q=${encodeURIComponent(query)}&offset=0&limit=15`, {
    headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' },
    timeoutMs: 6000,
    signal,
  });
  if (!res.ok) return null;
  const payload = await res.json();
  const items = (Array.isArray(payload?.data) ? payload.data : [])
    .filter((i) => i?.mal_id && i?.title)
    .map((i) => ({ id: String(i.mal_id), title: String(i.title), malId: i.mal_id }));
  const best = findBestMatch(items, context);
  return best.match?.malId || null;
}

export async function resolve(context) {
  const { malId, episodeNumber = 1, audioKind = 'sub', signal } = context;
  if (audioKind === 'dub') throw new Error('AniTVPlus only supports sub');

  const epNum = parseInt(episodeNumber, 10);
  if (!Number.isInteger(epNum) || epNum <= 0) throw new Error('Valid episode number required');

  let targetMalId = parseInt(malId, 10);
  if (!Number.isInteger(targetMalId) || targetMalId <= 0) {
    targetMalId = await resolveMalIdFromSearch(context, signal);
  }
  if (!targetMalId) throw new Error('MAL ID not found for AniTVPlus');

  const resolverUrl = `${EMBED_BASE}/home/api/v1/resolve?mal=${targetMalId}&ep=${epNum}`;
  const resolverRes = await providerFetch(resolverUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' },
    timeoutMs: 7000,
    signal,
  });
  if (!resolverRes.ok) throw new Error(`AniTVPlus HTTP ${resolverRes.status}`);

  const resolved = await resolverRes.json();
  const embedUrl = resolved?.uqload?.embed_url;
  if (!resolved?.ok || !embedUrl) throw new Error('AniTVPlus UQLoad embed missing');

  const embedRes = await providerFetch(embedUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Referer': `${EMBED_BASE}/`,
    },
    timeoutMs: 7000,
    signal,
  });
  if (!embedRes.ok) throw new Error(`UQLoad embed HTTP ${embedRes.status}`);

  const html = await embedRes.text();
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
  let playlistUrl = null;
  let subtitleTracks = [];

  for (const script of scripts) {
    const unpacked = unpackDeanEdwards(script);
    if (!unpacked) continue;
    const found = unpacked.match(/https?:\/\/[^"'\s<>]+?\.m3u8(?:\?[^"'\s<>]*)?/i)?.[0];
    if (found) {
      playlistUrl = found.replace(/&amp;/gi, '&');
      subtitleTracks = extractUqloadSubtitles(unpacked, embedUrl);
      break;
    }
  }

  if (!playlistUrl) throw new Error('AniTVPlus UQLoad playlist not extracted');

  const embedOrigin = new URL(embedUrl).origin;
  return [
    {
      url: playlistUrl,
      type: 'hls',
      isM3U8: true,
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': embedUrl,
        'Origin': embedOrigin,
      },
      subtitleTracks,
      audioKind: 'sub',
      provider: name,
      tier,
    },
  ];
}
