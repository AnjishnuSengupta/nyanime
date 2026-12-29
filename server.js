/**
 * Express server for Render deployment
 * Uses tiered direct HLS/MP4, WebTorrent, and embed stream providers
 * Serves static files and proxies stream requests to bypass CORS
 */
import 'dotenv/config';
import express from 'express';
import { Readable } from 'stream';
import fs from 'fs';
import { spawn, execFile } from 'child_process';
import util from 'util';

const execFileAsync = util.promisify(execFile);

import admin from 'firebase-admin';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'node:dns';
import https from 'https';
import http from 'http';
import os from 'os';
import compression from 'compression';
import helmet from 'helmet';
import WebTorrent from 'webtorrent';
// Compatibility check for different WebTorrent versions/exports
const WebTorrentClass = WebTorrent.WebTorrent || WebTorrent;
import crypto from 'crypto';
import ffmpegPath from '@ffmpeg-installer/ffmpeg';
import {
  assertSafeExternalUrl,
  createSafeLookup,
  sanitizeProxyHeaders,
  isPositiveIntString,
  isSafeSlug,
  parseByteRange,
} from './server/utils/ssrfGuard.js';
import {
  resolveAllProviders,
  resolveAnimeMetadata,
} from './server/providers/index.js';



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* DNS & IPv4/IPv6 (Cloudflare + Google public DNS, Happy Eyeballs) */

const DNS_V4 = ['1.1.1.1', '8.8.8.8', '1.0.0.1', '8.8.4.4'];
const DNS_V6 = ['2606:4700:4700::1111', '2001:4860:4860::8888', '2606:4700:4700::1001', '2001:4860:4860::8844'];

// Detect system IPv6 connectivity — check for routable (non-link-local) IPv6 address
function systemHasIPv6() {
  try {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const addr of interfaces[name]) {
        if (
          addr.family === 'IPv6' &&
          !addr.internal &&
          !addr.address.startsWith('fe80') &&
          !addr.address.startsWith('::1')
        ) {
          return true;
        }
      }
    }
  } catch {}
  return false;
}


const HAS_IPV6 = systemHasIPv6();
console.log(`[dns] System IPv6: ${HAS_IPV6 ? 'available' : 'not available'}`);

// Configure DNS servers based on system network capabilities
try {
  const servers = HAS_IPV6
    ? [...DNS_V6, ...DNS_V4]
    : [...DNS_V4, ...DNS_V6];
  dns.setServers(servers);
  console.log(`[dns] Using DNS servers: ${servers.slice(0, 3).join(', ')}...`);
} catch {
  console.warn('[dns] Failed to set custom DNS servers, using OS defaults');
}

// DNS resolution with timeout — prevents hanging on unresponsive DNS
function resolveWithTimeout(resolver, hostname, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), timeoutMs);
    resolver(hostname, (err, addrs) => {
      clearTimeout(timer);
      resolve(err || !addrs ? [] : addrs);
    });
  });
}

// Custom DNS lookup (Happy Eyeballs compatible)
// Returns addresses from BOTH families so Node can race connections
function customLookup(hostname, options, callback) {
  try {
    if (typeof options === 'function') { callback = options; options = {}; }


  const wantAll = !!options.all;

  if (wantAll) {
    // Happy Eyeballs path: resolve both families in parallel
    Promise.all([
      HAS_IPV6 ? resolveWithTimeout(dns.resolve6.bind(dns), hostname) : Promise.resolve([]),
      resolveWithTimeout(dns.resolve4.bind(dns), hostname),
    ]).then(([v6, v4]) => {
      const results = [];
      for (const a of v6) results.push({ address: a, family: 6 });
      for (const a of v4) results.push({ address: a, family: 4 });

      if (results.length > 0) {
        return callback(null, results);
      }
      // All custom DNS failed — fall back to OS resolver
      dns.lookup(hostname, { all: true }, callback);
    }).catch(() => {
      dns.lookup(hostname, { all: true }, callback);
    });
  } else {
    // Single-address path — prefer IPv4 (more reliable for CDN domains)
    const tryIPv4 = () => {
      resolveWithTimeout(dns.resolve4.bind(dns), hostname).then((v4) => {
        if (v4.length > 0) return callback(null, v4[0], 4);
        dns.lookup(hostname, options, callback);
      }).catch(() => dns.lookup(hostname, options, callback));
    };

    if (HAS_IPV6) {
      resolveWithTimeout(dns.resolve6.bind(dns), hostname).then((v6) => {
        if (v6.length > 0) return callback(null, v6[0], 6);
        tryIPv4();
      }).catch(() => tryIPv4());
    } else {
      tryIPv4();
    }
  }
} catch (err) {
  dns.lookup(hostname, options, callback);
}
}


// Agent options: custom DNS lookup + Happy Eyeballs (autoSelectFamily)
const agentOptions = {
  lookup: customLookup,
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 20,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 2500,
};

http.globalAgent = new http.Agent(agentOptions);
https.globalAgent = new https.Agent(agentOptions);

function formatBytes(bytes, decimals = 2) {
  if (!+bytes) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';


// Transient network error codes that should trigger retries
const TRANSIENT_CODES = new Set([
  'ENETUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
  'EHOSTUNREACH', 'EAI_AGAIN', 'EPIPE', 'ERR_SOCKET_CONNECTION_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'ENOTFOUND',
]);

// Retry helper: retries an async fn on transient network errors (from ny-cli)
async function withRetry(fn, { retries = 2, delay = 800, label = '' } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const isTransient = TRANSIENT_CODES.has(err.code) ||
        (err.cause && TRANSIENT_CODES.has(err.cause.code)) ||
        /timeout|ENETUNREACH|ECONNR|socket/i.test(err.message);
      if (i < retries) {
        const backoff = isTransient ? delay * (i + 1) : delay;
        if (label) console.log(`[retry] ${label} attempt ${i+1} failed (${err.code || err.message?.substring(0,40)}), retrying in ${backoff}ms...`);
        await new Promise(r => setTimeout(r, backoff));
      }
    }
  }
  throw lastErr;
}

// Trust proxy headers (required for Render/Heroku/etc where SSL terminates at load balancer)
app.set('trust proxy', 1);


// MegaCloud embed/CDN domains (used for MegaPlay referer fallback)
const MEGACLOUD_DOMAINS = [
  'megacloud', 'haildrop', 'rapid-cloud', 'megaup',
  'lightningspark', 'sunshinerays', 'surfparadise',
  'moonjump', 'skydrop', 'wetransfer', 'bicdn',
  'bcdn', 'b-cdn', 'bunny', 'mcloud', 'fogtwist',
  'statics', 'mgstatics', 'lasercloud', 'cloudrax',
  'stormshade', 'thunderwave', 'raincloud', 'snowfall',
  'rainveil', 'thunderstrike', 'sunburst', 'clearskyline',
  'crimsonstorm', 'netmagcdn',
];

function getRefererForHost(hostname, customReferer) {
  if (customReferer) return customReferer;
  
  const host = hostname.toLowerCase();
  
  if (MEGACLOUD_DOMAINS.some(domain => host.includes(domain))) {
    return 'https://megacloud.blog/';
  }
  
  if (host.includes('hianime') || host.includes('aniwatch')) {
    return 'https://hianime.to/';
  }

  if (host.includes('zokoanime')) return 'https://zokoanime.video/';
  if (host.includes('anv.to')) return 'https://anv.to/';
  if (host.includes('shonen.to')) return 'https://shonen.to/';
  if (host.includes('animeheaven')) return 'https://animeheaven.me/';

  return 'https://megacloud.blog/';
}

/**
 * HTTP(S) request helper — does NOT auto-add Sec-Fetch-* headers (unlike Node's fetch/undici).
 * Returns { ok, status, statusText, contentType, getHeader(name), stream }.
 * Follows redirects up to maxRedirects times.
 */
function proxyRequest(urlStr, headers, maxRedirects = 10) {
  return assertSafeExternalUrl(urlStr).then((url) => new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const baseAgent = url.protocol === 'https:' ? https.globalAgent : http.globalAgent;
    const safeLookup = createSafeLookup(baseAgent.options?.lookup || dns.lookup);

    const opts = {
      hostname: url.hostname,
      port: url.port || undefined,
      path: url.pathname + url.search,
      method: 'GET',
      headers: headers,
      agent: baseAgent,
      lookup: safeLookup,
    };

    const req = mod.request(opts, (incomingRes) => {
      if (incomingRes.statusCode >= 300 && incomingRes.statusCode < 400 && incomingRes.headers.location && maxRedirects > 0) {
        incomingRes.resume(); // drain redirect body
        let redirectUrl;
        try {
          redirectUrl = new URL(incomingRes.headers.location, urlStr).toString();
        } catch (err) {
          return reject(err);
        }
        return proxyRequest(redirectUrl, headers, maxRedirects - 1).then(resolve, reject);
      }

      resolve({
        ok: incomingRes.statusCode >= 200 && incomingRes.statusCode < 300,
        status: incomingRes.statusCode,
        statusText: incomingRes.statusMessage || '',
        contentType: (incomingRes.headers['content-type'] || ''),
        getHeader: (name) => incomingRes.headers[name.toLowerCase()] || null,
        stream: incomingRes, // Node.js Readable
      });
    });

    req.on('error', reject);
    req.setTimeout(45000, () => { req.destroy(new Error('Request timeout')); });
    req.end();
  }));
}

/** Read Node.js Readable stream to UTF-8 string */
async function readStream(stream) {
  const chunks = [];
  try {
    // Handle both async iterable streams and event-based streams
    if (stream[Symbol.asyncIterator]) {
      // Modern Node.js with async iterable streams
      for await (const chunk of stream) { chunks.push(chunk); }
    } else {
      // Older Node.js - use event-based approach
      await new Promise((resolve, reject) => {
        stream.on('data', (chunk) => {
          chunks.push(chunk);
        });
        stream.on('end', () => {
          resolve();
        });
        stream.on('error', (err) => {
          reject(err);
        });
      });
    }
  } catch (err) {
    console.warn('[readStream] Stream read error:', err.message);
    // Return what we have so far (partial data is better than crash)
  }
  return Buffer.concat(chunks).toString('utf-8');
}

/** Buffer Node.js Readable stream with size limit */
async function bufferStream(stream, limit = 25 * 1024 * 1024) { // 25MB default limit
  const chunks = [];
  let totalSize = 0;

  try {
    // Handle both async iterable streams and event-based streams
    if (stream[Symbol.asyncIterator]) {
      // Modern Node.js with async iterable streams
      for await (const chunk of stream) {
        chunks.push(chunk);
        totalSize += chunk.length;
        if (totalSize >= limit) {
          console.warn(`[bufferStream] Stream exceeded buffer limit of ${limit} bytes`);
          break;
        }
      }
    } else {
      // Older Node.js - use event-based approach
      await new Promise((resolve, reject) => {
        stream.on("data", (chunk) => {
          chunks.push(chunk);
          totalSize += chunk.length;
          if (totalSize >= limit) {
            console.warn(`[bufferStream] Stream exceeded buffer limit of ${limit} bytes`);
            stream.destroy(new Error(`Buffer limit exceeded`));
            reject(new Error(`Buffer limit exceeded`));
          }
        });
        stream.on("end", () => {
          resolve();
        });
        stream.on("error", (err) => {
          reject(err);
        });
      });
    }
  } catch (err) {
    console.warn(`[bufferStream] Stream read error:`, err.message);
    // Return what we have so far (partial data is better than crash)
  }
  return Buffer.concat(chunks);
}


// CORS headers for all responses
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Security transport policy for production deployments behind a proxy/CDN.
app.use((req, res, next) => {
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) return next();

  const forwardedProto = req.get('x-forwarded-proto');
  if (forwardedProto && forwardedProto.toLowerCase() === 'http') {
    const rawHost = process.env.RENDER_EXTERNAL_URL
      ? new URL(process.env.RENDER_EXTERNAL_URL).host
      : (req.get('host') || '');
    const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : '';
    if (!safeHost) {
      return res.status(400).json({ error: 'Invalid Host header' });
    }
    const safePath = '/' + String(req.originalUrl || '/').replace(/^\/+/, '');
    return res.redirect(301, `https://${safeHost}${safePath}`);
  }

  res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  next();
});

// Parse JSON bodies
app.use(express.json());
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        "'unsafe-eval'",
        "https://www.googletagmanager.com",
        "https://apis.google.com",
        "https://accounts.google.com",
        "https://www.gstatic.com",
      ],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:", "blob:"],
      connectSrc: ["'self'", "https:", "http://localhost:4000", "http://127.0.0.1:4000", "http://localhost:8080", "http://127.0.0.1:8080", "wss:", "blob:"],
      frameSrc: ["'self'", "https://www.youtube.com", "https:"],
      mediaSrc: ["'self'", "https:", "blob:"],
      workerSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'", "https://accounts.google.com"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null,
    },
  },
}));
app.use(compression());

// Health check endpoint for Render
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

/* Browse API: Jikan proxy with SWR caching and AniList fallback */

/**
 * Stale-While-Revalidate (SWR) Cache
 * - Within freshTTL: returns data as fresh
 * - Between freshTTL and staleTTL: returns data marked as stale (usable during outages)
 * - Beyond staleTTL: entry is evicted
 * - Optional maxEntries for LRU eviction (used by search cache)
 */
class SWRCache {
  constructor({ freshTTL, staleTTL, maxEntries = Infinity }) {
    this.freshTTL = freshTTL;
    this.staleTTL = staleTTL;
    this.maxEntries = maxEntries;
    this._store = new Map(); // key → { data, ts, lastAccess }
  }

  get(key) {
    const entry = this._store.get(key);
    if (!entry) return null;
    const age = Date.now() - entry.ts;
    if (age > this.staleTTL) {
      this._store.delete(key);
      return null;
    }
    entry.lastAccess = Date.now();
    return { data: entry.data, stale: age > this.freshTTL };
  }

  /** Returns data even if stale (for fallback during outages), null only if truly evicted. */
  getStaleOrNull(key) {
    const entry = this._store.get(key);
    if (!entry) return null;
    entry.lastAccess = Date.now();
    return entry.data;
  }

  set(key, data) {
    // LRU eviction if at capacity
    if (this._store.size >= this.maxEntries && !this._store.has(key)) {
      let oldestKey = null, oldestAccess = Infinity;
      for (const [k, v] of this._store) {
        if (v.lastAccess < oldestAccess) {
          oldestAccess = v.lastAccess;
          oldestKey = k;
        }
      }
      if (oldestKey) this._store.delete(oldestKey);
    }
    this._store.set(key, { data, ts: Date.now(), lastAccess: Date.now() });
  }
}

// Cache instances for each browse category
const browseCache = {
  trending:  new SWRCache({ freshTTL: 10 * 60 * 1000, staleTTL: 6 * 60 * 60 * 1000 }),
  popular:   new SWRCache({ freshTTL: 10 * 60 * 1000, staleTTL: 6 * 60 * 60 * 1000 }),
  top:       new SWRCache({ freshTTL: 30 * 60 * 1000, staleTTL: 12 * 60 * 60 * 1000 }),
  trendy:    new SWRCache({ freshTTL: 15 * 60 * 1000, staleTTL: 6 * 60 * 60 * 1000 }),
  seasonal:  new SWRCache({ freshTTL: 60 * 60 * 1000, staleTTL: 24 * 60 * 60 * 1000 }),
  search:    new SWRCache({ freshTTL: 10 * 60 * 1000, staleTTL: 6 * 60 * 60 * 1000, maxEntries: 500 }),
  similar:   new SWRCache({ freshTTL: 30 * 60 * 1000, staleTTL: 12 * 60 * 60 * 1000 }),
  animeById: new SWRCache({ freshTTL: 5 * 60 * 1000,  staleTTL: 6 * 60 * 60 * 1000 }),
};

const JIKAN_BASE_URL = 'https://api.jikan.moe/v4';
const ANILIST_URL = 'https://graphql.anilist.co';

