const PROXIED_MEDIA_HOSTS = new Set([
  's4.anilist.co',
  'cdn.myanimelist.net',
  'media.kitsu.app',
  'media.kitsu.io',
  'artworks.thetvdb.com',
  'img1.ak.crunchyroll.com',
]);

let consecutiveMediaFailures = 0;

export function getFirstPartyMediaUrl(originalUrl: string): string | null {
  if (!originalUrl || originalUrl.startsWith('/')) return null;
  try {
    const parsed = new URL(originalUrl);
    if (parsed.protocol === 'https:' && PROXIED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `/api/media?src=${encodeURIComponent(parsed.toString())}`;
    }
  } catch {
    return null;
  }
  return null;
}

export function resetMediaFailureCount() {
  consecutiveMediaFailures = 0;
}

export function reportContentBlocked(source: 'catalog' | 'media' | 'playback') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('nyanime:content-blocked', { detail: { source } }));
}

export function handleImageLoadError(
  img: HTMLImageElement,
  originalSrc: string
): void {
  if (!img || img.dataset.fallbackStage === 'done') return;

  if (!img.dataset.fallbackStage) {
    const proxied = getFirstPartyMediaUrl(originalSrc);
    if (proxied && !img.src.includes('/api/media')) {
      img.dataset.fallbackStage = 'proxy';
      img.src = proxied;
      return;
    }
  }

  img.dataset.fallbackStage = 'done';
  img.src = '/placeholder.svg';
  consecutiveMediaFailures += 1;
  if (consecutiveMediaFailures >= 4) {
    reportContentBlocked('media');
  }
}
