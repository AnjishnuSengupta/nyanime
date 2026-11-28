/**
 * HiAnime.at stream provider — ported from ny-cli/providers/hianime.mjs.
 * Tier 1: Direct HLS (.m3u8) + embedded VTT subtitles (sub & dub).
 */
import { providerFetch, decodeOtakuEmbedPayload, DEFAULT_UA } from './http.js';
import { findBestMatch } from './match.js';

export const name = 'hianime';
export const tier = 1;

const BASE_URL = 'https://hianime.at';

async function fetchPage(url, referer, signal, isJson = false) {
  const res = await providerFetch(url, {
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': referer || BASE_URL,
      'X-Requested-With': 'XMLHttpRequest',
    },
    timeoutMs: 7000,
    signal,
  });
  if (!res.ok) throw new Error(`HiAnime HTTP ${res.status}`);
  return isJson ? res.json() : res.text();
}

function parseEpisodeEntries(html) {
  const episodes = [];
  const epItemRegex = /<a\s+[^>]*class="[^"]*ep-item[^"]*"([^>]*)>/gi;
  let match;
  while ((match = epItemRegex.exec(html)) !== null) {
    const attrStr = match[1];
    const numMatch = attrStr.match(/data-number=["']([^"']*)["']/i);
    const idMatch = attrStr.match(/data-id=["']([^"']*)["']/i);
    if (numMatch && idMatch) {
      episodes.push({
        number: parseInt(numMatch[1], 10),
        id: idMatch[1],
      });
    }
  }
  return episodes;
}

function parseServerEntries(html) {
  const entries = [];
  const itemRegex = /<div\s+class="[^"]*server-item[^"]*"([^>]*)>/gi;
  let match;
  while ((match = itemRegex.exec(html)) !== null) {
    const attrStr = match[1];
    const typeMatch = attrStr.match(/data-type=["']([^"']*)["']/i);
    const serverNameMatch = attrStr.match(/data-server-name=["']([^"']*)["']/i);
    const hashMatch = attrStr.match(/data-hash=["']([^"']*)["']/i);
    if (hashMatch) {
      entries.push({
        type: typeMatch ? typeMatch[1].toLowerCase() : '',
        serverName: serverNameMatch ? serverNameMatch[1] : '',
        hash: hashMatch[1],
      });
    }
  }
  return entries;
}

export async function resolve(context) {
  const { titles = {}, episodeNumber = 1, audioKind = 'sub', signal } = context;
  const englishTitle = titles.english || context.titleEn || '';
  const romajiTitle = titles.romaji || context.titleRo || '';
  const nativeTitle = titles.native || '';
  const synonyms = Array.isArray(titles.synonyms) ? titles.synonyms : [];

  const titlesToTry = [...new Set([englishTitle, romajiTitle, nativeTitle, ...synonyms].filter(Boolean))];
  if (!titlesToTry.length) throw new Error('Title required for HiAnime');

  let match = null;
  for (const q of titlesToTry) {
    try {
      const html = await fetchPage(`${BASE_URL}/search?keyword=${encodeURIComponent(q)}`, BASE_URL, signal);
      const mainContent = html.split('id="main-sidebar"')[0];
      const results = [];
      const regex = /<h3 class="film-name">\s*<a href="[^"]*\/([^"/]*)"[^>]*title="([^"]*)"/gi;
      let m;
      while ((m = regex.exec(mainContent)) !== null) {
        const slug = m[1];
        const id = slug.split('-').pop();
        if (id) results.push({ id, title: m[2], slug });
      }
      if (!results.length) continue;

      const best = findBestMatch(results, context, {
        extractors: { getTitle: (r) => r.title || r.slug },
      });
      if (best.match) {
        match = best.match;
        break;
      }
    } catch (err) {
      if (err.name === 'AbortError') throw err;
    }
  }

  if (!match) throw new Error('No confident match on HiAnime');

  const epApi = `${BASE_URL}/api/theme/episode/list/${match.id}`;
  let epListHtml;
  try {
    const epJson = await fetchPage(epApi, `${BASE_URL}/watch/${match.slug}`, signal, true);
    epListHtml = epJson.html || '';
  } catch {
    epListHtml = await fetchPage(epApi, `${BASE_URL}/watch/${match.slug}`, signal, false);
  }

  const episodeEntries = parseEpisodeEntries(epListHtml);
  let epEntry = episodeEntries.find((e) => e.number === Number(episodeNumber));
  if (!epEntry) {
    const safeEp = parseInt(episodeNumber, 10);
    if (!Number.isInteger(safeEp) || safeEp <= 0) throw new Error('Invalid episode number');
    const epMatch = epListHtml.match(new RegExp(`data-number="${safeEp}"\\s+data-id="(\\d+)"`, 'i'));
    if (epMatch) epEntry = { id: epMatch[1], number: safeEp };
  }
  if (!epEntry?.id) throw new Error(`HiAnime episode ${episodeNumber} not found`);

  const serversJson = await fetchPage(
    `${BASE_URL}/api/theme/episode/servers?episodeId=${encodeURIComponent(epEntry.id)}`,
    `${BASE_URL}/watch/${match.slug}?ep=${epEntry.id}`,
    signal,
    true
  );
  const serverEntries = parseServerEntries(serversJson.html || '');
  const targetType = audioKind.toLowerCase();

  const matchingServers = serverEntries.filter((e) => e.type === targetType);
  if (!matchingServers.length) throw new Error(`HiAnime ${audioKind} server not found`);

  // Prioritize zokoanime first, then others
  matchingServers.sort((a, b) => {
    const aPref = a.serverName.toLowerCase() === 'zokoanime' ? 0 : 1;
    const bPref = b.serverName.toLowerCase() === 'zokoanime' ? 0 : 1;
    return aPref - bPref;
  });

  const candidates = [];
  for (const srv of matchingServers.slice(0, 2)) {
    try {
      const embedUrl = Buffer.from(srv.hash, 'base64').toString('ascii');
      if (!/^https?:\/\//i.test(embedUrl)) continue;
      const embedHtml = await fetchPage(embedUrl, `${BASE_URL}/`, signal);
      const pMatch = embedHtml.match(/window\.__P\s*=\s*["']([^"']*)["']/);
      if (!pMatch) continue;

      const payload = decodeOtakuEmbedPayload(pMatch[1]);
      if (!payload?.src) continue;

      const subtitleTracks = Array.isArray(payload.subtitles)
        ? payload.subtitles
            .filter((t) => t?.src)
            .map((t) => ({
              lang: t.label || t.lang || 'Subtitle',
              url: t.src,
            }))
        : [];

      candidates.push({
        url: payload.src,
        type: 'hls',
        isM3U8: true,
        headers: {
          'User-Agent': DEFAULT_UA,
          'Referer': embedUrl,
        },
        subtitleTracks,
        audioKind,
        provider: name,
        tier,
      });
    } catch {
      // Continue to next server
    }
  }

  if (!candidates.length) throw new Error('HiAnime failed to extract playable stream');
  return candidates;
}