// ── Jikan server-side fetch ──────────────────────────────────────────────
async function jikanFetch(path) {
  return withRetry(async () => {
    const r = await fetch(`${JIKAN_BASE_URL}/${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) throw new Error(`Jikan ${r.status}: ${path}`);
    return r.json();
  }, { retries: 1, delay: 600, label: `jikanBrowse ${path}` });
}

// ── AniList GraphQL helper ───────────────────────────────────────────────
async function anilistBrowseFetch(query, variables = {}) {
  const r = await fetch(ANILIST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`AniList ${r.status}`);
  const d = await r.json();
  if (d.errors?.length) throw new Error(d.errors[0].message);
  return d.data;
}

const ANILIST_MEDIA_FIELDS = `
  id idMal title { romaji english native }
  coverImage { extraLarge large }
  bannerImage
  description(asHtml: false)
  status episodes season seasonYear
  averageScore meanScore popularity favourites
  genres studios { nodes { name } }
  startDate { year month day }
  trailer { id site }
  nextAiringEpisode { episode airingAt }
  format
`;

/**
 * Convert an AniList Media object to the AnimeData shape the frontend expects.
 * Uses idMal as the primary ID so frontend links (/anime/:id) work correctly,
 * since the entire frontend navigation is keyed on MAL IDs.
 */
function formatAniListToAnimeData(media) {
  const malId = media.idMal || media.id; // fall back to AniList ID if no MAL mapping
  const title = media.title?.english || media.title?.romaji || 'Unknown';
  const image = media.coverImage?.extraLarge || media.coverImage?.large || '/placeholder.svg';
  const score = media.averageScore ? (media.averageScore / 10).toFixed(1) : 'N/A';
  const year = media.seasonYear || media.startDate?.year || 'Unknown';
  const genres = media.genres || [];
  const studios = media.studios?.nodes?.map(s => s.name).join(', ') || 'Unknown';
  const isAiring = media.status === 'RELEASING';

  let airingEpisodes;
  if (isAiring && media.nextAiringEpisode?.episode) {
    airingEpisodes = media.nextAiringEpisode.episode - 1;
  }

  return {
    id: malId,
    title,
    title_japanese: media.title?.native || undefined,
    title_english: media.title?.english || title,
    image,
    category: genres.join(', ') || 'Unknown',
    rating: String(score),
    year: String(year),
    episodes: media.episodes || undefined,
    synopsis: media.description || undefined,
    trailerId: media.trailer?.site === 'youtube' ? media.trailer.id : undefined,
    studios,
    status: media.status === 'RELEASING' ? 'Currently Airing'
          : media.status === 'FINISHED' ? 'Finished Airing'
          : media.status === 'NOT_YET_RELEASED' ? 'Not yet aired'
          : media.status || 'Unknown',
    type: media.format === 'MOVIE' ? 'Movie' : 'TV',
    airing: isAiring,
    airingEpisodes,
    airedFrom: media.startDate
      ? `${media.startDate.year}-${String(media.startDate.month || 1).padStart(2, '0')}-${String(media.startDate.day || 1).padStart(2, '0')}`
      : undefined,
    duration: '24:00',
  };
}

// ── AniList category fetchers ────────────────────────────────────────────
async function anilistFetchCategory(sort, extraFilter = '') {
  const query = `query($page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      media(type: ANIME, sort: [${sort}] ${extraFilter}) { ${ANILIST_MEDIA_FIELDS} }
    }
  }`;
  const data = await anilistBrowseFetch(query, { page: 1, perPage: 25 });
  return (data.Page?.media || []).map(formatAniListToAnimeData);
}

async function anilistFetchTrending()  { return anilistFetchCategory('TRENDING_DESC'); }
async function anilistFetchPopular()   { return anilistFetchCategory('POPULARITY_DESC'); }
async function anilistFetchTop()       { return anilistFetchCategory('SCORE_DESC'); }
async function anilistFetchTrendy()    { return anilistFetchCategory('FAVOURITES_DESC'); }

async function anilistFetchSeasonal() {
  const now = new Date();
  const month = now.getMonth();
  const year = now.getFullYear();
  const season = month <= 2 ? 'WINTER' : month <= 5 ? 'SPRING' : month <= 8 ? 'SUMMER' : 'FALL';
  return anilistFetchCategory('POPULARITY_DESC', `, season: ${season}, seasonYear: ${year}`);
}

// AniList genre mapping (AniList uses genre strings, not IDs)
const ANILIST_STATUS_MAP = {
  airing: 'RELEASING',
  complete: 'FINISHED',
  upcoming: 'NOT_YET_RELEASED',
};

async function anilistSearch(q, genre, year, status, page = 1) {
  const variables = { page: Number(page) || 1, perPage: 25 };
  if (q) variables.search = String(q);
  if (genre) {
    const genres = String(genre).split(',').map(g => g.trim()).filter(Boolean);
    if (genres.length > 0) variables.genreIn = genres;
  }
  const parsedYear = year ? parseInt(year, 10) : NaN;
  if (Number.isInteger(parsedYear) && parsedYear > 1900 && parsedYear < 2100) {
    variables.seasonYear = parsedYear;
  }
  if (status && ANILIST_STATUS_MAP[String(status).toLowerCase()]) {
    variables.status = ANILIST_STATUS_MAP[String(status).toLowerCase()];
  }

  const query = `query($page: Int, $perPage: Int, $search: String, $genreIn: [String], $seasonYear: Int, $status: MediaStatus) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total lastPage hasNextPage currentPage }
      media(type: ANIME, sort: [SEARCH_MATCH], search: $search, genre_in: $genreIn, seasonYear: $seasonYear, status: $status) { ${ANILIST_MEDIA_FIELDS} }
    }
  }`;
  const data = await anilistBrowseFetch(query, variables);
  const anime = (data.Page?.media || []).map(formatAniListToAnimeData);
  const pageInfo = data.Page?.pageInfo || {};
  return {
    anime,
    pagination: {
      hasNextPage: pageInfo.hasNextPage || false,
      totalPages: pageInfo.lastPage || page,
    },
  };
}

async function anilistFetchSimilar(malId) {
  // Step 1: Get the anime's genres from AniList
  const infoQuery = `query($malId: Int) {
    Media(idMal: $malId, type: ANIME) { id genres }
  }`;
  const infoData = await anilistBrowseFetch(infoQuery, { malId: parseInt(malId, 10) });
  const genres = infoData.Media?.genres || [];
  if (genres.length === 0) return [];

  // Step 2: Fetch popular anime in those genres, excluding the original
  const anilistId = infoData.Media?.id || 0;
  const genreIn = genres.slice(0, 3);
  const query = `query($page: Int, $perPage: Int, $genreIn: [String], $idNot: Int) {
    Page(page: $page, perPage: $perPage) {
      media(type: ANIME, genre_in: $genreIn, sort: [POPULARITY_DESC], id_not: $idNot) {
        ${ANILIST_MEDIA_FIELDS}
      }
    }
  }`;
  const data = await anilistBrowseFetch(query, { page: 1, perPage: 5, genreIn, idNot: anilistId });
  return (data.Page?.media || []).map(formatAniListToAnimeData);
}

async function anilistFetchAnimeById(malId) {
  const query = `query($malId: Int) {
    Media(idMal: $malId, type: ANIME) { ${ANILIST_MEDIA_FIELDS} }
  }`;
  const data = await anilistBrowseFetch(query, { malId: parseInt(malId) });
  if (!data.Media) return null;
  return formatAniListToAnimeData(data.Media);
}

// ── Jikan → AnimeData formatter (server-side equivalent of frontend formatAnimeData) ──
function formatJikanAnimeData(anime) {
  const airing = anime.status === 'Currently Airing';
  return {
    id: anime.mal_id,
    title: anime.title,
    title_japanese: anime.title_japanese || undefined,
    title_english: anime.title_english || anime.title,
    image: anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '/placeholder.svg',
    category: anime.genres ? anime.genres.map(g => g.name).join(', ') : 'Unknown',
    rating: anime.score ? anime.score.toString() : 'N/A',
    year: anime.year ? anime.year.toString() : 'Unknown',
    episodes: anime.episodes || undefined,
    synopsis: anime.synopsis,
    trailerId: anime.trailer?.youtube_id,
    studios: anime.studios ? anime.studios.map(s => s.name).join(', ') : 'Unknown',
    duration: '24:00',
    status: anime.status,
    type: (anime.episodes) === 1 ? 'Movie' : 'TV',
    airing,
    airingEpisodes: undefined,
    airedFrom: anime.aired?.from || undefined,
  };
}

// ── Generic browse route handler with SWR + AniList fallback ─────────────
async function serveBrowseCategory(cache, cacheKey, jikanFn, anilistFn, res) {
  // 1. Fresh cache hit
  const cached = cache.get(cacheKey);
  if (cached && !cached.stale) {
    res.set('X-Data-Source', 'jikan-cached');
    return res.json({ data: cached.data });
  }

  // 2. Try Jikan
  try {
    const data = await jikanFn();
    cache.set(cacheKey, data);
    res.set('X-Data-Source', 'jikan');
    return res.json({ data });
  } catch (jikanErr) {
    console.warn(`[browse] Jikan failed for ${cacheKey}:`, jikanErr.message);
  }

  // 3. Stale cache fallback
  const staleData = cache.getStaleOrNull(cacheKey);
  if (staleData) {
    res.set('X-Data-Source', 'jikan-stale');
    return res.json({ data: staleData });
  }

  // 4. AniList last-resort fallback
  try {
    const data = await anilistFn();
    cache.set(cacheKey, data);
    res.set('X-Data-Source', 'anilist-fallback');
    return res.json({ data });
  } catch (anilistErr) {
    console.error(`[browse] AniList fallback also failed for ${cacheKey}:`, anilistErr.message);
  }

  // 5. All sources down
  res.status(503).json({ error: 'All data sources unavailable', retry: true });
}

// ── Browse routes ────────────────────────────────────────────────────────

app.get('/api/browse/trending', async (_req, res) => {
  await serveBrowseCategory(
    browseCache.trending, 'trending',
    async () => {
      const d = await jikanFetch('top/anime?filter=airing&limit=25');
      return (d.data || []).map(formatJikanAnimeData);
    },
    anilistFetchTrending,
    res
  );
});

app.get('/api/browse/popular', async (_req, res) => {
  await serveBrowseCategory(
    browseCache.popular, 'popular',
    async () => {
      const d = await jikanFetch('top/anime?filter=bypopularity&limit=25');
      return (d.data || []).map(formatJikanAnimeData);
    },
    anilistFetchPopular,
    res
  );
});

app.get('/api/browse/top', async (_req, res) => {
  await serveBrowseCategory(
    browseCache.top, 'top',
    async () => {
      const d = await jikanFetch('top/anime?limit=25');
      return (d.data || []).map(formatJikanAnimeData);
    },
    anilistFetchTop,
    res
  );
});

app.get('/api/browse/trendy', async (_req, res) => {
  await serveBrowseCategory(
    browseCache.trendy, 'trendy',
    async () => {
      const d = await jikanFetch('top/anime?filter=favorite&limit=25');
      return (d.data || []).map(formatJikanAnimeData);
    },
    anilistFetchTrendy,
    res
  );
});

app.get('/api/browse/seasonal', async (_req, res) => {
  await serveBrowseCategory(
    browseCache.seasonal, 'seasonal',
    async () => {
      const d = await jikanFetch('seasons/now?limit=25');
      return (d.data || []).map(formatJikanAnimeData);
    },
    anilistFetchSeasonal,
    res
  );
});

const GENRE_ID_MAP = {
  'action': 1, 'adventure': 2, 'comedy': 4, 'drama': 8, 'fantasy': 10,
  'horror': 14, 'mystery': 7, 'romance': 22, 'sci-fi': 24, 'slice of life': 36,
  'sports': 30, 'supernatural': 37, 'suspense': 41, 'ecchi': 9, 'mecha': 18,
  'music': 19, 'psychological': 40, 'school': 23, 'shounen': 27, 'shoujo': 25,
  'seinen': 42, 'isekai': 62, 'military': 38, 'historical': 13, 'martial arts': 17,
  'space': 29, 'vampire': 32, 'harem': 35, 'parody': 20, 'samurai': 21, 'super power': 31,
};

function mapGenreToJikanIds(genreString) {
  if (!genreString) return '';
  const terms = genreString.toLowerCase().split(',').map(t => t.trim());
  const ids = terms.map(term => {
    const exact = GENRE_ID_MAP[term];
    if (exact) return exact;
    const match = Object.keys(GENRE_ID_MAP).find(k => k.includes(term) || term.includes(k));
    return match ? GENRE_ID_MAP[match] : null;
  }).filter(Boolean);
  return Array.from(new Set(ids)).join(',');
}

// Search route — query params: q, genre, year, status, page
app.get('/api/browse/search', async (req, res) => {
  const { q, genre, year, status, page: pageStr } = req.query;
  const page = parseInt(pageStr) || 1;

  if (!q && !genre && !year && !status) {
    return res.status(400).json({ error: 'At least one search parameter required' });
  }

  const cacheKey = `search:${q || ''}:${genre || ''}:${year || ''}:${status || ''}:${page}`;

  // 1. Fresh cache
  const cached = browseCache.search.get(cacheKey);
  if (cached && !cached.stale) {
    res.set('X-Data-Source', 'jikan-cached');
    return res.json({ data: cached.data });
  }

  // 2. Jikan search
  try {
    let url = `anime?page=${page}&limit=25&sfw=true`;
    if (q) url += `&q=${encodeURIComponent(q)}`;
    if (genre) {
      const mappedId = mapGenreToJikanIds(genre);
      if (mappedId) url += `&genres=${mappedId}`;
    }
    if (year) url += `&start_date=${encodeURIComponent(year)}`;
    if (status) {
      const statusMap = { Airing: 'airing', Completed: 'complete', Upcoming: 'upcoming' };
      url += `&status=${statusMap[status] || status.toLowerCase()}`;
    }
    const d = await jikanFetch(url);
    const result = {
      anime: (d.data || []).map(formatJikanAnimeData),
      pagination: {
        hasNextPage: d.pagination?.has_next_page || false,
        totalPages: d.pagination?.last_visible_page || page,
      },
    };
    browseCache.search.set(cacheKey, result);
    res.set('X-Data-Source', 'jikan');
    return res.json({ data: result });
  } catch (jikanErr) {
    console.warn(`[browse] Jikan search failed:`, jikanErr.message);
  }

  // 3. Stale cache
  const staleData = browseCache.search.getStaleOrNull(cacheKey);
  if (staleData) {
    res.set('X-Data-Source', 'jikan-stale');
    return res.json({ data: staleData });
  }

  // 4. AniList search fallback
  try {
    const result = await anilistSearch(q, genre, year, status, page);
    browseCache.search.set(cacheKey, result);
    res.set('X-Data-Source', 'anilist-fallback');
    return res.json({ data: result });
  } catch (anilistErr) {
    console.error('[browse] AniList search fallback failed:', anilistErr.message);
  }

  res.status(503).json({ error: 'All data sources unavailable', retry: true });
});

// Similar anime (recommendations)
app.get('/api/browse/similar/:malId', async (req, res) => {
  const { malId } = req.params;
  if (!isPositiveIntString(malId)) {
    return res.status(400).json({ error: 'Invalid malId parameter' });
  }
  const cacheKey = `similar:${malId}`;

  await serveBrowseCategory(
    browseCache.similar, cacheKey,
    async () => {
      const d = await jikanFetch(`anime/${malId}/recommendations`);
      if (!d.data || !Array.isArray(d.data)) return [];
      return d.data.slice(0, 5)
        .filter(rec => rec && rec.entry)
        .map(rec => formatJikanAnimeData(rec.entry));
    },
    () => anilistFetchSimilar(malId),
    res
  );
});

// Anime by ID (single anime detail)
app.get('/api/browse/anime/:malId', async (req, res) => {
  const { malId } = req.params;
  if (!isPositiveIntString(malId)) {
    return res.status(400).json({ error: 'Invalid malId parameter' });
  }
  const cacheKey = `anime:${malId}`;

  // 1. Fresh cache
  const cached = browseCache.animeById.get(cacheKey);
  if (cached && !cached.stale) {
    res.set('X-Data-Source', 'jikan-cached');
    return res.json({ data: cached.data });
  }

  // 2. Jikan
  try {
    const d = await jikanFetch(`anime/${malId}/full`);
    if (d.data) {
      const anime = formatJikanAnimeData(d.data);
      browseCache.animeById.set(cacheKey, anime);
      res.set('X-Data-Source', 'jikan');
      return res.json({ data: anime });
    }
  } catch (jikanErr) {
    console.warn(`[browse] Jikan anime/${malId} failed:`, jikanErr.message);
  }

  // 3. Stale cache
  const staleData = browseCache.animeById.getStaleOrNull(cacheKey);
  if (staleData) {
    res.set('X-Data-Source', 'jikan-stale');
    return res.json({ data: staleData });
  }

  // 4. AniList fallback
  try {
    const anime = await anilistFetchAnimeById(malId);
    if (anime) {
      browseCache.animeById.set(cacheKey, anime);
      res.set('X-Data-Source', 'anilist-fallback');
      return res.json({ data: anime });
    }
  } catch (anilistErr) {
    console.error(`[browse] AniList anime/${malId} fallback failed:`, anilistErr.message);
  }

  res.status(404).json({ error: 'Anime not found' });
});

// ── Cache warm-up (called once at startup) ───────────────────────────────
async function warmBrowseCache() {
  console.log('[browse] Warming browse caches...');
  const routes = [
    { key: 'trending',  jikan: 'top/anime?filter=airing&limit=25',       anilist: anilistFetchTrending },
    { key: 'popular',   jikan: 'top/anime?filter=bypopularity&limit=25', anilist: anilistFetchPopular },
    { key: 'top',       jikan: 'top/anime?limit=25',                     anilist: anilistFetchTop },
    { key: 'trendy',    jikan: 'top/anime?filter=favorite&limit=25',     anilist: anilistFetchTrendy },
    { key: 'seasonal',  jikan: 'seasons/now?limit=25',                   anilist: anilistFetchSeasonal },
  ];

  await Promise.allSettled(routes.map(async (route) => {
    try {
      const d = await jikanFetch(route.jikan);
      browseCache[route.key].set(route.key, (d.data || []).map(formatJikanAnimeData));
      console.log(`[browse] ✓ Warmed ${route.key} from Jikan (${d.data?.length || 0} items)`);
    } catch (jikanErr) {
      console.warn(`[browse] Jikan warm-up failed for ${route.key}: ${jikanErr.message}, trying AniList...`);
      try {
        const data = await route.anilist();
        browseCache[route.key].set(route.key, data);
        console.log(`[browse] ✓ Warmed ${route.key} from AniList fallback (${data.length} items)`);
      } catch (anilistErr) {
        console.error(`[browse] ✗ Failed to warm ${route.key} — both sources down: ${anilistErr.message}`);
      }
    }
  }));
  console.log('[browse] Cache warm-up complete.');
}

/* Episode metadata cache */
const episodeCache = new Map();
const EPISODE_CACHE_TTL = 5 * 60 * 1000;
const MAPPING_CACHE_TTL = 30 * 60 * 1000;

app.get('/api/anime/:anilistId/episodes', async (req, res) => {
  let anilistId = req.params.anilistId;
  if (!isPositiveIntString(anilistId)) {
    return res.status(400).json({ error: 'Invalid anime ID parameter' });
  }
  const audioType = req.query.audio === 'dub' ? 'dub' : 'sub';
  
  // Nyanime frontend passes Jikan MAL ID. Map it to AniList ID.
  const malId = req.params.anilistId; // preserve original MAL id for Jikan lookups
  const mappingKey = `mal_to_anilist:${anilistId}`;
  let animeTitle = '';
  let animeTitleRo = '';
  let jikanEpisodeCount = 0; // authoritative episode count from Jikan/MAL
  const cachedMapping = episodeCache.get(mappingKey);
  const mappingIsFresh = cachedMapping && (Date.now() - cachedMapping.ts < MAPPING_CACHE_TTL);
  
  if (mappingIsFresh) {
    if (typeof cachedMapping.data === 'object') {
      anilistId = cachedMapping.data.id;
      animeTitle = cachedMapping.data.title;
      animeTitleRo = cachedMapping.data.titleRo || '';
      jikanEpisodeCount = cachedMapping.data.episodeCount || 0;
    } else {
      anilistId = cachedMapping.data;
    }
  }

  if (!animeTitle) {
    // Fetch title from AniList using MAL id
    try {
      const r = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'query($id: Int) { Media(idMal: $id, type: ANIME) { id episodes status startDate { year month day } nextAiringEpisode { episode } title { romaji english } } }',
          variables: { id: parseInt(malId, 10) }
        }),
        signal: AbortSignal.timeout(5000)
      });
      const d = await r.json();
      if (d?.data?.Media?.id) {
        const titleData = d.data.Media.title;
        animeTitle = titleData.english || titleData.romaji;
        animeTitleRo = titleData.romaji || titleData.english;
        // AniList episodes field is the total planned episodes. For RELEASING anime, nextAiringEpisode is the accurate current count.
        let anilistEpCount = d.data.Media.episodes || 0;
        const isReleasing = d.data.Media.status === 'RELEASING';
        if (isReleasing) {
          if (d.data.Media.nextAiringEpisode?.episode) {
            anilistEpCount = d.data.Media.nextAiringEpisode.episode - 1;
          } else if (d.data.Media.startDate?.year && d.data.Media.startDate?.month && d.data.Media.startDate?.day) {
            // Mathematical fallback
            const { year, month, day } = d.data.Media.startDate;
            const startDate = new Date(year, month - 1, day);
            const now = new Date();
            const diffTime = Math.abs(now - startDate);
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
            // Assuming 1 episode per week (7 days)
            const calculatedEps = Math.floor(diffDays / 7) + 1;
            // Ensure we don't exceed the total planned episodes if known
            const maxEps = d.data.Media.episodes || 9999;
            anilistEpCount = Math.min(calculatedEps, maxEps);
            console.info(`[Episodes] Mathematical fallback (AniList): Calculated ${anilistEpCount} eps for "${animeTitle}"`);
          } else {
            // Don't use total planned episodes if we don't know the current aired episode count
            anilistEpCount = 0;
          }
        }
        anilistId = d.data.Media.id.toString();
        episodeCache.set(mappingKey, { data: { id: anilistId, title: animeTitle, titleRo: animeTitleRo, episodeCount: anilistEpCount }, ts: Date.now() });
        jikanEpisodeCount = anilistEpCount;
      }
    } catch(e) {
      console.error('[Episodes] Failed to map MAL to AniList ID / fetch title:', e);
    }

    // Also fetch from Jikan directly for accurate ongoing episode count
    // (AniList often shows null for airing long-running series like One Piece)
    if (malId) {
      try {
        const jikanR = await fetch(`https://api.jikan.moe/v4/anime/${malId}`, {
          signal: AbortSignal.timeout(5000)
        });
        if (jikanR.ok) {
          const jikanData = await jikanR.json();
          const epCount = jikanData?.data?.episodes;
          const isAiring = jikanData?.data?.status === 'Currently Airing' || jikanData?.data?.airing === true;
          // Only update jikanEpisodeCount if it's NOT airing (so epCount is the final completed count)
          if (!isAiring) {
            if (epCount && epCount > jikanEpisodeCount) {
              jikanEpisodeCount = epCount;
              // Update cache with accurate count
              const existing = episodeCache.get(mappingKey);
              if (existing && typeof existing.data === 'object') {
                existing.data.episodeCount = jikanEpisodeCount;
                episodeCache.set(mappingKey, existing);
              }
              console.info(`[Jikan] Got episode count for ${animeTitle}: ${jikanEpisodeCount}`);
            }
          } else {
            // It is airing. If AniList failed (jikanEpisodeCount === 0), use Jikan's start date
            if (jikanEpisodeCount === 0 && jikanData?.data?.aired?.from) {
              const startDate = new Date(jikanData.data.aired.from);
              const now = new Date();
              const diffTime = Math.abs(now - startDate);
              const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
              const calculatedEps = Math.floor(diffDays / 7) + 1;
              const maxEps = epCount || 9999;
              jikanEpisodeCount = Math.min(calculatedEps, maxEps);
              
              const existing = episodeCache.get(mappingKey);
              if (existing && typeof existing.data === 'object') {
                existing.data.episodeCount = jikanEpisodeCount;
                episodeCache.set(mappingKey, existing);
              }
              console.info(`[Jikan] Mathematical fallback: Calculated ${jikanEpisodeCount} eps for "${animeTitle}"`);
            }
          }
        }
      } catch(e) {
        console.warn('[Jikan] Failed to fetch episode count:', e.message);
      }
    }
  }

  const key = `episodes:${anilistId}:${audioType}`;
  const cached = episodeCache.get(key);
  if (cached && Date.now() - cached.ts < EPISODE_CACHE_TTL) {
    return res.json(cached.data);
  }
  let episodes = [];

  // Generate episodes locally if we have the count
  if (jikanEpisodeCount > 0) {
    console.info(`[Backend] Generating ${jikanEpisodeCount} episodes locally for "${animeTitle}"`);
    for (let i = 1; i <= jikanEpisodeCount; i++) {
      episodes.push({
        id       : `ep-${i}`,
        number   : i,
        title    : `Episode ${i}`,
        episodeId: i
      });
    }
  }

  if (episodes.length > 0) {
    const data = { episodes };
    episodeCache.set(key, { data, ts: Date.now() });
    return res.json(data);
  }

  return res.status(502).json({ error: 'Failed to fetch episodes from any provider' });
});

