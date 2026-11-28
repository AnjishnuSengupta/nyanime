/**
 * Scoring and matching engine for search results across anime providers.
 * Ported from ny-cli/providers/match.mjs.
 */

const ROMAN_NUMERALS = [
  [/\b(vii|7th)\b/gi, '7'],
  [/\b(vi|6th)\b/gi, '6'],
  [/\b(v|5th)\b/gi, '5'],
  [/\b(iv|4th)\b/gi, '4'],
  [/\b(iii|3rd)\b/gi, '3'],
  [/\b(ii|2nd)\b/gi, '2'],
  [/\b(i|1st)\b/gi, '1'],
];

export function normalizeTitle(str) {
  if (!str || typeof str !== 'string') return '';
  let s = str.toLowerCase();
  for (const [regex, num] of ROMAN_NUMERALS) {
    s = s.replace(regex, num);
  }
  return s.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractSeason(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.toLowerCase();

  const seasonMatch =
    s.match(/\b(?:season|s)\s*(\d+)\b/i) ||
    s.match(/\b(\d+)(?:nd|rd|th|st)\s*season\b/i);
  if (seasonMatch) return parseInt(seasonMatch[1], 10);

  if (/\b(?:vii)\b/i.test(s)) return 7;
  if (/\b(?:vi)\b/i.test(s)) return 6;
  if (/\b(?:v)\b/i.test(s)) return 5;
  if (/\b(?:iv)\b/i.test(s)) return 4;
  if (/\b(?:iii)\b/i.test(s)) return 3;
  if (/\b(?:ii)\b/i.test(s)) return 2;

  if (/\bfinal\s*season\b/i.test(s) || /\bthe\s*final\b/i.test(s)) {
    return 'final';
  }
  return null;
}

function getBigrams(str) {
  const bigrams = new Set();
  for (let i = 0; i < str.length - 1; i++) {
    bigrams.add(str.slice(i, i + 2));
  }
  return bigrams;
}

export function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bgA = getBigrams(a);
  const bgB = getBigrams(b);
  if (bgA.size === 0 || bgB.size === 0) return 0;
  let intersection = 0;
  for (const bg of bgA) {
    if (bgB.has(bg)) intersection++;
  }
  return (2 * intersection) / (bgA.size + bgB.size);
}

