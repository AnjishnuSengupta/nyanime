/**
 * Shared HTTP & decoding utilities for stream providers.
 *
 * Uses Node http/https with server.js's global agents (which include
 * Cloudflare/Google DNS fallback + Happy Eyeballs) and SSRF validation.
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { assertSafeExternalUrl, createSafeLookup } from '../utils/ssrfGuard.js';

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

/**
 * Perform an HTTP(S) request using the configured globalAgent (Cloudflare/Google DNS)
 * with SSRF validation, manual redirect following, and AbortSignal support.
 */
export async function providerFetch(urlStr, options = {}, maxRedirects = 5) {
  const {
    method = 'GET',
    headers = {},
    body = null,
    timeoutMs = 8000,
    signal = null,
  } = options;

  const url = await assertSafeExternalUrl(urlStr);
  const mod = url.protocol === 'https:' ? https : http;
  const baseAgent = url.protocol === 'https:' ? https.globalAgent : http.globalAgent;
  const safeLookup = createSafeLookup(baseAgent.options?.lookup || dns.lookup);

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  if (effectiveSignal.aborted) {
    const err = new Error('The operation was aborted');
    err.name = 'AbortError';
    throw err;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      effectiveSignal.removeEventListener('abort', onAbort);
      reject(err);
    };

    const reqHeaders = {
      'User-Agent': DEFAULT_UA,
      ...headers,
    };
    if (body !== null && body !== undefined && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method,
        headers: reqHeaders,
        agent: baseAgent,
        lookup: safeLookup,
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          maxRedirects > 0
        ) {
          res.resume();
          effectiveSignal.removeEventListener('abort', onAbort);
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, url.toString()).toString();
          } catch (e) {
            return finishErr(e);
          }
          settled = true;
          return providerFetch(nextUrl, options, maxRedirects - 1).then(resolve, reject);
        }

        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          effectiveSignal.removeEventListener('abort', onAbort);
          const buf = Buffer.concat(chunks);
          const textStr = buf.toString('utf8');
          const rawSetCookie = res.headers['set-cookie'];
          const setCookies = Array.isArray(rawSetCookie)
            ? rawSetCookie
            : rawSetCookie
              ? [rawSetCookie]
              : [];

          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            statusText: res.statusMessage || '',
            url: url.toString(),
            headers: res.headers,
            setCookies,
            text: async () => textStr,
            json: async () => JSON.parse(textStr),
          });
        });
        res.on('error', finishErr);
      }
    );

    const onAbort = () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      req.destroy(err);
      finishErr(err);
    };

    effectiveSignal.addEventListener('abort', onAbort, { once: true });
    req.on('error', finishErr);

    if (body !== null && body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

/**
 * Decode XOR-obfuscated `window.__P` payload used by HiAnime.at / ZokoAnime embeds.
 */
export function decodeOtakuEmbedPayload(blob, key = 'otaku-embed-v1') {
  const bytes = Buffer.from(String(blob).replace(/\s/g, ''), 'base64');
  const decoded = Buffer.allocUnsafe(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    decoded[i] = bytes[i] ^ key.charCodeAt(i % key.length);
  }
  return JSON.parse(decoded.toString('utf8'));
}

/**
 * Pure-JS Dean Edwards `eval(function(p,a,c,k,e,d)...)` unpacker (no eval/vm).
 */
export function unpackDeanEdwards(source) {
  const marker = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\(/.exec(String(source));
  if (!marker) return '';
  let cursor = marker.index + marker[0].length;

  const readStringLiteral = () => {
    const quote = source[cursor++];
    if (quote !== "'" && quote !== '"') throw new Error('Invalid packed-script string');
    let value = '';
    while (cursor < source.length) {
      let ch = source[cursor++];
      if (ch === quote) return value;
      if (ch !== '\\') {
        value += ch;
        continue;
      }
      ch = source[cursor++];
      const simpleEscapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v' };
      if (Object.prototype.hasOwnProperty.call(simpleEscapes, ch)) {
        value += simpleEscapes[ch];
      } else if (ch === 'x' || ch === 'u') {
        const digits = ch === 'x' ? 2 : 4;
        const code = source.slice(cursor, cursor + digits);
        if (!new RegExp(`^[0-9a-f]{${digits}}$`, 'i').test(code)) {
          throw new Error('Invalid packed-script escape');
        }
        value += String.fromCharCode(parseInt(code, 16));
        cursor += digits;
      } else if (ch !== '\n' && ch !== '\r') {
        value += ch;
      }
    }
    throw new Error('Unterminated packed-script string');
  };

  const skipWs = () => {
    while (/\s/.test(source[cursor] || '')) cursor++;
  };

  const readNumber = () => {
    skipWs();
    const num = /^\d+/.exec(source.slice(cursor));
    if (!num) throw new Error('Invalid packed-script number');
    cursor += num[0].length;
    return Number(num[0]);
  };

  try {
    const payload = readStringLiteral();
    skipWs();
    if (source[cursor++] !== ',') return '';
    const radix = readNumber();
    skipWs();
    if (source[cursor++] !== ',') return '';
    const count = readNumber();
    skipWs();
    if (source[cursor++] !== ',') return '';
    skipWs();
    const dictionary = readStringLiteral().split('|');
    if (radix < 2 || radix > 62 || count > 10000) return '';
    return payload.replace(/\b\w+\b/g, (word) => {
      const idx = parseInt(word, radix);
      return Number.isInteger(idx) && idx >= 0 && idx < count && dictionary[idx]
        ? dictionary[idx]
        : word;
    });
  } catch {
    return '';
  }
}