/**
 * GET /api/anime/:malId/next-episode
 *
 * Returns when the next episode of a currently-airing anime will release.
 * Data cascade (most → least accurate):
 *   1. AniList nextAiringEpisode.airingAt — exact Unix timestamp
 *   2. Jikan broadcast day+time — mathematical computation of next occurrence in JST
 *   3. null — caller shows static "releases weekly" label
 */
const nextEpisodeCache = new Map();
const NEXT_EP_TTL = 30 * 60 * 1000; // 30 minutes

/**
 * Given a weekday name (e.g. "Sundays") and a time string "HH:MM" in JST (UTC+9),
 * compute the Unix timestamp (seconds) of the next occurrence from now.
 */
function computeNextBroadcastTimestamp(dayName, timeStr) {
  const DAY_MAP = {
    sundays: 0, mondays: 1, tuesdays: 2, wednesdays: 3,
    thursdays: 4, fridays: 5, saturdays: 6
  };
  const targetDay = DAY_MAP[dayName.toLowerCase()];
  if (targetDay === undefined || !timeStr) return null;

  const [hours, minutes] = timeStr.split(':').map(Number);
  if (isNaN(hours) || isNaN(minutes)) return null;

  // Work in JST (UTC+9 = +540 minutes)
  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const nowUtcMs = Date.now();
  const nowJstMs = nowUtcMs + JST_OFFSET_MS;

  // Build a candidate: this week's targetDay at hours:minutes JST
  const nowJst = new Date(nowJstMs);
  const currentDayJst = nowJst.getUTCDay(); // 0=Sun…6=Sat in JST

  let daysUntil = (targetDay - currentDayJst + 7) % 7;

  // If it's the same day, check if broadcast time has already passed
  if (daysUntil === 0) {
    const broadcastTodayMs = Date.UTC(
      nowJst.getUTCFullYear(), nowJst.getUTCMonth(), nowJst.getUTCDate(),
      hours - 9, minutes // convert JST → UTC
    );
    // If the time is in the past (even by 1 min), push to next week
    if (broadcastTodayMs <= nowUtcMs + 60000) daysUntil = 7;
  }

  // Next broadcast in UTC milliseconds
  const nextBroadcastMs = Date.UTC(
    nowJst.getUTCFullYear(), nowJst.getUTCMonth(), nowJst.getUTCDate() + daysUntil,
    hours - 9, minutes
  );

  return Math.floor(nextBroadcastMs / 1000); // Unix timestamp in seconds
}

app.get('/api/anime/:anilistId/next-episode', async (req, res) => {
  const { anilistId } = req.params;
  if (!isPositiveIntString(anilistId)) {
    return res.status(400).json({ error: 'Invalid anilistId parameter' });
  }
  const cacheKey = `next_ep:${anilistId}`;
  const cached = nextEpisodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < NEXT_EP_TTL) {
    return res.json(cached.data);
  }

  let result = { nextEpisode: null, airingAt: null, source: null, broadcast: null };
  let resolvedMalId = null;

  // --- Tier 1: AniList nextAiringEpisode (exact timestamp) ---
  try {
    const r = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: Int) {
          Media(id: $id, type: ANIME) {
            idMal
            status
            nextAiringEpisode { airingAt episode }
          }
        }`,
        variables: { id: parseInt(anilistId, 10) }
      }),
      signal: AbortSignal.timeout(5000)
    });
    const d = await r.json();
    const media = d?.data?.Media;
    
    if (media?.idMal) {
      resolvedMalId = media.idMal;
    }

    if (media?.nextAiringEpisode?.airingAt) {
      result.nextEpisode = media.nextAiringEpisode.episode;
      result.airingAt = media.nextAiringEpisode.airingAt;
      result.source = 'anilist';
      console.info(`[NextEp] AniList: ep ${result.nextEpisode} at ${new Date(result.airingAt * 1000).toISOString()}`);
    }
  } catch (e) {
    console.warn('[NextEp] AniList query failed:', e.message);
  }

  // --- Tier 2: Jikan broadcast (mathematical fallback) ---
  if (!result.airingAt && resolvedMalId) {
    try {
      const jr = await fetch(`https://api.jikan.moe/v4/anime/${resolvedMalId}`, {
        signal: AbortSignal.timeout(5000)
      });
      if (jr.ok) {
        const jd = await jr.json();
        const data = jd?.data;
        // Only compute for currently-airing anime
        if (data?.status === 'Currently Airing' && data?.broadcast?.day && data?.broadcast?.time) {
          const { day, time, string: broadcastStr } = data.broadcast;
          const airingAt = computeNextBroadcastTimestamp(day, time);
          if (airingAt) {
            // Estimate next episode number from aired count
            const airingEp = data.aired?.prop?.to?.day ? null : null; // Jikan doesn't expose current ep count directly
            result.airingAt = airingAt;
            result.source = 'jikan_broadcast';
            result.broadcast = broadcastStr || `${day} at ${time} (JST)`;
            console.info(`[NextEp] Jikan broadcast fallback: ${result.broadcast}, next=${new Date(airingAt * 1000).toISOString()}`);
          }
        }
      }
    } catch (e) {
      console.warn('[NextEp] Jikan broadcast query failed:', e.message);
    }
  } else if (resolvedMalId) {
    // Enrich with broadcast string from Jikan even when AniList gave us the timestamp
    try {
      const jr = await fetch(`https://api.jikan.moe/v4/anime/${resolvedMalId}`, {
        signal: AbortSignal.timeout(5000)
      });
      if (jr.ok) {
        const jd = await jr.json();
        if (jd?.data?.broadcast?.string) {
          result.broadcast = jd.data.broadcast.string;
        }
      }
    } catch (_) { /* non-critical */ }
  }

  nextEpisodeCache.set(cacheKey, { data: result, ts: Date.now() });
  return res.json(result);
});

/**
 * GET /api/anime/next-episode-batch?ids=1,2,3
 *
 * Batch version of the single-ID next-episode route. Accepts a comma-separated
 * list of AniList IDs and returns an array of { anilistId, nextEpisode, airingAt, source, broadcast }.
 * Reuses nextEpisodeCache — IDs that are already warm (visited detail pages) return instantly.
 * IDs that are not cached are fetched in parallel via the single-ID logic.
 */
