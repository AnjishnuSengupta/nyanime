/**
 * SSRF & Proxy Security Helpers
 *
 * Blocks requests to loopback, private, link-local (cloud IMDS), CGNAT,
 * and reserved IP ranges, prevents DNS rebinding via socket-time lookup checks,
 * validates URL schemes, and sanitizes client-supplied proxy headers.
 */
import dns from 'node:dns';
import net from 'node:net';

const ALLOWED_PROXY_HEADERS = new Set([
  'referer',
  'origin',
  'user-agent',
  'cookie',
  'accept',
  'accept-language',
]);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
];

function stripIpv6Brackets(hostname) {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3];
}

function isBlockedIpv4Int(num) {
  if (num === null) return true;
  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;

  if (first === 0) return true;                            // 0.0.0.0/8 ("this" network)
  if (first === 10) return true;                           // 10.0.0.0/8 (RFC1918)
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (first === 127) return true;                          // 127.0.0.0/8 (loopback)
  if (first === 169 && second === 254) return true;        // 169.254.0.0/16 (link-local / cloud IMDS)
  if (first === 172 && second >= 16 && second <= 31) return true;  // 172.16.0.0/12 (RFC1918)
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24
  if (first === 192 && second === 168) return true;        // 192.168.0.0/16 (RFC1918)
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (first === 198 && second === 51 && ((num >>> 8) & 0xff) === 100) return true; // 198.51.100.0/24
  if (first === 203 && second === 0 && ((num >>> 8) & 0xff) === 113) return true; // 203.0.113.0/24
  if (first >= 224) return true;                           // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

/**
 * Check whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, or reserved range.
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isBlockedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = stripIpv6Brackets(rawIp.trim().split('%')[0]).toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isBlockedIpv4Int(ipv4ToInt(ip));
  }
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1
    if (ip.startsWith('::ffff:')) {
      const rest = ip.slice('::ffff:'.length);
      if (net.isIPv4(rest)) {
        return isBlockedIpv4Int(ipv4ToInt(rest));
      }
      // IPv4-mapped IPv6 in hex form produced by WHATWG URL parser: ::ffff:7f00:1
      const hexParts = rest.split(':');
      if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        const ipv4Int = ((hi << 16) >>> 0) + lo;
        return isBlockedIpv4Int(ipv4Int);
      }
    }
    // IPv4-compatible IPv6 ::a.b.c.d
    if (ip.startsWith('::') && net.isIPv4(ip.slice(2))) {
      return isBlockedIpv4Int(ipv4ToInt(ip.slice(2)));
    }
    // fc00::/7 (Unique Local Addresses: fc00..fdff)
    if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^f[cd][0-9a-f]{0,2}$/i.test(ip)) return true;
    // fe80::/10 (Link-Local: fe80..febf)
    if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true;
    // ff00::/8 (Multicast)
    if (/^ff[0-9a-f]{2}:/i.test(ip)) return true;
    return false;
  }
  return true;
}

/**
 * Check whether a hostname is an internal name or blocked IP literal.
 * @param {string} rawHostname
 * @returns {boolean}
 */
export function isBlockedHostname(rawHostname) {
  if (!rawHostname || typeof rawHostname !== 'string') return true;
  const host = stripIpv6Brackets(rawHostname.trim().toLowerCase()).replace(/\.+$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (net.isIP(host)) return isBlockedIp(host);
  return false;
}

/**
 * Validate that a URL is an external http(s) URL that does not target
 * private/internal infrastructure.
 * @param {string} rawUrl
 * @param {{ resolveDns?: boolean }} [opts]
 * @returns {Promise<URL>}
 */
export async function assertSafeExternalUrl(rawUrl, { resolveDns = true } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    const err = new Error('Invalid URL format');
    err.statusCode = 400;
    throw err;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Only HTTP and HTTPS protocols are allowed');
    err.statusCode = 400;
    throw err;
  }

  if (parsed.username || parsed.password) {
    const err = new Error('URLs with embedded credentials are not allowed');
    err.statusCode = 400;
    throw err;
  }

  if (isBlockedHostname(parsed.hostname)) {
    const err = new Error('Target host is not allowed');
    err.statusCode = 403;
    throw err;
  }

  const bareHost = stripIpv6Brackets(parsed.hostname);
  if (resolveDns && !net.isIP(bareHost)) {
    try {
      const records = await dns.promises.lookup(bareHost, { all: true });
      for (const rec of records) {
        if (isBlockedIp(rec.address)) {
          const err = new Error('Target resolves to a restricted IP address');
          err.statusCode = 403;
          throw err;
        }
      }
    } catch (err) {
      if (err.statusCode === 403) throw err;
      // Allow DNS lookup failures to propagate naturally as upstream fetch errors
    }
  }

  return parsed;
}

/**
 * Wrap a Node.js DNS lookup function so socket-time resolution also rejects
 * private/reserved IPs (blocks DNS rebinding TOCTOU).
 * @param {Function} baseLookup
 * @returns {Function}
 */
export function createSafeLookup(baseLookup) {
  return function safeLookup(hostname, options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    baseLookup(hostname, options, (err, address, family) => {
      if (err) return callback(err);
      if (Array.isArray(address)) {
        const blocked = address.find((item) => isBlockedIp(item.address));
        if (blocked) {
          const secErr = new Error('Blocked connection to restricted IP address');
          secErr.statusCode = 403;
          return callback(secErr);
        }
        return callback(null, address);
      }
      if (isBlockedIp(address)) {
        const secErr = new Error('Blocked connection to restricted IP address');
        secErr.statusCode = 403;
        return callback(secErr);
      }
      return callback(null, address, family);
    });
  };
}

/**
 * Filter and sanitize client-supplied upstream proxy headers.
 * Prevents arbitrary header injection (Host, X-Firebase-UID, Metadata-Flavor)
 * and CRLF injection.
 * @param {unknown} customHeaders
 * @returns {Record<string, string>}
 */
export function sanitizeProxyHeaders(customHeaders) {
  const sanitized = Object.create(null);
  if (!customHeaders || typeof customHeaders !== 'object' || Array.isArray(customHeaders)) {
    return sanitized;
  }

  for (const [rawKey, rawVal] of Object.entries(customHeaders)) {
    if (typeof rawKey !== 'string' || typeof rawVal !== 'string') continue;
    const keyLower = rawKey.trim().toLowerCase();
    if (!ALLOWED_PROXY_HEADERS.has(keyLower)) continue;
    const cleanVal = rawVal.replace(/[\r\n\0]/g, '').trim();
    if (!cleanVal || cleanVal.length > 4096) continue;
    const canonical = keyLower
      .split('-')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('-');
    sanitized[canonical] = cleanVal;
  }

  return sanitized;
}

/**
 * Check that a string represents a safe positive integer ID.
 * @param {unknown} val
 * @returns {boolean}
 */
export function isPositiveIntString(val) {
  const str = String(val ?? '').trim();
  if (!/^\d+$/.test(str)) return false;
  const num = Number(str);
  return num > 0 && Number.isSafeInteger(num);
}

/**
 * Check that a slug contains only safe path characters (no traversal/query/scheme).
 * @param {unknown} val
 * @returns {boolean}
 */
export function isSafeSlug(val) {
  const str = String(val ?? '').trim();
  if (!str || str.length > 200) return false;
  if (str.includes('..') || str.includes('/') || str.includes('\\')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(str);
}

/**
 * Parse a single HTTP Range header ("bytes=start-end", "bytes=start-", "bytes=-suffix").
 * Returns null if invalid/unsatisfiable.
 * @param {string} rangeHeader
 * @param {number} fileSize
 * @returns {{ start: number, end: number } | null}
 */
export function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string' || fileSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  let start;
  let end;
  if (!startStr) {
    // Suffix range: bytes=-N
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Number(endStr) : fileSize - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
    if (start < 0 || start >= fileSize || end < start) return null;
    end = Math.min(end, fileSize - 1);
  }

  return { start, end };
}