export function tokenSimilarity(a, b) {
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function computeTitleSimilarity(candTitle, contextTitles) {
  const normCand = normalizeTitle(candTitle);
  if (!normCand) return 0;

  const targetList = [
    contextTitles.english,
    contextTitles.romaji,
    contextTitles.native,
    ...(Array.isArray(contextTitles.synonyms) ? contextTitles.synonyms : []),
  ].filter(Boolean);

  if (targetList.length === 0) return 0;

  let maxSim = 0;
  for (const t of targetList) {
    const normTarget = normalizeTitle(t);
    if (!normTarget) continue;
    if (normCand === normTarget) return 100;

    const [shorter, longer] =
      normCand.length <= normTarget.length ? [normCand, normTarget] : [normTarget, normCand];
    if (shorter.length >= 5 && longer.startsWith(shorter + ' ')) {
      const ratio = shorter.length / longer.length;
      const prefixSim = Math.round(65 + 20 * Math.min(1, ratio / 0.6));
      if (prefixSim > maxSim) maxSim = prefixSim;
    }

    const tokensCand = normCand.split(' ').filter(Boolean);
    const tokensTarget = normTarget.split(' ').filter(Boolean);
    const minTokens = Math.min(tokensCand.length, tokensTarget.length);
    if (minTokens >= 2) {
      const setCand = new Set(tokensCand);
      const setTarget = new Set(tokensTarget);
      if (tokensTarget.every((tok) => setCand.has(tok)) || tokensCand.every((tok) => setTarget.has(tok))) {
        const ratio = minTokens / Math.max(tokensCand.length, tokensTarget.length);
        const subsetSim = Math.round(60 + 25 * ratio);
        if (subsetSim > maxSim) maxSim = subsetSim;
      }
    }

    const dice = diceSimilarity(normCand, normTarget);
    const token = tokenSimilarity(normCand, normTarget);
    const combined = (token * 0.6 + dice * 0.4) * 100;
    if (combined > maxSim) maxSim = combined;
  }

  return Math.round(maxSim);
}

export function scoreMatch(candidate, context, extractors = {}) {
  const getTitle = extractors.getTitle || ((c) => c.title || c.name || c.slug || '');
  const getYear = extractors.getYear || ((c) => c.year || c.releaseYear || null);
  const getEpCount =
    extractors.getEpCount || ((c) => c.episodeCount || c.episodes || c.availableEpisodes || null);
  const getMalId = extractors.getMalId || ((c) => c.malId || null);
  const getAniListId = extractors.getAniListId || ((c) => c.anilistId || null);
  const getFormat = extractors.getFormat || ((c) => c.format || c.type || c.subType || null);

  const candTitle = getTitle(candidate);
  const candYear = parseInt(getYear(candidate), 10) || null;
  const candEps = parseInt(getEpCount(candidate), 10) || null;
  const candMalId = parseInt(getMalId(candidate), 10) || null;
  const candAniListId = parseInt(getAniListId(candidate), 10) || null;
  const candFormat = (getFormat(candidate) || '').toUpperCase();

  const contextTitles = {
    english: context.titles?.english || context.englishTitle || context.title || '',
    romaji: context.titles?.romaji || context.romajiTitle || context.title || '',
    native: context.titles?.native || context.nativeTitle || '',
    synonyms: Array.isArray(context.titles?.synonyms)
      ? context.titles.synonyms
      : Array.isArray(context.synonyms)
        ? context.synonyms
        : [],
  };
  const contextYear = parseInt(context.year, 10) || null;
  const contextEps = parseInt(context.episodeCount, 10) || null;
  const contextMalId = parseInt(context.malId, 10) || null;
  const contextAniListId = parseInt(context.anilistId, 10) || null;
  const contextFormat = (context.format || context.type || '').toUpperCase();

  if (
    (contextMalId && candMalId && contextMalId === candMalId) ||
    (contextAniListId && candAniListId && contextAniListId === candAniListId)
  ) {
    return {
      score: 100,
      details: { idMatch: true, titleScore: 100, reason: 'exact ID match' },
    };
  }

  const titleScore = computeTitleSimilarity(candTitle, contextTitles);
  let totalScore = titleScore;

  let targetSeason = context.season != null ? context.season : null;
  if (targetSeason == null) {
    for (const t of [contextTitles.english, contextTitles.romaji].filter(Boolean)) {
      const s = extractSeason(t);
      if (s != null) {
        targetSeason = s;
        break;
      }
    }
  }
  const candSeason = extractSeason(candTitle) || (candidate.slug ? extractSeason(candidate.slug) : null);

  let seasonBonus = 0;
  if (targetSeason != null && candSeason != null) {
    seasonBonus = String(targetSeason) === String(candSeason) ? 15 : -40;
  } else if (targetSeason != null && targetSeason !== 1 && candSeason == null) {
    seasonBonus = -30;
  } else if (targetSeason == null && candSeason != null && candSeason !== 1) {
    seasonBonus = -30;
  }
  totalScore += seasonBonus;

  let yearBonus = 0;
  if (contextYear && candYear) {
    const diff = Math.abs(contextYear - candYear);
    if (diff === 0) yearBonus = 15;
    else if (diff === 1) yearBonus = 5;
    else yearBonus = -Math.min(25, diff * 5);
  }
  totalScore += yearBonus;

  let epBonus = 0;
  if (contextEps && candEps) {
    const diff = Math.abs(contextEps - candEps);
    if (diff === 0) epBonus = 10;
    else if (diff <= 2) epBonus = 5;
    else if (diff > Math.max(contextEps, candEps) * 0.4) epBonus = -15;
  }
  totalScore += epBonus;

  let formatPenalty = 0;
  if (contextFormat === 'MOVIE' && (candFormat === 'TV' || (candEps && candEps > 1))) {
    formatPenalty = -25;
  } else if (
    (contextFormat === 'TV' || (contextEps && contextEps > 3)) &&
    (candFormat === 'MOVIE' || (candEps === 1 && /\bmovie\b/i.test(candTitle)))
  ) {
    formatPenalty = -25;
  }
  totalScore += formatPenalty;

  const finalScore = Math.max(0, Math.min(100, Math.round(totalScore)));
  return {
    score: finalScore,
    details: { titleScore, seasonBonus, yearBonus, epBonus, formatPenalty, candTitle },
  };
}

export function findBestMatch(candidates, context, options = {}) {
  const minScore = options.minScore ?? 50;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { match: null, score: 0, reason: 'no search results to match', ranked: [] };
  }

  const ranked = candidates
    .map((c) => {
      const res = scoreMatch(c, context, options.extractors);
      return { candidate: c, score: res.score, details: res.details };
    })
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best || best.score < minScore) {
    const bestScore = best ? best.score : 0;
    return {
      match: null,
      score: bestScore,
      reason: `no confident match (best score ${bestScore} < ${minScore})`,
      ranked,
    };
  }

  return { match: best.candidate, score: best.score, details: best.details, ranked };
}