async function getNextEpisodeForId(anilistId) {
  const cacheKey = `next_ep:${anilistId}`;
  const cached = nextEpisodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < NEXT_EP_TTL) {
    return { anilistId: parseInt(anilistId, 10), ...cached.data };
  }

  let result = { nextEpisode: null, airingAt: null, source: null, broadcast: null };
  let resolvedMalId = null;

  // Tier 1: AniList
  try {
    const r = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: Int) {
          Media(id: $id, type: ANIME) {
            idMal
            status
            nextAiringEpisode { airingAt episode }
          }
        }`,
        variables: { id: parseInt(anilistId, 10) }
      }),
      signal: AbortSignal.timeout(5000)
    });
    const d = await r.json();
    const media = d?.data?.Media;
    if (media?.idMal) resolvedMalId = media.idMal;
    if (media?.nextAiringEpisode?.airingAt) {
      result.nextEpisode = media.nextAiringEpisode.episode;
      result.airingAt = media.nextAiringEpisode.airingAt;
      result.source = 'anilist';
    }
  } catch (e) {
    console.warn(`[NextEpBatch] AniList failed for ${anilistId}:`, e.message);
  }

  // Tier 2: Jikan broadcast fallback
  if (!result.airingAt && resolvedMalId) {
    try {
      const jr = await fetch(`https://api.jikan.moe/v4/anime/${resolvedMalId}`, {
        signal: AbortSignal.timeout(5000)
      });
      if (jr.ok) {
        const jd = await jr.json();
        const data = jd?.data;
        if (data?.status === 'Currently Airing' && data?.broadcast?.day && data?.broadcast?.time) {
          const airingAt = computeNextBroadcastTimestamp(data.broadcast.day, data.broadcast.time);
          if (airingAt) {
            result.airingAt = airingAt;
            result.source = 'jikan_broadcast';
            result.broadcast = data.broadcast.string || `${data.broadcast.day} at ${data.broadcast.time} (JST)`;
          }
        }
      }
    } catch (e) {
      console.warn(`[NextEpBatch] Jikan failed for ${anilistId}:`, e.message);
    }
  } else if (resolvedMalId && !result.broadcast) {
    try {
      const jr = await fetch(`https://api.jikan.moe/v4/anime/${resolvedMalId}`, {
        signal: AbortSignal.timeout(5000)
      });
      if (jr.ok) {
        const jd = await jr.json();
        if (jd?.data?.broadcast?.string) result.broadcast = jd.data.broadcast.string;
      }
    } catch (_) { /* non-critical */ }
  }

  nextEpisodeCache.set(cacheKey, { data: result, ts: Date.now() });
  return { anilistId: parseInt(anilistId, 10), ...result };
}

app.get('/api/anime/next-episode-batch', async (req, res) => {
  const rawIds = String(req.query.ids || '');
  const ids = rawIds.split(',').map(s => s.trim()).filter(isPositiveIntString).slice(0, 50); // cap at 50

  if (ids.length === 0) {
    return res.json([]);
  }

  try {
    const results = await Promise.all(ids.map(id => getNextEpisodeForId(id)));
    return res.json(results);
  } catch (e) {
    console.error('[NextEpBatch] Error:', e.message);
    return res.status(500).json({ error: 'Failed to fetch batch next-episode data' });
  }
});


/* Playback orchestrator */

app.get('/api/anime/:anilistId/playback', async (req, res) => {
  const { anilistId } = req.params;
  if (!isPositiveIntString(anilistId)) {
    return res.status(400).json({ error: 'Invalid anilistId parameter' });
  }
  const { episode, titleEn, titleRo, audio, isMovie, malId, totalEpisodes } = req.query;
  const audioType = audio === 'dub' ? 'dub' : 'sub';

  console.info(`[playback-orchestrator] anilistId=${anilistId} malId=${malId || 'auto'} episode=${episode} audio=${audioType}`);

  const port = process.env.PORT || 3000;
  const baseUrl = `http://127.0.0.1:${port}`;
  const safeEpisodeParam = isPositiveIntString(episode) ? String(episode) : '';
  const epNum = parseInt(safeEpisodeParam || episode || '1', 10) || 1;

  try {
    // Resolve canonical AniList/MAL metadata first so all providers & subtitle services get exact IDs
    const meta = await resolveAnimeMetadata(anilistId, {
      malId,
      titleEn,
      titleRo,
      episodeCount: totalEpisodes,
      isMovie: isMovie === 'true',
    });

    const subTargetId = meta.anilistId || anilistId;
    const [subRes, providerRes] = await Promise.allSettled([
      safeEpisodeParam
        ? fetch(`${baseUrl}/api/subtitles?anilistId=${encodeURIComponent(subTargetId)}&episode=${encodeURIComponent(safeEpisodeParam)}`)
        : Promise.resolve(new Response(JSON.stringify({ tracks: [] }), { status: 200 })),
      resolveAllProviders({
        ...meta,
        episodeNumber: epNum,
        audioKind: audioType,
      }),
    ]);

    let subtitleTracks = [];
    if (subRes.status === 'fulfilled' && subRes.value.ok) {
      subtitleTracks = await subRes.value.json();
    }

    const sources = (providerRes.status === 'fulfilled' && Array.isArray(providerRes.value))
      ? providerRes.value
      : [];

    const directApiSources = sources.filter(s => s.type !== 'embed');
    const embedApiSources = sources.filter(s => s.type === 'embed');

    // Deduplicate direct API sources by providerName (keep highest score)
    const uniqueDirectSources = [];
    const providerSeen = new Set();
    directApiSources.sort((a, b) => (b.score || 0) - (a.score || 0));
    for (const src of directApiSources) {
      if (!src.providerName || !providerSeen.has(src.providerName)) {
        uniqueDirectSources.push(src);
        if (src.providerName) providerSeen.add(src.providerName);
      }
    }

    // Rank direct API sources by score first (HLS > MP4), then latency (fastest first)
    uniqueDirectSources.sort((a, b) => ((b.score || 0) - (a.score || 0)) || ((a.latency || 99999) - (b.latency || 99999)));

    const orderedSources = [...uniqueDirectSources, ...embedApiSources];
    orderedSources.forEach((src, idx) => {
      src.quality = `Server ${idx + 1}`;
    });

    console.info(`[playback-orchestrator] primary=${orderedSources[0]?.type || 'none'} secondary=${orderedSources[1]?.type || 'none'} totalSources=${orderedSources.length}`);

    return res.json({
      sources: orderedSources,
      tracks: subtitleTracks
    });

  } catch (err) {
    console.error('[playback-orchestrator] Error:', err);
    return res.status(500).json({ error: 'Internal playback orchestration error' });
  }
});

/* Aniwatch compatibility API */

app.get('/aniwatch', async (req, res) => {
  try {
    const action = req.query.action;
    if (!action) return res.status(400).json({ error: 'Missing action param' });

    const idParam = req.query.id;
    if ((action === 'info' || action === 'episodes') && !idParam) {
      return res.status(400).json({ error: 'Missing id param for this action' });
    }

    if (action === 'home') {
      return res.json({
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
    }

    if (action === 'search' || action === 'suggestions') {
      const q = String(req.query.q || '').trim();
      if (!q) return res.status(400).json({ error: 'Missing q' });
      const page = parseInt(req.query.page, 10) || 1;
      const limit = action === 'suggestions' ? 10 : 25;
      const jikanData = await jikanFetch(`/anime?q=${encodeURIComponent(q)}&page=${page}&limit=${limit}`);
      const animes = (jikanData?.data || []).map((item) => ({
        id: `jikan::${item?.mal_id}`,
        name: item?.title_english || item?.title || '',
        poster: item?.images?.jpg?.image_url || '',
        type: item?.type || 'TV',
        episodes: { sub: item?.episodes || 0, dub: 0 },
        provider: 'jikan',
      }));
      if (!animes.length) return res.status(404).json({ success: false, error: 'No results found' });
      if (action === 'suggestions') {
        return res.json({ success: true, data: animes.map(({ id, name, poster }) => ({ id, name, poster })) });
      }
      return res.json({
        success: true,
        data: { currentPage: page, totalPages: 1, hasNextPage: false, provider: 'jikan', animes },
      });
    }

    if (action === 'info' || action === 'episodes') {
      const rawId = String(idParam).replace(/^jikan::/, '');
      if (!isPositiveIntString(rawId)) return res.status(400).json({ success: false, error: 'Invalid anime ID' });
      const meta = await resolveAnimeMetadata(rawId);
      const count = Math.max(1, meta.episodeCount || 1);
      const episodes = Array.from({ length: count }, (_, idx) => ({
        number: idx + 1,
        title: `Episode ${idx + 1}`,
        episodeId: `${rawId}::ep-${idx + 1}`,
        isFiller: false,
      }));
      if (action === 'episodes') {
        return res.json({ success: true, data: { totalEpisodes: episodes.length, episodes } });
      }
      return res.json({
        success: true,
        data: {
          id: String(idParam),
          name: meta.titles?.english || meta.titles?.romaji || '',
          poster: '',
          description: '',
          stats: { type: meta.format || 'TV', status: 'Unknown', episodes: { sub: episodes.length, dub: 0 } },
          genres: [],
          episodes: { sub: episodes, dub: [] },
        },
      });
    }

    if (action === 'servers') {
      const episodeId = String(req.query.episodeId || '');
      if (!episodeId) return res.status(400).json({ success: false, error: 'Missing episodeId' });
      return res.json({
        success: true,
        data: {
          episodeId,
          episodeNo: 0,
          sub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          dub: [{ serverId: 1, serverName: 'nyanime-orchestrator' }],
          raw: [],
        },
      });
    }

    if (action === 'sources') {
      const episodeId = String(req.query.episodeId || '');
      if (!episodeId) return res.status(400).json({ success: false, error: 'Missing episodeId' });
      const category = req.query.category === 'dub' ? 'dub' : 'sub';
      const [rawId, epPart] = episodeId.split('::');
      const epNum = parseInt(String(epPart || '1').replace(/^ep-/, ''), 10) || 1;
      if (!isPositiveIntString(rawId)) return res.status(400).json({ success: false, error: 'Invalid episodeId' });

      const meta = await resolveAnimeMetadata(rawId);
      const sources = await resolveAllProviders({ ...meta, episodeNumber: epNum, audioKind: category });
      if (!sources.length) return res.status(404).json({ success: false, error: 'No streaming sources found' });

      return res.json({
        success: true,
        data: {
          headers: {},
          sources: sources.map((s) => ({ url: s.url, quality: s.quality, isM3U8: Boolean(s.isM3U8) })),
          tracks: sources[0]?.tracks || [],
          subtitles: sources[0]?.tracks || [],
        },
      });
    }

    return res.status(400).json({ success: false, error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('[aniwatch] Adapter error:', err.message);
    const isProd = process.env.NODE_ENV === 'production';
    return res.status(500).json({ success: false, error: isProd ? 'Internal server error' : (err.message || 'Internal error') });
  }
});


// Negative cache for unreachable stream hosts (TTL: 5 minutes)
const deadHosts = new Map();
const DEAD_HOST_TTL = 5 * 60 * 1000;

// Stream proxy for video content - handles M3U8 and video segments
// Uses Node.js http/https modules directly (NOT fetch/undici) to avoid
// automatic Sec-Fetch-* headers that CDN WAFs flag as bot traffic.
app.get('/stream', async (req, res) => {

  if (req.query.probe !== undefined) {
    res.set('Access-Control-Allow-Origin', '*');
    return res.status(204).end();
  }

  const targetUrl = req.query.url;
  const headersParam = req.query.h;
  
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }
  
  let target;
  try {
    target = await assertSafeExternalUrl(targetUrl);
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json({ error: err.message || 'Invalid url parameter' });
  }
  
  // Fail fast if upstream host is marked dead
  const deadTime = deadHosts.get(target.hostname);
  if (deadTime && Date.now() - deadTime < DEAD_HOST_TTL) {
    console.warn(`[stream-proxy] Rejecting request for dead host: ${target.hostname}`);
    return res.status(503).json({ error: 'Upstream Unreachable', reason: 'CACHED_DEAD_HOST' });
  }
  
  // Parse custom headers if provided (base64 encoded JSON)
  let customHeaders = {};
  if (headersParam && typeof headersParam === 'string') {
    try {
      const decoded = Buffer.from(headersParam, 'base64').toString('utf-8');
      customHeaders = JSON.parse(decoded);
    } catch {
      // Ignore parsing errors
    }
  }
  const safeCustomHeaders = sanitizeProxyHeaders(customHeaders);
  
  // Get the correct referer for this CDN
  const referer = getRefererForHost(
    target.hostname, 
    safeCustomHeaders.Referer
  );
  
   // Build upstream request — keep headers minimal and browser-like.
   // IMPORTANT: Do NOT include Sec-Fetch-* headers — they flag the request as bot.
   // Do NOT include sec-ch-ua headers — they are Client Hints sent ONLY by real
   // browsers; sending them from a datacenter IP is a strong WAF bot signal.
   // We are keeping only User-Agent and Referer to match the working direct curl request.
   const upstreamHeaders = {
     'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
     'Referer': referer,
   };

  
  // Merge allowlisted custom headers (they take priority)
  Object.entries(safeCustomHeaders).forEach(([key, value]) => {
    if (key.toLowerCase() !== 'referer') {
      upstreamHeaders[key] = value;
    }
  });
  
  // Forward Range header for partial content requests
  if (req.headers.range) {
    upstreamHeaders['Range'] = req.headers.range;
  }
  
  console.log(`[stream-proxy] Fetching: ${targetUrl.substring(0, 80)}... with Referer: ${referer}`);
  
  // Determine request type
  const pathname = target.pathname.toLowerCase();
  const isM3U8File = pathname.endsWith('.m3u8');
  const isVideoSegment = pathname.endsWith('.ts') || pathname.endsWith('.jpg') || 
                         pathname.endsWith('.jpeg') || pathname.endsWith('.mp4') || 
                         pathname.endsWith('.m4s') || pathname.endsWith('.key') ||
                         pathname.endsWith('.vtt') || pathname.endsWith('.srt') ||
                         pathname.endsWith('.html');

  // Referer candidates for retries
  const refererCandidates = [
    'https://megacloud.blog/',
    'https://megacloud.tv/',
    'https://hianime.to/',
    'https://aniwatch.to/',
    `${target.protocol}//${target.host}/`,
  ];

  // Track which headers ultimately worked (for M3U8 URL rewriting)
  let workingReferer = referer;
  // For M3U8: if we read the text during retry validation, cache it here
  let cachedM3U8Text = null;
  
  try {
    let response = await proxyRequest(target.toString(), upstreamHeaders);

     // ── Streamlined retry logic ──
     // Previous version tried 10+ retries with 30-40s total delay, causing client timeouts.
     // New approach: 3 quick referer retries + 1 delayed retry for rate-limiting.
     // Total worst-case: ~5s instead of ~40s. Let HLS.js handle its own retry strategy.
     const needsRetry = !response.ok || 
       (response.contentType.toLowerCase().includes('text/html') && !pathname.endsWith('.html'));

     if (needsRetry) {
       const initialStatus = response.status;
       console.warn(`[stream-proxy] Initial request failed/blocked: ${initialStatus} ${response.contentType.substring(0, 30)} for ${pathname.substring(0, 60)}`);
       response.stream.resume(); // drain failed response

       // If we still need to retry
       if (!response.ok || 
           (response.contentType.toLowerCase().includes('text/html') && !pathname.endsWith('.html'))) {
         
         // Quick referer retries (300ms between each — fast enough to stay responsive)
         const maxRefRetries = isM3U8File ? 3 : 2;
         for (let ri = 0; ri < Math.min(refererCandidates.length, maxRefRetries); ri++) {
           if (ri > 0) await new Promise(r => setTimeout(r, 300));
           const ref = refererCandidates[ri];
           try {
             const retryResp = await proxyRequest(target.toString(), { ...upstreamHeaders, 'Referer': ref });
             
             if (retryResp.ok) {
               if (isM3U8File) {
                 const text = (cachedM3U8Text || await bufferStream(retryResp.stream)).toString('utf-8');
                 const trimmed = text.replace(/^\uFEFF/, '').trim();
                 if (trimmed.startsWith('#EXTM3U')) {

                   response = retryResp;
                   cachedM3U8Text = text;
                   workingReferer = ref;
                   console.log(`[stream-proxy] Referer retry ${ri+1} succeeded with ${ref}`);
                   break;
                 }
               } else if (!retryResp.contentType.toLowerCase().includes('text/html')) {
                 response = retryResp;
                 workingReferer = ref;
                 console.log(`[stream-proxy] Segment retry ${ri+1} succeeded with ${ref}`);
                 break;
               } else {
                 retryResp.stream.resume();
               }
             } else {
               retryResp.stream.resume();
             }
           } catch { /* ignore individual retry errors */ }
         }
         
         // Single delayed retry for CDN rate-limiting (400/403/429) on M3U8 only.
         // MegaCloud CDN blocks datacenter IPs temporarily — a 2s wait often clears it.
         const isRateLimited = initialStatus === 400 || initialStatus === 403 || initialStatus === 429;
         if (!response.ok && isM3U8File && isRateLimited) {
           console.log(`[stream-proxy] CDN rate-limiting (${initialStatus}), waiting 2s for delayed retry...`);
           await new Promise(r => setTimeout(r, 2000));
           try {
             const delayedResp = await proxyRequest(target.toString(), {
               ...upstreamHeaders,
               'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
               'Referer': 'https://megacloud.blog/',
             });
             if (delayedResp.ok) {
               const text = await bufferStream(delayedResp.stream);
               const trimmed = text.toString('utf-8').replace(/^\uFEFF/, '').trim();
               if (trimmed.startsWith('#EXTM3U')) {
                 response = delayedResp;
                 cachedM3U8Text = text;
                 workingReferer = 'https://megacloud.blog/';
                 console.log(`[stream-proxy] Delayed retry succeeded after 2s`);
               }
             } else {
               delayedResp.stream.resume();
             }
           } catch { /* ignore */ }
         }
         
         // One delayed retry for segments on rate-limit too
         if (!response.ok && isVideoSegment && (initialStatus === 400 || initialStatus === 403 || initialStatus === 429)) {
           console.log(`[stream-proxy] Segment rate-limited (${initialStatus}), waiting 1s...`);
           await new Promise(r => setTimeout(r, 1000));
           try {
             const segResp = await proxyRequest(target.toString(), upstreamHeaders);
             if (segResp.ok && !segResp.contentType.toLowerCase().includes('text/html')) {
               response = segResp;
               console.log(`[stream-proxy] Segment delayed retry succeeded`);
             } else {
               segResp.stream.resume();
             }
           } catch { /* ignore */ }
         }
       }
    }
    
    if (!response.ok) {
      const isCdnBlock = response.status === 403 || response.status === 429;
      console.error(`[stream-proxy] All retries failed. Final: ${response.status} ${response.statusText}${isCdnBlock ? ' (CDN IP block detected)' : ''}`);
      
      if (isVideoSegment && (response.status === 403 || response.status === 429 || response.status >= 500)) {
        return res.status(503).json({ error: 'Upstream CDN failure normalized to 503' });
      }
      
      return res.status(response.status).json({ 
        error: `Upstream error: ${response.statusText}`,
        status: response.status,
        cdnBlocked: isCdnBlock,  // Frontend uses this to fast-track to embed fallback
      });
    }
    
    const contentType = response.contentType || '';
    
    // Strict HTML rejection for ALL media proxy requests (except disguised .html TS segments starting with 0x47)
    if (contentType.toLowerCase().includes('text/html') || contentType.toLowerCase().includes('application/xhtml+xml')) {
      let isDisguisedTs = false;
      if (pathname.endsWith('.html')) {
        try {
          isDisguisedTs = await new Promise((resolve) => {
            const onData = (chunk) => {
              response.stream.removeListener('data', onData);
              response.stream.removeListener('error', onErr);
              response.stream.pause();
              response.stream.unshift(chunk);
              const isTs = chunk[0] === 0x47;
              const isPngWrapped = chunk.length >= 4 && chunk[0] === 0x89 && chunk[1] === 0x50 && chunk[2] === 0x4e && chunk[3] === 0x47;
              resolve(isTs || isPngWrapped);
            };
            const onErr = () => {
              response.stream.removeListener('data', onData);
              response.stream.removeListener('error', onErr);
              resolve(false);
            };
            response.stream.on('data', onData);
            response.stream.on('error', onErr);
          });
        } catch {
          isDisguisedTs = false;
        }
      }
      if (!isDisguisedTs) {
        response.stream.resume(); // drain
        console.warn(`[stream-proxy] Rejected HTML response upstream: ${target.pathname} (contentType: ${contentType})`);
        return res.status(502).json({ error: 'Upstream returned HTML instead of media' });
      }
    }
    
    const isM3U8 = contentType.toLowerCase().includes('mpegurl') || 
                   contentType.toLowerCase().includes('x-mpegurl') ||
                   isM3U8File;
    
    // Set CORS headers
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Allow-Headers', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    
    // For non-M3U8 content (video segments), pipe directly
    if (!isM3U8) {
      if (pathname.endsWith('.ts')) {
        const validateTS = () => {
          return new Promise((resolve, reject) => {
            const onData = (chunk) => {
              response.stream.removeListener('data', onData);
              response.stream.removeListener('error', onError);
              response.stream.pause();
              response.stream.unshift(chunk);
              const isTs = chunk[0] === 0x47;
              const isPngWrapped = chunk.length >= 4 && chunk[0] === 0x89 && chunk[1] === 0x50 && chunk[2] === 0x4e && chunk[3] === 0x47;
              resolve(isTs || isPngWrapped);
            };
            const onError = (err) => {
              response.stream.removeListener('data', onData);
              response.stream.removeListener('error', onError);
              reject(err);
            };
            response.stream.on('data', onData);
            response.stream.on('error', onError);
          });
        };

        try {
          const isValid = await validateTS();
          if (!isValid) {
            console.warn(`[stream-proxy] Invalid MPEG-TS sync byte for ${pathname}. Aborting.`);
            response.stream.destroy();
            return res.status(502).json({ error: 'Invalid MPEG-TS sync byte' });
          }
        } catch (err) {
          console.error('[stream-proxy] Error reading TS chunk:', err);
          return res.status(502).json({ error: 'Error reading segment data' });
        }
      }
      const inferDirectMediaType = (upstreamContentType, pathnameValue) => {
        const ct = String(upstreamContentType || '').toLowerCase();
        const lowerPath = String(pathnameValue || '').toLowerCase();
        const isUnknownBinary = !ct || ct.includes('application/octet-stream');
        const looksLikeDirectVideoPath = /\/media\d*\/videos\//.test(lowerPath) || /\/videos\//.test(lowerPath);

        if (!isUnknownBinary) return upstreamContentType;
        if (lowerPath.endsWith('.vtt')) return 'text/vtt';
        if (lowerPath.endsWith('.srt')) return 'text/plain';
        if (lowerPath.endsWith('.webm')) return 'video/webm';
        if (lowerPath.endsWith('.m4v')) return 'video/mp4';
        if (lowerPath.endsWith('.mp4')) return 'video/mp4';
        if (looksLikeDirectVideoPath) return 'video/mp4';
        return upstreamContentType;
      };

      // Copy relevant headers
      ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(h => {
        const val = response.getHeader(h);
        if (val) res.set(h, val);
      });

      // Some direct movie URLs are served as application/octet-stream; set a
      // playable media type when the path clearly looks like a video endpoint.
      const normalizedCt = inferDirectMediaType(response.getHeader('content-type'), target.pathname);
      if (normalizedCt) {
        res.set('Content-Type', normalizedCt);
      }
      
      res.set('Cache-Control', 'public, max-age=3600');
      res.status(response.status);
      
      if (target.pathname.toLowerCase().endsWith('.srt')) {
        res.set('Content-Type', 'text/vtt');
        try {
          const srtBuffer = await bufferStream(response.stream);
          let srtText = srtBuffer.toString('utf-8');
          // Convert SRT timestamps (00:00:00,000) to VTT (00:00:00.000)
          srtText = 'WEBVTT\n\n' + srtText.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
          return res.send(srtText);
        } catch(err) {
          console.error('[stream-proxy] Error converting SRT to VTT:', err);
          return res.status(500).end();
        }
      }
      
      // Pipe the upstream response directly to Express response
      response.stream.pipe(res);
      response.stream.on('error', (err) => {
        console.error('[stream-proxy] Stream error:', err);
        res.end();
      });
      return;
    }
    
    // For M3U8 playlists, read and rewrite URLs
    const text = cachedM3U8Text || await bufferStream(response.stream);
    const textStr = text.toString('utf-8');
    
    // Validate M3U8 content — handle BOM and leading whitespace
    const trimmedM3U8 = textStr.replace(/^\uFEFF/, '').trim();
    if (!trimmedM3U8.startsWith('#EXTM3U') && !trimmedM3U8.includes('#EXT')) {
      console.warn('[stream-proxy] M3U8 validation failed — content does not look like a playlist');
      res.set('Content-Type', contentType || 'text/plain');
      return res.send(textStr);
    }
    
    // Rewrite URLs in M3U8 playlist to go through our proxy (root-relative to avoid Host header injection)
    const baseUrl = new URL('.', target.toString()).toString();
    const proxyBase = '/stream?';
    const propagatedHeaders = { ...safeCustomHeaders, Referer: workingReferer };
    const headersB64 = Buffer.from(JSON.stringify(propagatedHeaders)).toString('base64');
    
    // First pass: rewrite URI="..." inside tag lines (#EXT-X-KEY, #EXT-X-MAP, etc.)
    const firstPass = textStr.replace(/URI="([^"]+)"/g, (_match, uri) => {
      try {
        let absoluteUrl;
        if (uri.startsWith('http://') || uri.startsWith('https://')) {
          absoluteUrl = uri;
        } else if (uri.startsWith('/')) {
          absoluteUrl = `${target.origin}${uri}`;
        } else {
          absoluteUrl = `${baseUrl}${uri}`;
        }
        return `URI="${proxyBase}url=${encodeURIComponent(absoluteUrl)}&h=${headersB64}"`;
      } catch {
        return `URI="${uri}"`;
      }
    });
    
    // Second pass: rewrite bare URL lines (segment/variant playlist references)
    const rewritten = firstPass.split('\n').map(line => {
      const trimmed = line.trim();
      
      // Skip comments/tags and empty lines
      if (!trimmed || trimmed.startsWith('#')) {
        return line;
      }
      
      // Handle relative and absolute URLs
      let absoluteUrl;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        absoluteUrl = trimmed;
      } else if (trimmed.startsWith('/')) {
        absoluteUrl = `${target.origin}${trimmed}`;
      } else {
        absoluteUrl = `${baseUrl}${trimmed}`;
      }
      
      return `${proxyBase}url=${encodeURIComponent(absoluteUrl)}&h=${headersB64}`;
    }).join('\n');
    
    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Cache-Control', 'no-cache');
    res.send(rewritten);
    
  } catch (error) {
    console.error('[stream-proxy] Fetch error:', error);
    if (error.statusCode === 403 || error.statusCode === 400) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    const code = error.code || '';
    const msg = error.message || '';
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN' || msg === 'Request timeout') {
      const hostname = target.hostname;
      console.warn(`[stream-proxy] Upstream host ${hostname} is dead. Marking as failed.`);
      deadHosts.set(hostname, Date.now());
      return res.status(503).json({ error: 'Upstream Unreachable', reason: code || 'TIMEOUT' });
    }
    res.status(500).json({ error: 'Failed to fetch stream' });
  }
});

