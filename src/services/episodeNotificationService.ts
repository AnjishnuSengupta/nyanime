import { getBackendUrl } from '@/lib/apiConfig';

const PREF_ENABLED_KEY = 'nyanime:episode-alerts-enabled';
const PROMPT_DISMISSED_KEY = 'nyanime:notif-prompt-dismissed';
const NOTIFIED_EPISODES_KEY = 'nyanime:notified-episodes:v1';
const TRACKED_EPISODES_KEY = 'nyanime:tracked-episodes:v1';

interface NextEpisodeEntry {
  anilistId: number;
  nextEpisode: number | null;
  airingAt: number | null;
  source?: string | null;
  broadcast?: string | null;
}

interface StoredAnimeMeta {
  id: number;
  title?: string;
  image?: string;
}

interface TrackedState {
  nextEpisode: number;
  airingAt: number;
  title?: string;
}

const MAX_NOTIFIED_ENTRIES = 120;

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function isPromptDismissed(): boolean {
  try {
    return localStorage.getItem(PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissNotificationPrompt(): void {
  try {
    localStorage.setItem(PROMPT_DISMISSED_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
}

export function isEpisodeAlertsEnabled(): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return false;
  try {
    return localStorage.getItem(PREF_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setEpisodeAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(PREF_ENABLED_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new Event('episodeAlertsChanged'));
  } catch {
    // Ignore storage errors
  }
}

function readJsonMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function getNotifiedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(NOTIFIED_EPISODES_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? new Set(list.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markEpisodeNotified(key: string): void {
  const set = getNotifiedSet();
  set.add(key);
  const trimmed = Array.from(set).slice(-MAX_NOTIFIED_ENTRIES);
  writeJson(NOTIFIED_EPISODES_KEY, trimmed);
}

/** Collect anime IDs + titles the user is actively watching across history & local progress. */
export function getWatchingAnimeMeta(): StoredAnimeMeta[] {
  const map = new Map<number, StoredAnimeMeta>();

  try {
    const cwRaw = localStorage.getItem('continueWatching');
    if (cwRaw) {
      const list = JSON.parse(cwRaw) as Array<{ id?: number; animeId?: number; title?: string; image?: string }>;
      if (Array.isArray(list)) {
        for (const item of list) {
          const id = Number(item.id ?? item.animeId);
          if (Number.isInteger(id) && id > 0) {
            map.set(id, { id, title: item.title, image: item.image });
          }
        }
      }
    }
  } catch {
    // Ignore malformed continueWatching
  }

  try {
    const userRaw = localStorage.getItem('user');
    if (userRaw) {
      const user = JSON.parse(userRaw) as {
        history?: Array<{ animeId?: number; animeTitle?: string }>;
        watchlist?: Array<{ animeId?: number }>;
      };
      for (const h of user.history || []) {
        const id = Number(h.animeId);
        if (Number.isInteger(id) && id > 0 && !map.has(id)) {
          map.set(id, { id, title: h.animeTitle });
        }
      }
      for (const w of user.watchlist || []) {
        const id = Number(w.animeId);
        if (Number.isInteger(id) && id > 0 && !map.has(id)) {
          map.set(id, { id });
        }
      }
    }
  } catch {
    // Ignore malformed user data
  }

  return Array.from(map.values()).slice(0, 30);
}

async function resolveTitleIfMissing(id: number, knownTitle?: string): Promise<string> {
  if (knownTitle) return knownTitle;
  try {
    const res = await fetch(`${getBackendUrl()}/api/browse/anime/${id}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: { title?: string } };
      if (json.data?.title) return json.data.title;
    }
  } catch {
    // Ignore fallback title lookup errors
  }
  return `Anime #${id}`;
}

async function dispatchBrowserNotification(
  title: string,
  body: string,
  tag: string,
  targetUrl: string,
  icon?: string
): Promise<void> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;

  const options: NotificationOptions = {
    body,
    icon: icon || '/icon-192.png',
    badge: '/icon-192.png',
    tag,
    data: { url: targetUrl },
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (registration && 'showNotification' in registration) {
        await registration.showNotification(title, options);
        return;
      }
    }
  } catch {
    // Fallback to window Notification below
  }

  try {
    const notification = new Notification(title, options);
    notification.onclick = () => {
      window.focus();
      window.location.href = targetUrl;
      notification.close();
    };
  } catch {
    // Ignore environments where window Notification constructor is disallowed
  }
}

export async function requestEpisodeNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      setEpisodeAlertsEnabled(true);
      dismissNotificationPrompt();
      await dispatchBrowserNotification(
        'NyAnime Episode Alerts Active',
        "We'll notify you as soon as a new episode drops for anime you're watching.",
        'nyanime-alerts-enabled',
        '/notifications'
      );
      void checkAndNotifyNewEpisodes();
    } else if (result === 'denied') {
      setEpisodeAlertsEnabled(false);
    }
    window.dispatchEvent(new Event('episodeAlertsChanged'));
    return result;
  } catch {
    return Notification.permission;
  }
}

/**
 * Checks `/api/anime/next-episode-batch` for the user's currently watching anime and
 * sends one notification per newly released episode.
 */
export async function checkAndNotifyNewEpisodes(signal?: AbortSignal): Promise<void> {
  if (!isEpisodeAlertsEnabled()) return;

  const watching = getWatchingAnimeMeta();
  if (watching.length === 0) return;

  const ids = watching.map((item) => item.id);
  const metaById = new Map(watching.map((item) => [item.id, item]));
  const baseUrl = getBackendUrl();

  try {
    const res = await fetch(`${baseUrl}/api/anime/next-episode-batch?ids=${ids.join(',')}`, {
      signal,
    });
    if (!res.ok) return;

    const batch = (await res.json()) as NextEpisodeEntry[];
    if (!Array.isArray(batch)) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const tracked = readJsonMap<TrackedState>(TRACKED_EPISODES_KEY);
    const notified = getNotifiedSet();
    let trackedChanged = false;

    for (const entry of batch) {
      const id = entry.anilistId;
      if (!id) continue;

      const prev = tracked[String(id)];
      const meta = metaById.get(id);

      // Case 1: A previously scheduled nextEpisode has now crossed its airing timestamp
      if (prev && prev.airingAt <= nowSec && nowSec - prev.airingAt <= 48 * 3600) {
        const dedupeKey = `${id}:${prev.nextEpisode}`;
        if (!notified.has(dedupeKey)) {
          const animeTitle = await resolveTitleIfMissing(id, prev.title || meta?.title);
          await dispatchBrowserNotification(
            `${animeTitle} — New Episode Out!`,
            `Episode ${prev.nextEpisode} is now available to watch on NyAnime.`,
            `nyanime-ep-${dedupeKey}`,
            `/anime/${id}/watch?episode=${prev.nextEpisode}`,
            meta?.image
          );
          markEpisodeNotified(dedupeKey);
        }
      }

      // Case 2: Backend directly reports an episode whose airing timestamp is in the recent release window
      if (
        typeof entry.nextEpisode === 'number' &&
        typeof entry.airingAt === 'number' &&
        entry.airingAt <= nowSec &&
        nowSec - entry.airingAt <= 6 * 3600
      ) {
        const dedupeKey = `${id}:${entry.nextEpisode}`;
        if (!notified.has(dedupeKey)) {
          const animeTitle = await resolveTitleIfMissing(id, meta?.title);
          await dispatchBrowserNotification(
            `${animeTitle} — New Episode Out!`,
            `Episode ${entry.nextEpisode} just released on NyAnime.`,
            `nyanime-ep-${dedupeKey}`,
            `/anime/${id}/watch?episode=${entry.nextEpisode}`,
            meta?.image
          );
          markEpisodeNotified(dedupeKey);
        }
      }

      // Record upcoming episode for future release detection
      if (
        typeof entry.nextEpisode === 'number' &&
        typeof entry.airingAt === 'number' &&
        entry.airingAt > nowSec
      ) {
        tracked[String(id)] = {
          nextEpisode: entry.nextEpisode,
          airingAt: entry.airingAt,
          title: meta?.title || prev?.title,
        };
        trackedChanged = true;
      }
    }

    if (trackedChanged) {
      writeJson(TRACKED_EPISODES_KEY, tracked);
    }
  } catch {
    // Non-critical background check
  }
}