/* CLI sync API */

// Initialize Firebase Admin SDK (only once)
let firebaseAdminInitialized = false;
function initFirebaseAdmin() {
  if (firebaseAdminInitialized) return;
  
  try {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (serviceAccountJson) {
      const serviceAccount = JSON.parse(serviceAccountJson);
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
      });
      console.log('[firebase-admin] Initialized with service account');
    } else {
      console.warn('[firebase-admin] No FIREBASE_SERVICE_ACCOUNT env var found');
      return;
    }
    firebaseAdminInitialized = true;
  } catch (error) {
    console.error('[firebase-admin] Failed to initialize:', error.message);
  }
}

// Initialize on module load
initFirebaseAdmin();

// Get Firestore instance
const getDb = () => {
  if (!firebaseAdminInitialized) {
    throw new Error('Firebase Admin not initialized - check FIREBASE_SERVICE_ACCOUNT env var');
  }
  return admin.firestore();
};

/**
 * Sync watch progress from ny-cli
 * POST /api/cli/sync-watch
 * Headers: X-Firebase-UID (required)
 * Body: { animeSlug, animeTitle, episodeNum, malId (optional) }
 * 
 * Stores in the SAME history field as the website uses
 */
async function resolveCliFirebaseUid(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (!idToken) return null;
    const decoded = await admin.auth().verifyIdToken(idToken);
    return decoded.uid;
  }
  const rawUid = req.headers['x-firebase-uid'];
  if (typeof rawUid !== 'string') return null;
  const trimmed = rawUid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

const CLI_ANILIST_CACHE = new Map();

async function queryAniListSingle(query, variables) {
  const cacheKey = `${query.slice(0, 40)}:${JSON.stringify(variables)}`;
  const cached = CLI_ANILIST_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < 60 * 60 * 1000) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    CLI_ANILIST_CACHE.set(cacheKey, { data: json?.data || null, ts: Date.now() });
    return json?.data || null;
  } catch {
    return null;
  }
}

async function resolveCliAnimeMetadata({ animeSlug, animeTitle, providedMalId }) {
  let malId = parseInt(providedMalId, 10) || 0;
  if (!Number.isSafeInteger(malId) || malId < 0) malId = 0;

  let resolvedSlug = typeof animeSlug === 'string' ? animeSlug.trim() : '';
  let resolvedTitle = typeof animeTitle === 'string' ? animeTitle.trim() : '';

  if (malId > 0) {
    const meta = await resolveAnimeMetadata(malId, { malId, titleEn: resolvedTitle }).catch(() => null);
    if (!resolvedSlug) {
      resolvedSlug = meta?.anilistId ? `anilist::${meta.anilistId}` : `mal::${malId}`;
    }
    if (!resolvedTitle) {
      resolvedTitle = meta?.titles?.english || meta?.titles?.romaji || '';
    }
    return { malId, animeSlug: resolvedSlug, animeTitle: resolvedTitle };
  }

  const anilistMatch = resolvedSlug.match(/^anilist::(\d+)$/i) || resolvedSlug.match(/^(\d+)$/);
  if (anilistMatch) {
    const anilistId = parseInt(anilistMatch[1], 10);
    if (anilistId > 0) {
      const data = await queryAniListSingle(
        'query ($id: Int) { Media(id: $id, type: ANIME) { id idMal title { english romaji } } }',
        { id: anilistId }
      );
      const media = data?.Media;
      if (media?.idMal) {
        return {
          malId: media.idMal,
          animeSlug: `anilist::${media.id || anilistId}`,
          animeTitle: resolvedTitle || media.title?.english || media.title?.romaji || '',
        };
      }
    }
  }

  const malMatch = resolvedSlug.match(/^mal::(\d+)$/i);
  if (malMatch) {
    const parsedMal = parseInt(malMatch[1], 10);
    if (parsedMal > 0) {
      return { malId: parsedMal, animeSlug: `mal::${parsedMal}`, animeTitle: resolvedTitle };
    }
  }

  if (resolvedTitle) {
    const data = await queryAniListSingle(
      'query ($q: String) { Page(perPage: 1) { media(search: $q, type: ANIME, sort: SEARCH_MATCH) { id idMal title { english romaji } } } }',
      { q: resolvedTitle }
    );
    const media = data?.Page?.media?.[0];
    if (media?.idMal) {
      return {
        malId: media.idMal,
        animeSlug: resolvedSlug || (media.id ? `anilist::${media.id}` : `mal::${media.idMal}`),
        animeTitle: resolvedTitle || media.title?.english || media.title?.romaji || '',
      };
    }
  }

  return { malId: 0, animeSlug: resolvedSlug, animeTitle: resolvedTitle };
}

async function ensureCliUserDoc(db, firebaseUid) {
  const userRef = db.collection('users').doc(firebaseUid);
  const userDoc = await userRef.get();
  if (userDoc.exists) {
    return { userRef, userDoc };
  }

  // CLI FirebaseUI sign-ins can create a Firebase Auth user before the web app ever creates users/{uid}.
  const authRecord = await admin.auth().getUser(firebaseUid);
  const fallbackName = authRecord.displayName || authRecord.email?.split('@')[0] || 'AnimeFan';
  const initialDoc = {
    id: firebaseUid,
    username: fallbackName,
    email: authRecord.email || '',
    avatar: authRecord.photoURL || null,
    createdAt: new Date(),
    watchlist: [],
    history: [],
    favorites: [],
  };
  await userRef.set(initialDoc, { merge: true });
  return { userRef, userDoc: await userRef.get() };
}

app.get('/api/cli/me', async (req, res) => {
  try {
    let firebaseUid;
    try {
      firebaseUid = await resolveCliFirebaseUid(req);
    } catch {
      return res.status(401).json({ valid: false, error: 'Invalid authentication token' });
    }

    if (!firebaseUid) {
      return res.status(401).json({ valid: false, error: 'Missing or invalid authentication credentials' });
    }

    const db = getDb();
    let userDoc;
    try {
      ({ userDoc } = await ensureCliUserDoc(db, firebaseUid));
    } catch {
      return res.status(404).json({ valid: false, error: 'User not found' });
    }

    const data = userDoc.data() || {};
    return res.json({
      valid: true,
      uid: firebaseUid,
      username: data.username || data.displayName || data.email?.split('@')[0] || 'User',
      photoUrl: data.avatar || data.photoURL || null,
    });
  } catch (error) {
    console.error('[cli-me] Error:', error);
    return res.status(500).json({ valid: false, error: 'Internal server error' });
  }
});

async function handleCliSyncWatch(req, res) {
  try {
    let firebaseUid;
    try {
      firebaseUid = await resolveCliFirebaseUid(req);
    } catch {
      return res.status(401).json({ error: 'Invalid authentication token' });
    }

    if (!firebaseUid) {
      return res.status(401).json({ error: 'Missing or invalid authentication credentials' });
    }

    const {
      animeSlug,
      animeTitle,
      episodeNum,
      malId: providedMalId,
      anilistId: providedAnilistId,
      category,
      watchTime,
      duration,
      totalEpisodes,
      progress: providedProgress,
    } = req.body || {};

    const parsedAnilistId = parseInt(providedAnilistId, 10) || 0;
    const effectiveSlug = typeof animeSlug === 'string' && animeSlug.trim()
      ? animeSlug.trim()
      : parsedAnilistId > 0
      ? `anilist::${parsedAnilistId}`
      : (parseInt(providedMalId, 10) > 0 ? `mal::${parseInt(providedMalId, 10)}` : '');

    if (!effectiveSlug || typeof animeTitle !== 'string' || !animeTitle.trim()) {
      return res.status(400).json({ error: 'Missing required fields: animeSlug, animeTitle' });
    }
    if (effectiveSlug.length > 300 || animeTitle.length > 300) {
      return res.status(400).json({ error: 'Field length exceeds maximum allowed' });
    }

    const resolvedMeta = await resolveCliAnimeMetadata({
      animeSlug: effectiveSlug,
      animeTitle,
      providedMalId,
    });

    console.log(`[cli-sync] Syncing for user ${firebaseUid}: ${resolvedMeta.animeTitle} (${resolvedMeta.animeSlug}), ep=${episodeNum}, malId=${resolvedMeta.malId}`);

    const db = getDb();
    let userRef;
    let userDoc;
    try {
      ({ userRef, userDoc } = await ensureCliUserDoc(db, firebaseUid));
    } catch {
      return res.status(404).json({ error: 'User not found' });
    }

    const userData = userDoc.data() || {};
    let history = Array.isArray(userData.history) ? userData.history : [];

    const animeId = resolvedMeta.malId;
    const parsedEp = parseInt(episodeNum, 10);
    const episodeId = (Number.isSafeInteger(parsedEp) && parsedEp > 0) ? parsedEp : 1;
    const parsedWatchTime = Math.max(0, Math.floor(Number(watchTime) || 0));
    const parsedDuration = Math.max(0, Math.floor(Number(duration) || 0));
    const parsedTotalEps = Math.max(0, Math.floor(Number(totalEpisodes) || 0));
    const computedProgress = parsedDuration > 0
      ? Math.min(100, Math.round((parsedWatchTime / parsedDuration) * 100))
      : Math.max(0, Math.min(100, Math.round(Number(providedProgress) || 0)));

    const existingIndex = history.findIndex((item) => {
      if (animeId > 0 && Number(item.animeId) === animeId) return true;
      return resolvedMeta.animeSlug && item.animeSlug === resolvedMeta.animeSlug;
    });

    const now = new Date();
    const newEntry = {
      animeId,
      episodeId,
      progress: computedProgress,
      timestamp: parsedWatchTime,
      watchTime: parsedWatchTime,
      duration: parsedDuration,
      totalEpisodes: parsedTotalEps,
      category: category === 'dub' ? 'dub' : 'sub',
      lastWatched: now,
      animeSlug: resolvedMeta.animeSlug,
      animeTitle: resolvedMeta.animeTitle,
    };

    if (existingIndex >= 0) {
      const existing = history[existingIndex];
      history.splice(existingIndex, 1);
      history.unshift({ ...existing, ...newEntry });
    } else {
      history.unshift(newEntry);
    }

    const TOMBSTONE_MAX = 100;
    const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const incomingSlug = String(resolvedMeta.animeSlug || '').toLowerCase();
    const anilistSlugNum = Number((incomingSlug.match(/^anilist::(\d+)$/) || [])[1]) || 0;
    const nextTombstones = (Array.isArray(userData.historyTombstones) ? userData.historyTombstones : [])
      .filter((t) => {
        if (!t || typeof t !== 'object') return false;
        const dAt = Number(t.deletedAt) || 0;
        if (!dAt || dAt < nowMs - TOMBSTONE_TTL_MS) return false;
        const tSlug = String(t.animeSlug || '').toLowerCase();
        const matches =
          (incomingSlug && tSlug === incomingSlug) ||
          (anilistSlugNum > 0 && (Number(t.anilistId) === anilistSlugNum || Number(t.animeId) === anilistSlugNum)) ||
          (animeId > 0 && (Number(t.malId) === animeId || Number(t.animeId) === animeId));
        return !(matches && nowMs > dAt);
      })
      .sort((a, b) => Number(b.deletedAt) - Number(a.deletedAt))
      .slice(0, TOMBSTONE_MAX);

    history = history.slice(0, 100);
    await userRef.update({ history, historyTombstones: nextTombstones });

    console.log(`[cli-sync] Successfully synced: ${resolvedMeta.animeTitle} ep ${episodeId} (malId: ${animeId})`);
    return res.json({
      success: true,
      message: 'Watch history synced',
      ...(anilistSlugNum > 0 ? { anilistId: anilistSlugNum } : {}),
      malId: animeId,
      animeSlug: resolvedMeta.animeSlug,
    });
  } catch (error) {
    console.error('[cli-sync] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

app.post('/api/cli/sync-watch', handleCliSyncWatch);
app.post('/api/cli/history', handleCliSyncWatch);

/* Server-side torrent streaming (WebTorrent over native TCP) */

// Normalize magnet link to infohash for consistent lookups
function getInfoHash(magnet) {
  const match = magnet.match(/btih:([a-zA-Z0-9]{32,40})/);
  if (!match) return null;
  let hash = match[1].toLowerCase();
  
  // If it's Base32 (32 chars), convert to Hex (40 chars)
  if (hash.length === 32) {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
    let bits = '';
    for (let i = 0; i < hash.length; i++) {
      const val = alphabet.indexOf(hash[i]);
      if (val === -1) return hash; // Fallback
      bits += val.toString(2).padStart(5, '0');
    }
    let hex = '';
    for (let i = 0; i + 4 <= bits.length; i += 4) {
      hex += parseInt(bits.substr(i, 4), 2).toString(16);
    }
    return hex.substr(0, 40);
  }
  
  return hash;
}

// Load trackers — use the browser-safe flat list (HTTP/HTTPS/WSS only, no UDP)
// UDP is blocked on Render's free tier and provides zero benefit server-side anyway.
const FALLBACK_TRACKERS = [
  // WSS — highest priority for peer discovery speed
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.btorrent.xyz",
  "wss://tracker.webtorrent.dev",
  // HTTPS — anime-specific, reliable
  "https://tr.nyacat.pw:443/announce",
  "https://t.213891.xyz:443/announce",
  "https://1337.abcvg.info/announce",
  "https://tracker.gbitt.info/announce",
  "https://tracker.qu.ax/announce",
  "https://tracker.lilithraws.org/announce",
  "https://tracker.imgoingto.icu/announce",
  "https://trackers.run/announce",
  "https://tracker.bitsearch.to/announce",
  "https://tracker.ccp.ovh/announce",
  "https://tracker.foreverpirates.co:443/announce",
  "https://tracker.babico.name.tr:443/announce",
  // HTTP — anime-specialized
  "http://nyaa.tracker.wf:7777/announce",
  "http://sukebei.tracker.wf:8888/announce",
  "http://open.acgnxtracker.com/announce",
  "http://t.acg.rip:6699/announce",
  "http://1337.abcvg.info:80/announce",
  "http://bt1.archive.org:6969/announce",
  "http://bt2.archive.org:6969/announce",
  "http://tracker.gbitt.info/announce",
  "http://tracker.bt4g.com:2095/announce",
  "http://tracker.openbittorrent.com:80/announce",
  "http://tracker.anirena.com:80/announce",
  "http://open.tracker.cl:1337/announce",
  "http://tracker1.bt.moack.co.kr:80/announce",
  "http://tracker.acgnx.se/announce",
  "http://share.camoe.cn:8080/announce",
  "http://104.143.10.186:8000/announce",
];

let trackers = FALLBACK_TRACKERS;

try {
  const trackersData = JSON.parse(fs.readFileSync(path.join(__dirname, 'trackers.json'), 'utf8'));
  // Use all trackers (including UDP) since we are running server-side
  const allTrackersList = trackersData?.flat_list?.all || trackersData?.flat_list?.webtorrent_browser_only;
  if (Array.isArray(allTrackersList) && allTrackersList.length > 0) {
    trackers = [...new Set([...allTrackersList])];
    console.log(`[torrent] Loaded ${trackers.length} trackers from trackers.json (flat_list.all)`);
  } else {
    console.warn('[torrent] Trackers not found in trackers.json, using hardcoded fallback list');
  }
} catch (err) {
  console.warn('[torrent] Failed to load trackers.json, using hardcoded fallback list:', err.message);
}



const isOnRender = Boolean(process.env.RENDER_EXTERNAL_URL);
const torrentClient = new WebTorrentClass({
  maxConns: isOnRender ? 20 : 150,
  dht: !isOnRender,
  lsd: !isOnRender,
  utp: !isOnRender,
});
// Prevent MaxListenersExceededWarning — torrent streams add multiple listeners per torrent
torrentClient.setMaxListeners(45);

// Map to track torrents currently being added (metadata fetch phase)
const pendingTorrents = new Map();

// Track last access time for torrents to prevent memory leaks on Render
const torrentLastUsed = new Map();

// ── TORRENT CAP ──────────────────────────────────────────────────────────────
// Hard-limit concurrent torrents to 3 on Render's 512 MB free tier.
// Each torrent in metadata-wait can consume 100–200 MB alone.
const MAX_CONCURRENT_TORRENTS = 3;

function evictLruTorrentIfNeeded() {
  const activeTorrents = torrentClient.torrents;
  if (activeTorrents.length < MAX_CONCURRENT_TORRENTS) return;

  // Find the least-recently-used torrent
  let lruHash = null;
  let lruTime = Infinity;
  for (const [hash, time] of torrentLastUsed.entries()) {
    if (time < lruTime) {
      lruTime = time;
      lruHash = hash;
    }
  }

  if (lruHash) {
    const lruTorrent = torrentClient.get(lruHash);
    if (lruTorrent) {
      console.log(`[torrent] Cap reached (${activeTorrents.length}). Evicting LRU: ${lruTorrent.name || lruHash}`);
      lruTorrent.destroy();
      torrentLastUsed.delete(lruHash);
    }
  }
}

// ── MEMORY GUARD ─────────────────────────────────────────────────────────────
// Check RSS every 60s. If over 400 MB, destroy idle torrents.
// If over 450 MB, refuse new torrent adds until memory recedes.
const RSS_WARN_MB = 400;
const RSS_BLOCK_MB = 450; // Lowered from 800 — match actual Render hosting memory ceiling

function getRssMb() {
  return process.memoryUsage().rss / (1024 * 1024);
}

function releaseIdleTorrents() {
  const now = Date.now();
  const idleThreshold = 5 * 60 * 1000; // 5 minutes idle
  torrentClient.torrents.forEach(torrent => {
    const lastUsed = torrentLastUsed.get(torrent.infoHash) || 0;
    if (now - lastUsed > idleThreshold) {
      console.log(`[torrent] Memory pressure: evicting idle torrent ${torrent.name || torrent.infoHash}`);
      torrent.destroy();
      torrentLastUsed.delete(torrent.infoHash);
    }
  });
}

setInterval(() => {
  const rssMb = getRssMb();
  if (rssMb > RSS_WARN_MB) {
    console.warn(`[memory] RSS ${rssMb.toFixed(0)} MB — releasing idle torrents`);
    releaseIdleTorrents();
  }
}, 60_000);

// ── CIRCUIT BREAKER ───────────────────────────────────────────────────────────
// Track consecutive upstream API failures. After 3 failures, skip for 5 min.
const circuitBreakers = new Map(); // provider → { failures, openUntil }

function isCircuitOpen(provider) {
  const cb = circuitBreakers.get(provider);
  if (!cb) return false;
  if (cb.openUntil && Date.now() < cb.openUntil) return true;
  if (cb.openUntil && Date.now() >= cb.openUntil) {
    // Reset after cooldown
    circuitBreakers.set(provider, { failures: 0, openUntil: null });
    return false;
  }
  return false;
}

function recordApiSuccess(provider) {
  circuitBreakers.set(provider, { failures: 0, openUntil: null });
}

function recordApiFailure(provider) {
  const cb = circuitBreakers.get(provider) || { failures: 0, openUntil: null };
  cb.failures = (cb.failures || 0) + 1;
  if (cb.failures >= 3) {
    cb.openUntil = Date.now() + 5 * 60 * 1000; // Trip for 5 minutes
    console.warn(`[circuit-breaker] ${provider} tripped after ${cb.failures} failures. Pausing for 5 min.`);
  }
  circuitBreakers.set(provider, cb);
}

// Cleanup idle torrents every 10 minutes (was 30min/1hr — too slow for Render)
setInterval(() => {
  const now = Date.now();
  const idleTimeout = 20 * 60 * 1000; // 20 minutes idle = evict
  torrentClient.torrents.forEach(torrent => {
    const lastUsed = torrentLastUsed.get(torrent.infoHash) || 0;
    if (now - lastUsed > idleTimeout) {
      console.log(`[torrent] Auto-removing idle torrent: ${torrent.name || torrent.infoHash}`);
      torrent.destroy();
      torrentLastUsed.delete(torrent.infoHash);
    }
  });
}, 10 * 60 * 1000);

// Global error handler for WebTorrent
torrentClient.on('error', (err) => {
  console.error('[torrent] Global Client Error:', err.message);
});

/**
 * Endpoint for streaming video files directly from a torrent magnet link.
 */
app.get('/api/torrent-stream', async (req, res) => {
  const { magnet, episode, torrentFile } = req.query;
  
  let clientDisconnected = false;
  req.on('close', () => {
    clientDisconnected = true;
    console.log('[torrent] Client disconnected, stopping stream logic');
  });

  if (!magnet && !torrentFile) return res.status(400).json({ error: 'Missing magnet or torrentFile parameter' });
  if (magnet && !String(magnet).startsWith('magnet:?')) {
    return res.status(400).json({ error: 'Invalid magnet URI' });
  }
  if (torrentFile) {
    try {
      await assertSafeExternalUrl(String(torrentFile));
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message || 'Invalid torrentFile URL' });
    }
  }
  if (clientDisconnected) return;


  try {
    let torrent;
    
    // 1. Resolve source and check for existing torrent
    const magnetStr = magnet ? String(magnet) : null;
    const infoHash = magnetStr ? getInfoHash(magnetStr) : null;

    if (infoHash) {
      const existing = torrentClient.get(infoHash);
      if (existing && (typeof existing.on === 'function' || typeof existing.once === 'function')) {
        torrent = existing;
        torrentLastUsed.set(torrent.infoHash, Date.now()); // Update access time
        console.log(`[torrent] Reusing existing valid torrent: ${torrent.name || infoHash}`);
      } else if (existing) {
        console.warn(`[torrent] Found existing object for ${infoHash} but it's invalid. Ignoring.`);
      }
    }



    // 2. Add if not found
    if (!torrent) {
      // Check if this torrent is already being added by another request
      if (infoHash && pendingTorrents.has(infoHash)) {
        console.log(`[torrent] Request for ${infoHash} is already pending. Waiting...`);
        torrent = await pendingTorrents.get(infoHash);
      } else {
        const addPromise = (async () => {
          // Memory guard — refuse new adds if RSS is critically high
          const rssMb = getRssMb();
          if (rssMb > RSS_BLOCK_MB) {
            releaseIdleTorrents();
            const rssAfter = getRssMb();
            if (rssAfter > RSS_BLOCK_MB) {
              throw new Error(`Server memory critically high (${rssAfter.toFixed(0)} MB). Try again in a moment.`);
            }
          }
          // Evict the LRU torrent if at the concurrent cap
          evictLruTorrentIfNeeded();

          console.log(`[torrent] Torrent not found in client. Adding... (magnet: ${!!magnetStr}, file: ${!!torrentFile})`);
          
          const addTorrent = async (src, opts = {}) => {
            return new Promise((resolve, reject) => {
              try {
                const t = torrentClient.add(src, opts, (readyTorrent) => {
                  torrentLastUsed.set(readyTorrent.infoHash, Date.now());
                  resolve(readyTorrent);
                });

                if (!t) return reject(new Error('client.add returned nothing'));

                // Initialize last used
                if (t.infoHash) torrentLastUsed.set(t.infoHash, Date.now());

                // Increase metadata timeout for slow discoveries
                const metaTimeout = setTimeout(() => {
                  reject(new Error('Torrent metadata timeout'));
                }, 180000); // 180 seconds

                if (t.ready || t.metadata) {
                  clearTimeout(metaTimeout);
                  return resolve(t);
                }

                t.once('metadata', () => {
                  clearTimeout(metaTimeout);
                  resolve(t);
                });

                t.once('ready', () => {
                  clearTimeout(metaTimeout);
                  resolve(t);
                });

                t.once('error', (err) => {
                  clearTimeout(metaTimeout);
                  if (err.message.includes('duplicate')) {
                    resolve(torrentClient.get(infoHash));
                  } else {
                    reject(err);
                  }
                });
              } catch (err) {
                if (err.message.includes('duplicate')) {
                  resolve(torrentClient.get(infoHash));
                } else {
                  reject(err);
                }
              }
            });
          };

          try {
            let t;
            if (torrentFile) {
              try {
                const resFile = await fetch(String(torrentFile), { signal: AbortSignal.timeout(15000) });
                if (resFile.ok) {
                  const buffer = Buffer.from(await resFile.arrayBuffer());
                  t = await addTorrent(buffer);
                }
              } catch (e) {
                console.warn(`[torrent] File fetch failed, falling back to magnet: ${e.message}`);
              }
            }

            if (!t && magnetStr) {
              t = await addTorrent(magnetStr, { announce: trackers });
            }

            if (!t) throw new Error('Failed to initialize torrent source');
            return t;
          } catch (err) {
            console.error(`[torrent] Add flow failed: ${err.message}`);
            throw err;
          }
        })();

        if (infoHash) pendingTorrents.set(infoHash, addPromise);
        
        try {
          torrent = await addPromise;
          if (clientDisconnected) return res.end();
        } finally {
          if (infoHash) pendingTorrents.delete(infoHash);
        }
      }
    }




    if (!torrent || (typeof torrent.once !== 'function' && typeof torrent.on !== 'function')) {
      console.error('[torrent] CRITICAL: Still got invalid torrent object!', {
        type: typeof torrent,
        hasOnce: !!(torrent && torrent.once),
        hasOn: !!(torrent && torrent.on),
        keys: torrent ? Object.keys(torrent) : []
      });
      throw new Error('Failed to initialize valid torrent source');
    }

    console.log(`[torrent] Active torrent: ${torrent.name || 'loading...'} (${torrent.infoHash})`);





    // 3. Wait for metadata if not ready
    // 3. Wait for metadata if not ready and not already present
    if (!torrent.ready && !torrent.metadata) {
      console.log(`[torrent] Waiting for metadata. InfoHash: ${torrent.infoHash || 'unknown'}`);
      
      const peerLogger = setInterval(() => {
        if (torrent) {
          console.log(`[torrent] Still waiting for metadata... Peers: ${torrent.numPeers}, Progress: ${Math.round(torrent.progress * 100)}%`);
        }
      }, 10000);

      try {
        await new Promise((resolve, reject) => {
          const metaTimeout = setTimeout(() => {
            clearInterval(peerLogger);
            reject(new Error('Torrent metadata timeout'));
          }, 180000); // 180 seconds

          torrent.once('metadata', () => {
            clearInterval(peerLogger);
            clearTimeout(metaTimeout);
            console.log(`[torrent] Metadata received for: ${torrent.name}`);
            resolve();
          });

          torrent.once('error', (err) => {
            clearInterval(peerLogger);
            clearTimeout(metaTimeout);
            reject(err);
          });
        });
        if (clientDisconnected) return res.end();
      } catch (err) {
        clearInterval(peerLogger);
        throw err;
      }

    } else if (!torrent.ready && torrent.metadata) {
      console.log(`[torrent] Metadata already present for ${torrent.name || torrent.infoHash}. Skipping wait.`);
    }


    // Update last used timestamp for the reaper
    torrentLastUsed.set(torrent.infoHash, Date.now());

    // Find all video files
    const videoFiles = (torrent.files || []).filter(f => 
      f.name.endsWith('.mkv') || 
      f.name.endsWith('.mp4') || 
      f.name.endsWith('.webm') ||
      f.name.endsWith('.avi')
    );

    if (videoFiles.length === 0) {
      console.error(`[torrent] No video files in torrent: ${torrent.infoHash}`);
      return res.status(404).json({ error: 'No video files found in torrent' });
    }

    let file;
    if (episode) {
      const epNum = parseInt(episode, 10);
      if (Number.isInteger(epNum) && epNum > 0) {
        const ep2 = epNum.toString().padStart(2, '0');
        const ep3 = epNum.toString().padStart(3, '0');
        const epPattern = new RegExp(`(\\D|^)(0*${epNum})(\\D|$)`);
        
        // Try to find file matching episode number
        file = videoFiles.find(f => epPattern.test(f.name)) || 
               videoFiles.find(f => f.name.includes(ep2) || f.name.includes(ep3));
               
        if (file) {
          console.log(`[torrent] Selected file for episode ${episode}: ${file.name}`);
        }
      }
    }

    // Fallback to largest file
    if (!file) {
      file = videoFiles.reduce((prev, current) => 
        (prev.length > current.length) ? prev : current
      );
      console.log(`[torrent] Fallback to largest file: ${file.name}`);
    }

    // PEER WAIT — must happen before res.writeHead.
    // Once 206 headers are sent, we cannot send 503. If there are no peers at that point,
    // createReadStream stalls silently and the browser waits forever.
    // Render's TCP handshake to trackers is slower (~5–8s) so we allow 20s there.
    const isOnRender = Boolean(process.env.RENDER_EXTERNAL_URL);
    const peerWaitMs = isOnRender ? 20000 : 10000;
    if (torrent.numPeers === 0) {
      console.log(`[torrent] No peers for ${file.name}. Waiting up to ${peerWaitMs / 1000}s...`);
      const peerConnected = await new Promise((resolve) => {
        if (torrent.numPeers > 0) return resolve(true);
        const deadline = setTimeout(() => resolve(false), peerWaitMs);
        torrent.once('wire', () => {
          clearTimeout(deadline);
          resolve(true);
        });
      });
      if (!peerConnected) {
        console.log(`[torrent] No peers after ${peerWaitMs / 1000}s for "${file.name}". Returning 503.`);
        return res.status(503).json({ error: 'No peers available', reason: 'no-peers' });
      }
      const speed = torrent.downloadSpeed ? (torrent.downloadSpeed / 1024).toFixed(0) + ' KB/s' : 'unknown';
      console.log(`[torrent] Peer connected (${torrent.numPeers} peers, ${speed}). Starting stream.`);
    } else {
      console.log(`[torrent] Already has ${torrent.numPeers} peers. Starting stream immediately.`);
    }


    // ── Piece Selection and Prioritization ───────────────────────────
    if (torrent.pieces && torrent.pieces.length > 0) {
      // Deselect everything in the torrent to prevent downloading background files
      torrent.deselect(0, torrent.pieces.length - 1, false);
    }
    
    // Calculate piece range matching the chosen file
    const pieceLength = torrent.pieceLength;
    const startPiece = Math.floor(file.offset / pieceLength);
    const endPiece = Math.floor((file.offset + file.length - 1) / pieceLength);
    
    console.log(`[torrent] Prioritizing file "${file.name}" (pieces ${startPiece} to ${endPiece})`);
    torrent.select(startPiece, endPiece, 1);
    
    // Mark the first 5 pieces as critical for immediate download start
    const criticalEnd = Math.min(endPiece, startPiece + 5);
    torrent.critical(startPiece, criticalEnd);

    if (clientDisconnected) return res.end();


    const range = req.headers.range;
    const fileExt = file.name.split('.').pop()?.toLowerCase() || '';
    const needsTranscode = fileExt === 'mkv' || fileExt === 'avi';
    // Force transcode only for mkv/avi — mp4/webm are served directly
    const transcode = needsTranscode;

    console.log(`[torrent] File: ${file.name} | Extension: ${fileExt} | Needs transcode: ${needsTranscode}`);


    if (transcode) {
      console.log(`[torrent] Transcoding enabled for ${file.name}`);
      if (clientDisconnected) return res.end();

      // High-performance H264 transcoding:
      // - libx264 with preset ultrafast uses minimal CPU and starts instantly
      // - tune zerolatency minimizes buffer delay
      // - No downscaling to prevent high CPU overhead
      const ffmpegProcess = spawn(ffmpegPath.path, [
        '-analyzeduration', '20M',
        '-probesize', '20M',
        '-i', 'pipe:0',
        '-vcodec', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-pix_fmt', 'yuv420p',
        '-g', '30',           // Force keyframe every 30 frames (~1.25s @ 24fps) — prevents 10s+ stalls
        '-sc_threshold', '0', // Disable scene-cut keyframes — keeps keyframe interval regular
        '-acodec', 'aac',
        '-b:a', '128k',
        '-flags', '+low_delay',
        '-fflags', '+nobuffer+genpts',
        '-threads', '0',
        '-f', 'mp4',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        'pipe:1'
      ]);

      const stream = file.createReadStream();
      
      // Handle read stream errors
      stream.on('error', (err) => {
        console.error(`[torrent-transcode] Read stream error: ${err.message}`);
      });

      // Handle ffmpeg stdin errors (like EPIPE when ffmpeg closes early)
      ffmpegProcess.stdin.on('error', (err) => {
        console.error(`[torrent-transcode] FFmpeg stdin error: ${err.message}`);
      });

      stream.pipe(ffmpegProcess.stdin);

      let headSent = false;
      let ffmpegFailed = false;
      const transcodeStartTime = Date.now();
      const stderrLines = [];

      // Collect stderr to detect crashes early
      ffmpegProcess.stderr.on('data', (data) => {
        const msg = data.toString();
        stderrLines.push(msg);
        console.log(`[ffmpeg-stderr] ${msg.trim()}`);
      });

      // Monitor peers and data during the transcode wait
      const progressInterval = setInterval(() => {
        if (headSent || clientDisconnected) {
          clearInterval(progressInterval);
          return;
        }
        const waitTime = Math.round((Date.now() - transcodeStartTime) / 1000);
        const speed = torrent.downloadSpeed ? (torrent.downloadSpeed / 1024 / 1024).toFixed(2) + ' MB/s' : '0 MB/s';
        console.log(`[torrent-transcode] Waiting for first chunk (${waitTime}s)... Peers: ${torrent.numPeers}, Speed: ${speed}`);
        
        if (waitTime > 45 && !headSent) {
          console.warn(`[torrent-transcode] Transcode timed out after 45s. FFmpeg stderr:\n${stderrLines.slice(-5).join('')}`);
          clearInterval(progressInterval);
          if (!res.headersSent) res.status(504).json({ error: 'Transcoding timeout - no data received from peers' });
          ffmpegProcess.kill('SIGKILL');
          stream.destroy();
        }
      }, 5000);


      ffmpegProcess.stdout.once('data', (chunk) => {
        clearInterval(progressInterval);
        if (clientDisconnected || headSent) return;
        
        console.log(`[torrent-transcode] First chunk received (${chunk.length} bytes). Sending headers.`);
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'Access-Control-Allow-Origin': '*',
          'Transfer-Encoding': 'chunked'
        });
        res.write(chunk);
        headSent = true;
        ffmpegProcess.stdout.pipe(res);
      });

      ffmpegProcess.on('error', (err) => {
        console.error(`[torrent-transcode] ffmpeg spawn error: ${err.message}`);
        clearInterval(progressInterval);
        stream.destroy();
        if (!headSent && !res.headersSent) res.status(500).json({ error: `FFmpeg spawn failed: ${err.message}` });
      });

      ffmpegProcess.on('exit', (code, signal) => {
        clearInterval(progressInterval);
        stream.destroy();
        if (!headSent && !res.headersSent && code !== 0) {
          const stderr = stderrLines.slice(-8).join('').trim();
          console.error(`[torrent-transcode] ffmpeg exited early (code=${code} signal=${signal}). Stderr:\n${stderr}`);
          res.status(503).json({ error: 'Transcoding failed — encoder not available or format unsupported', details: stderr.slice(-300) });
        }
      });


      req.on('close', () => {
        console.log(`[torrent-transcode] Client disconnected. Killing ffmpeg and cleaning up.`);
        ffmpegProcess.kill('SIGKILL');
        stream.destroy();
        // Remove stale lastUsed entry so LRU reaper doesn't try to re-serve a dead torrent
        if (torrent && torrent.infoHash) {
          torrentLastUsed.delete(torrent.infoHash);
          console.log(`[torrent-transcode] Cleared lastUsed for ${torrent.infoHash}`);
        }
      });
      return;
    }


    const fileSize = file.length;


    // Set content type based on extension
    let contentType = 'video/mp4';
    if (file.name.endsWith('.mkv')) contentType = 'video/x-matroska';
    else if (file.name.endsWith('.webm')) contentType = 'video/webm';

    if (range) {
      const parsedRange = parseByteRange(range, fileSize);
      if (!parsedRange) {
        res.set('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }
      const { start, end } = parsedRange;
      const chunksize = (end - start) + 1;
      
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      });

      const stream = file.createReadStream({ start, end });
      stream.on('error', (err) => {
        console.error('[torrent-stream] Stream error:', err.message);
        if (!res.headersSent) res.status(500).end();
      });
      res.on('close', () => {
        stream.destroy();
      });
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
      });
      const stream = file.createReadStream();
      stream.on('error', (err) => {
        console.error('[torrent-stream] Stream error:', err.message);
        if (!res.headersSent) res.status(500).end();
      });
      res.on('close', () => {
        stream.destroy();
      });
      stream.pipe(res);
    }
  } catch (error) {
    console.error('[torrent-stream] Error:', error);
    const isProdEnv = process.env.NODE_ENV === 'production';
    res.status(error.message === 'Torrent metadata timeout' ? 503 : 500).json({ 
      error: 'Torrent streaming failed', 
      details: isProdEnv ? 'An unexpected error occurred' : error.message 
    });
  }
});

/**
 * /api/subtitles — Fetch WebVTT subtitle tracks for an episode from jimaku.cc.
 * Requires a free API token set via the JIMAKU_API_TOKEN env var.
 * On failure, always returns { tracks: [] } — never a 500.
 */
app.get('/api/subtitles', async (req, res) => {
  const { anilistId, episode } = req.query;
  if (!anilistId || !episode) {
    return res.status(400).json({ error: 'Missing anilistId or episode' });
  }
  if (!isPositiveIntString(anilistId) || !isPositiveIntString(episode)) {
    return res.status(400).json({ error: 'Invalid anilistId or episode parameter' });
  }

  const jimakuToken = process.env.JIMAKU_API_TOKEN;
  if (!jimakuToken) {
    console.warn('[subtitles] JIMAKU_API_TOKEN not set — skipping subtitle fetch');
    return res.json({ tracks: [] });
  }

  const jimakuHeaders = {
    'Authorization': jimakuToken,
    'User-Agent': 'nyanime/1.0',
  };

  // Detect language from file name — jimaku files are named with group tags and may
  // include language codes. Defaults to 'English' for common fansub release groups.
  const detectLang = (fileName, fileObj) => {
    const lower = fileName.toLowerCase();
    if (lower.includes('japanese') || lower.includes('_jpn') || lower.includes('[jpn]') || lower.includes('.jpn.')) return 'Japanese';
    if (lower.includes('portuguese') || lower.includes('_por') || lower.includes('_br') || lower.includes('[br]')) return 'Portuguese';
    if (lower.includes('spanish') || lower.includes('_spa') || lower.includes('_lat') || lower.includes('[es]')) return 'Spanish';
    if (lower.includes('french') || lower.includes('_fre') || lower.includes('_fra') || lower.includes('[fr]')) return 'French';
    if (lower.includes('german') || lower.includes('_ger') || lower.includes('_deu') || lower.includes('[de]')) return 'German';
    if (lower.includes('arabic') || lower.includes('_ara') || lower.includes('[ar]')) return 'Arabic';
    if (lower.includes('italian') || lower.includes('_ita') || lower.includes('[it]')) return 'Italian';
    if (lower.includes('russian') || lower.includes('_rus') || lower.includes('[ru]')) return 'Russian';
    if (lower.includes('chinese') || lower.includes('_chi') || lower.includes('[zh]')) return 'Chinese';
    // Use file-level language field if the API returns it
    return fileObj.language || 'English';
  };

  try {
    const searchRes = await fetch(
      `https://jimaku.cc/api/entries/search?anilist_id=${anilistId}`,
      { headers: jimakuHeaders, signal: AbortSignal.timeout(8000) }
    );
    if (!searchRes.ok) {
      console.warn(`[subtitles] jimaku.cc search returned ${searchRes.status} for anilistId=${anilistId}`);
      return res.json({ tracks: [] });
    }
    const entries = await searchRes.json();
    if (!Array.isArray(entries) || entries.length === 0) return res.json({ tracks: [] });

    const entryId = encodeURIComponent(String(entries[0].id));
    const filesRes = await fetch(
      `https://jimaku.cc/api/entries/${entryId}/files?episode=${encodeURIComponent(String(episode))}`,
      { headers: jimakuHeaders, signal: AbortSignal.timeout(8000) }
    );
    if (!filesRes.ok) return res.json({ tracks: [] });
    const files = await filesRes.json();
    if (!Array.isArray(files)) return res.json({ tracks: [] });

    // Collect all subtitle files (vtt, srt, ass)
    const subtitleFiles = files.filter(f =>
      f.name.endsWith('.vtt') || f.name.endsWith('.srt') || f.name.endsWith('.ass')
    );

    if (subtitleFiles.length === 0) return res.json({ tracks: [] });

    // Build track list — English first, deduplicate by language preferring VTT over SRT
    const englishFiles = subtitleFiles.filter(f => detectLang(f.name, f) === 'English');
    const otherFiles = subtitleFiles.filter(f => detectLang(f.name, f) !== 'English');

    const langSeen = new Set();
    const tracks = [];

    for (const f of [...englishFiles, ...otherFiles]) {
      const lang = detectLang(f.name, f);
      // Skip SRT if we already have a VTT for this language (VTT preferred by browser)
      if (langSeen.has(lang) && f.name.endsWith('.srt')) continue;
      langSeen.add(lang);
      tracks.push({ lang, url: f.url });
    }

    if (tracks.length === 0) return res.json({ tracks: [] });

    res.setHeader('Cache-Control', 'public, max-age=3600');
    console.log(`[subtitles] jimaku.cc found ${tracks.length} track(s) for anilistId=${anilistId} ep=${episode}: ${tracks.map(t => t.lang).join(', ')}`);
    return res.json({ tracks });
  } catch (err) {
    console.error('[subtitles] jimaku.cc error:', err.message);
    return res.json({ tracks: [] });
  }
});


// Health Check Endpoint
app.get('/api/health', (req, res) => {
  const rssMb = getRssMb();
  const cbStatus = {};
  for (const [provider, cb] of circuitBreakers.entries()) {
    cbStatus[provider] = {
      failures: cb.failures,
      open: !!(cb.openUntil && Date.now() < cb.openUntil),
      resumesIn: cb.openUntil ? Math.max(0, Math.round((cb.openUntil - Date.now()) / 1000)) + 's' : null
    };
  }
  res.json({
    status: rssMb > RSS_BLOCK_MB ? 'degraded' : 'ok',
    uptime: process.uptime(),
    torrents: torrentClient.torrents.length,
    memoryMb: Math.round(rssMb),
    circuitBreakers: cbStatus,
  });
});

// Cleanup idle torrents every minute
setInterval(() => {
  const now = Date.now();
  torrentClient.torrents.forEach(torrent => {
    const lastAccessed = torrentLastUsed.get(torrent.infoHash);
    
    // Safety: if lastAccessed is missing (new torrent), initialize it and skip
    if (lastAccessed === undefined) {
      torrentLastUsed.set(torrent.infoHash, now);
      return;
    }

    // Remove if idle for more than 60 minutes
    if (now - lastAccessed > 60 * 60 * 1000) {
      console.log(`[torrent] Reaper: Destroying idle torrent: ${torrent.name || torrent.infoHash}`);
      torrentLastUsed.delete(torrent.infoHash);
      try {
        torrent.destroy();
      } catch (err) {
        console.error(`[torrent] Reaper: Error destroying torrent ${torrent.infoHash}:`, err.message);
      }
    }

  });
}, 60000);



/**
 * Get watch history for CLI
 * GET /api/cli/history
 * Headers: X-Firebase-UID (required)
 * 
 * Returns the SAME history as the website, with slug info for CLI
 */
app.get('/api/cli/history', async (req, res) => {
  try {
    let firebaseUid;
    try {
      firebaseUid = await resolveCliFirebaseUid(req);
    } catch {
      return res.status(401).json({ error: 'Invalid authentication token' });
    }

    if (!firebaseUid) {
      return res.status(401).json({ error: 'Missing or invalid authentication credentials' });
    }

    const db = getDb();
    let userDoc;
    try {
      ({ userDoc } = await ensureCliUserDoc(db, firebaseUid));
    } catch {
      return res.status(404).json({ error: 'User not found' });
    }

    const userData = userDoc.data() || {};
    const rawHistory = Array.isArray(userData.history) ? [...userData.history] : [];

    rawHistory.sort((a, b) => {
      const dateA = a.lastWatched?.toDate ? a.lastWatched.toDate() : new Date(a.lastWatched || (a.timestamp || 0) * 1000);
      const dateB = b.lastWatched?.toDate ? b.lastWatched.toDate() : new Date(b.lastWatched || (b.timestamp || 0) * 1000);
      return dateB - dateA;
    });

    const history = await Promise.all(
      rawHistory.slice(0, 50).map(async (item) => {
        const lastWatchedDate = item.lastWatched?.toDate
          ? item.lastWatched.toDate()
          : new Date(item.lastWatched || Date.now());
        const lastWatchedMs = Number.isFinite(lastWatchedDate.getTime()) ? lastWatchedDate.getTime() : Date.now();
        let numericId = Number(item.animeId) || 0;

        let animeSlug = typeof item.animeSlug === 'string' ? item.animeSlug.trim() : '';
        let animeTitle = typeof item.animeTitle === 'string' ? item.animeTitle.trim() : '';
        let totalEpisodes = Number(item.totalEpisodes) || 0;

        const anilistSlugMatch = animeSlug.match(/^anilist::(\d+)$/i);
        const anilistSlugId = anilistSlugMatch ? parseInt(anilistSlugMatch[1], 10) : 0;

        if (anilistSlugId > 0 && (numericId <= 0 || numericId === anilistSlugId || !animeTitle)) {
          const resolved = await resolveCliAnimeMetadata({
            animeSlug,
            animeTitle,
            providedMalId: 0,
          }).catch(() => null);
          if (resolved?.malId) {
            numericId = resolved.malId;
          }
          if (resolved?.animeSlug) {
            animeSlug = resolved.animeSlug;
          }
          if (!animeTitle && resolved?.animeTitle) {
            animeTitle = resolved.animeTitle;
          }
        } else if (numericId > 0 && (!animeSlug || !animeTitle)) {
          const meta = await resolveAnimeMetadata(numericId, { malId: numericId }).catch(() => null);
          if (meta) {
            if (!animeSlug) {
              animeSlug = meta.anilistId ? `anilist::${meta.anilistId}` : `mal::${numericId}`;
            }
            if (!animeTitle) {
              animeTitle = meta.titles?.english || meta.titles?.romaji || `Anime #${numericId}`;
            }
            if (!totalEpisodes && meta.episodeCount) {
              totalEpisodes = meta.episodeCount;
            }
          }
        }

        if (!animeSlug && numericId > 0) {
          animeSlug = `mal::${numericId}`;
        }

        return {
          animeId: numericId,
          animeSlug,
          animeTitle,
          episodeNum: Number(item.episodeId) || 1,
          category: item.category === 'dub' ? 'dub' : 'sub',
          progress: Number(item.progress) || 0,
          watchTime: Number(item.watchTime ?? item.timestamp) || 0,
          duration: Number(item.duration) || 0,
          totalEpisodes,
          timestamp: lastWatchedMs,
          lastWatched: new Date(lastWatchedMs).toISOString(),
        };
      })
    );

    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const tombstones = (Array.isArray(userData.historyTombstones) ? userData.historyTombstones : [])
      .filter((t) => t && typeof t === 'object' && Number(t.deletedAt) >= cutoff)
      .sort((a, b) => Number(b.deletedAt) - Number(a.deletedAt))
      .slice(0, 100);
    const historyClearedAt =
      typeof userData.historyClearedAt === 'number' && Number.isFinite(userData.historyClearedAt)
        ? userData.historyClearedAt
        : 0;

    return res.json({ success: true, history, tombstones, historyClearedAt });
  } catch (error) {
    console.error('[cli-history] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/cli/history/:animeId', async (req, res) => {
  try {
    let firebaseUid;
    try {
      firebaseUid = await resolveCliFirebaseUid(req);
    } catch {
      return res.status(401).json({ error: 'Invalid authentication token' });
    }

    if (!firebaseUid) {
      return res.status(401).json({ error: 'Missing or invalid authentication credentials' });
    }

    const rawTarget = decodeURIComponent(String(req.params.animeId || '')).trim();
    const targetLower = rawTarget.toLowerCase();
    const anilistMatch = targetLower.match(/^anilist::(\d+)$/);
    const malMatch = targetLower.match(/^mal::(\d+)$/);
    const targetAnilist = anilistMatch ? Number(anilistMatch[1]) : 0;
    const targetMal = malMatch ? Number(malMatch[1]) : 0;
    const numericTarget = Number(rawTarget) || 0;

    const db = getDb();
    const userRef = db.collection('users').doc(firebaseUid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      return res.status(404).json({ error: 'User not found' });
    }

    const userData = userDoc.data() || {};
    const currentHistory = Array.isArray(userData.history) ? userData.history : [];
    const matchesItem = (item) => {
      if (!item || typeof item !== 'object') return false;
      const itemSlug = String(item.animeSlug || '').trim().toLowerCase();
      const itemAnilist = Number(item.anilistId) || Number((itemSlug.match(/^anilist::(\d+)$/) || [])[1]) || 0;
      const itemMal = Number(item.malId) || Number((itemSlug.match(/^mal::(\d+)$/) || [])[1]) || 0;
      const itemNum = Number(item.animeId) || 0;
      if (targetLower && itemSlug === targetLower) return true;
      if (targetAnilist > 0 && (itemAnilist === targetAnilist || itemSlug === `anilist::${targetAnilist}` || itemNum === targetAnilist)) return true;
      if (targetMal > 0 && (itemMal === targetMal || itemSlug === `mal::${targetMal}` || itemNum === targetMal)) return true;
      if (numericTarget > 0) {
        if (itemNum === numericTarget || itemAnilist === numericTarget || itemMal === numericTarget) return true;
        if (itemSlug === `anilist::${numericTarget}` || itemSlug === `mal::${numericTarget}`) return true;
      }
      return false;
    };

    const removed = currentHistory.filter(matchesItem);
    const filtered = currentHistory.filter((item) => !matchesItem(item));

    const nowMs = Date.now();
    const cutoff = nowMs - 90 * 24 * 60 * 60 * 1000;
    const firstRemoved = removed[0] || {};
    const removedSlug = String(firstRemoved.animeSlug || '').trim();
    const resolvedAnilist =
      targetAnilist ||
      Number(firstRemoved.anilistId) ||
      Number((removedSlug.toLowerCase().match(/^anilist::(\d+)$/) || [])[1]) ||
      0;
    const resolvedMal = targetMal || Number(firstRemoved.malId) || Number(firstRemoved.animeId) || 0;
    const tombstone = {
      animeId: resolvedAnilist || resolvedMal || numericTarget,
      ...(resolvedAnilist > 0 ? { anilistId: resolvedAnilist } : {}),
      ...(resolvedMal > 0 ? { malId: resolvedMal } : {}),
      animeSlug: removedSlug || (targetAnilist ? `anilist::${targetAnilist}` : targetMal ? `mal::${targetMal}` : `anilist::${numericTarget}`),
      ...(firstRemoved.animeTitle ? { animeTitle: String(firstRemoved.animeTitle) } : {}),
      deletedAt: nowMs,
    };

    const existingTombstones = (Array.isArray(userData.historyTombstones) ? userData.historyTombstones : [])
      .filter((t) => t && typeof t === 'object' && Number(t.deletedAt) >= cutoff && !matchesItem(t));
    const nextTombstones = [tombstone, ...existingTombstones].slice(0, 100);

    await userRef.update({ history: filtered, historyTombstones: nextTombstones });
    return res.json({ success: true, removed: removed.length });
  } catch (error) {
    console.error('[cli-history-delete] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// HEAD support for UptimeRobot health monitors (GET handlers are registered above)
app.head('/health', (req, res) => res.sendStatus(200));
app.head('/api/health', (req, res) => res.sendStatus(200));

// Serve React frontend from dist/ (production build)
// In dev mode, Vite handles the frontend on its own port via concurrently

// Block sensitive config/dot files and cloud metadata paths from being served
app.use((req, res, next) => {
  const p = req.path.toLowerCase();
  // Block: _headers, _redirects, .env*, .claude/, .git/, *.json.local, settings files, cloud IMDS paths
  if (
    p === '/_headers' ||
    p === '/_redirects' ||
    p.startsWith('/.claude') ||
    p.startsWith('/.env') ||
    p.startsWith('/.git') ||
    p.endsWith('.local.json') ||
    p.endsWith('.local') ||
    p === '/netlify.toml' ||
    p === '/render.yaml' ||
    p === '/vercel.json' ||
    p.startsWith('/computemetadata') ||
    p.startsWith('/latest/meta-data') ||
    p.startsWith('/latest/user-data') ||
    p.startsWith('/metadata/instance') ||
    p.startsWith('/opc/v1/') ||
    p.startsWith('/opc/v2/')
  ) {
    return res.status(404).json({ error: 'Not found' });
  }
  next();
});

const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  console.log('[server] Serving React frontend from dist/');
  app.use(express.static(distDir, { maxAge: '1d', etag: true }));
  // SPA fallback — send index.html for all non-API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/aniwatch') ||
        req.path.startsWith('/stream') || req.path.startsWith('/torrent-stream') ||
        req.path.startsWith('/proxy') || req.path.startsWith('/subtitle')) {
      return next();
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  console.log('[server] No dist/ found — API-only mode (run npm run build first for frontend)');
  app.get('/', (req, res) => {
    res.json({ status: 'ok', service: 'nyanime-api', version: '1.0.0', time: new Date().toISOString() });
  });
}

// 404 JSON fallback for unmatched API/stream routes (avoids Express finalhandler CSP override)
app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Not found' });
});


// Global Error Handler
app.use((err, req, res, next) => {
  console.error(`[error] ${err.stack}`);
  const status = err.status || err.statusCode || 500;
  const isProd = process.env.NODE_ENV === 'production';
  res.status(status).json({
    success: false,
    error: (isProd && status >= 500) ? 'Internal Server Error' : (err.message || 'Internal Server Error'),
  });
});

function onServerStarted() {
  console.log(`Server running on ${HOST}:${PORT}`);
  // Warm browse caches in background (non-blocking — server is already accepting requests)
  warmBrowseCache().catch(err => console.warn('[browse] Warm-up error:', err.message));
}

const server = app.listen({ port: PORT, host: HOST, ipv6Only: false }, onServerStarted);

// Graceful shutdown
const shutdown = () => {
  console.info('[server] Shutting down gracefully...');
  server.close(() => {
    console.info('[server] Closed out all connections.');
    process.exit(0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.on('error', (error) => {
  if (HOST === '::' && (error?.code === 'EADDRNOTAVAIL' || error?.code === 'EINVAL')) {
    console.warn('[startup] IPv6 bind unavailable, falling back to 0.0.0.0');
    app.listen({ port: PORT, host: '0.0.0.0' }, () => {
      console.log(`Server running on 0.0.0.0:${PORT}`);
      warmBrowseCache().catch((err) => {
        console.warn('[browse] Warm-up error:', err?.message || err);
      });
    });
    return;
  }

  console.error('[startup] Failed to start server:', error?.message || error);
  process.exit(1);
});
