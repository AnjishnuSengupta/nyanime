'use client'

import { useSyncExternalStore } from 'react'
import { AVATARS, findAvatarIdByUrl, getAvatar } from './avatars'
import {
  clearHistoryInFirebase,
  logoutFirebase,
  removeHistoryFromFirebase,
  syncFavoriteToFirebase,
  syncHistoryToFirebase,
  syncProfileToFirebase,
  syncWatchlistToFirebase,
} from './firebase-auth'
import { resolveWatchedLibraryTransition, type WatchCategory } from './history-sync'
import type { Media } from './types'

export type LibraryStatus = 'watching' | 'plan' | 'completed'

export type SyncStatusSnapshot = {
  state: 'idle' | 'syncing' | 'synced' | 'error'
  lastSyncedAt: number | null
  historyCount: number
  error: string | null
}

export type SavedAnime = {
  id: number
  title: string
  native: string | null
  cover: string | null
  banner: string | null
  color: string | null
  format: string | null
  seasonYear: number | null
  averageScore: number | null
  episodes: number | null
  nextAiringEpisode: { episode: number; airingAt: number } | null
  status: LibraryStatus
  rewatched?: boolean
  rewatchCount?: number
  favorite: boolean
  favoriteOrder: number
  watchedEpisodes: number[]
  updatedAt: number
}

export type WatchProgress = {
  animeId: number
  episode: number
  title: string
  episodeTitle: string | null
  thumbnail: string | null
  cover: string | null
  banner?: string | null
  color: string | null
  currentTime: number
  duration: number
  totalEpisodes?: number | null
  category?: WatchCategory
  malId?: number | null
  updatedAt: number
}

export type HistoryEntry = {
  key: string
  animeId: number
  episode: number
  title: string
  episodeTitle: string | null
  thumbnail: string | null
  watchedAt: number
  progress?: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: WatchCategory
  anilistId?: number
  malId?: number
}

export type CommentReply = {
  id: string
  author: string
  avatar: string
  text: string
  createdAt: number
}

export type CommentItem = {
  id: string
  author: string
  avatar: string
  text: string
  createdAt: number
  replies: CommentReply[]
}

export type UserState = {
  version: 1
  signedIn: boolean
  user: {
    uid?: string
    name: string
    email: string
    avatarId: number
    photoUrl?: string | null
    emailVerified?: boolean
  }
  theme: 'dark' | 'light'
  playback: {
    audio: 'sub' | 'dub'
    autoNext: boolean
    skipIntro: boolean
  }
  alertsEnabled: boolean
  alertPromptDismissed: boolean
  pwaPromptDismissed: boolean
  episodeCompletedCount: number
  visitCount: number
  library: Record<number, SavedAnime>
  progress: Record<number, WatchProgress>
  history: HistoryEntry[]
  mutedNotifications: number[]
  seenNotifications: string[]
  recentSearches: string[]
  comments: Record<number, CommentItem[]>
}

const STORAGE_KEY = 'nyanime.v4.state'

export const AVATAR_COUNT = AVATARS.length

export const DEFAULT_STATE: UserState = {
  version: 1,
  signedIn: false,
  user: {
    name: 'Animator',
    email: '',
    avatarId: 0,
  },
  theme: 'dark',
  playback: {
    audio: 'sub',
    autoNext: true,
    skipIntro: true,
  },
  alertsEnabled: false,
  alertPromptDismissed: false,
  pwaPromptDismissed: false,
  episodeCompletedCount: 0,
  visitCount: 0,
  library: {},
  progress: {},
  history: [],
  mutedNotifications: [],
  seenNotifications: [],
  recentSearches: [],
  comments: {},
}

let cachedRaw: string | null = null
let cachedState: UserState = DEFAULT_STATE
const listeners = new Set<() => void>()
let storageBound = false

let syncStatus: SyncStatusSnapshot = {
  state: 'idle',
  lastSyncedAt: null,
  historyCount: 0,
  error: null,
}
const syncListeners = new Set<() => void>()

export function setSyncStatus(patch: Partial<SyncStatusSnapshot>) {
  syncStatus = { ...syncStatus, ...patch }
  syncListeners.forEach((l) => l())
}

export function useSyncStatus(): SyncStatusSnapshot {
  return useSyncExternalStore(
    (cb) => {
      syncListeners.add(cb)
      return () => syncListeners.delete(cb)
    },
    () => syncStatus,
    () => syncStatus,
  )
}

function readStore(): UserState {
  if (typeof window === 'undefined') return DEFAULT_STATE
  if (!storageBound) {
    storageBound = true
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) {
        cachedRaw = null
        listeners.forEach((l) => l())
      }
    })
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === cachedRaw) return cachedState
    cachedRaw = raw
    if (!raw) {
      cachedState = DEFAULT_STATE
      return cachedState
    }
    const parsed = JSON.parse(raw) as Partial<UserState>
    cachedState = {
      ...DEFAULT_STATE,
      ...parsed,
      user: { ...DEFAULT_STATE.user, ...parsed.user },
      playback: { ...DEFAULT_STATE.playback, ...parsed.playback },
    }
    return cachedState
  } catch {
    return DEFAULT_STATE
  }
}

function writeStore(updater: (prev: UserState) => UserState) {
  const next = updater(readStore())
  cachedState = next
  try {
    const raw = JSON.stringify(next)
    cachedRaw = raw
    window.localStorage.setItem(STORAGE_KEY, raw)
  } catch {
    // Ignore storage quota errors cleanly
  }
  listeners.forEach((l) => l())
}

export function useUserState(): UserState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    readStore,
    () => DEFAULT_STATE,
  )
}

export function getUserSnapshot(): UserState {
  return readStore()
}

export function mediaToSaved(media: Media, status: LibraryStatus = 'watching', prev?: SavedAnime): SavedAnime {
  return {
    id: media.id,
    title: media.title.english || media.title.romaji || media.title.native || 'Untitled',
    native: media.title.native,
    cover: media.coverImage.extraLarge ?? media.coverImage.large,
    banner: media.bannerImage,
    color: media.coverImage.color,
    format: media.format,
    seasonYear: media.seasonYear,
    averageScore: media.averageScore,
    episodes: media.episodes,
    nextAiringEpisode: media.nextAiringEpisode,
    status,
    favorite: prev?.favorite ?? false,
    favoriteOrder: prev?.favoriteOrder ?? Date.now(),
    watchedEpisodes: prev?.watchedEpisodes ?? [],
    updatedAt: Date.now(),
  }
}

export const userActions = {
  bumpVisit() {
    writeStore((s) => ({ ...s, visitCount: s.visitCount + 1 }))
  },
  signIn(
    name: string,
    email: string,
    uid?: string,
    photoUrl?: string | null,
    emailVerified?: boolean,
  ) {
    const matchedAvatarId = findAvatarIdByUrl(photoUrl)
    writeStore((s) => ({
      ...s,
      signedIn: true,
      user: {
        ...s.user,
        uid: uid ?? s.user.uid,
        name: name.trim() || 'Animator',
        email: email.trim(),
        avatarId: matchedAvatarId ?? s.user.avatarId,
        photoUrl: photoUrl !== undefined ? photoUrl : s.user.photoUrl,
        emailVerified: emailVerified !== undefined ? emailVerified : s.user.emailVerified,
      },
    }))
  },
  signOut() {
    void logoutFirebase()
    writeStore((s) => ({
      ...s,
      signedIn: false,
      user: { ...s.user, uid: undefined, photoUrl: undefined, emailVerified: undefined },
    }))
  },
  setTheme(theme: 'dark' | 'light') {
    writeStore((s) => ({ ...s, theme }))
  },
  updateUser(patch: Partial<UserState['user']>) {
    const current = readStore()
    const uid = current.user.uid
    const nextPhotoUrl =
      patch.avatarId !== undefined && patch.photoUrl === undefined
        ? getAvatar(patch.avatarId).url
        : patch.photoUrl
    if (uid && (patch.name !== undefined || nextPhotoUrl !== undefined)) {
      void syncProfileToFirebase(uid, {
        ...(patch.name !== undefined ? { username: patch.name } : {}),
        ...(nextPhotoUrl !== undefined ? { avatar: nextPhotoUrl } : {}),
      })
    }
    writeStore((s) => ({
      ...s,
      user: {
        ...s.user,
        ...patch,
        ...(nextPhotoUrl !== undefined ? { photoUrl: nextPhotoUrl } : {}),
      },
    }))
  },
  updatePlayback(patch: Partial<UserState['playback']>) {
    writeStore((s) => ({ ...s, playback: { ...s.playback, ...patch } }))
  },
  setAlertsEnabled(enabled: boolean) {
    writeStore((s) => ({ ...s, alertsEnabled: enabled, alertPromptDismissed: true }))
  },
  dismissAlertPrompt() {
    writeStore((s) => ({ ...s, alertPromptDismissed: true }))
  },
  dismissPwaPrompt() {
    writeStore((s) => ({ ...s, pwaPromptDismissed: true }))
  },
  setLibraryStatus(media: Media, status: LibraryStatus | null) {
    const uid = readStore().user.uid
    if (uid) {
      void syncWatchlistToFirebase(uid, media.id, status === null ? 'remove' : 'add')
    }
    writeStore((s) => {
      const next = { ...s.library }
      const existing = next[media.id]
      if (status === null) {
        if (existing?.favorite) {
          next[media.id] = { ...existing, status: 'plan', favorite: true }
        } else {
          delete next[media.id]
        }
      } else {
        next[media.id] = mediaToSaved(media, status, existing)
      }
      return { ...s, library: next }
    })
  },
  removeFromLibrary(animeId: number) {
    const uid = readStore().user.uid
    if (uid) {
      void syncWatchlistToFirebase(uid, animeId, 'remove')
    }
    writeStore((s) => {
      const next = { ...s.library }
      delete next[animeId]
      return { ...s, library: next }
    })
  },
  toggleFavorite(media: Media) {
    const current = readStore()
    const uid = current.user.uid
    const willBeFav = !current.library[media.id]?.favorite
    if (uid) {
      void syncFavoriteToFirebase(uid, media.id, willBeFav ? 'add' : 'remove')
    }
    writeStore((s) => {
      const next = { ...s.library }
      const existing = next[media.id]
      if (existing) {
        next[media.id] = {
          ...existing,
          favorite: !existing.favorite,
          favoriteOrder: existing.favorite ? existing.favoriteOrder : Date.now(),
          updatedAt: Date.now(),
        }
      } else {
        next[media.id] = { ...mediaToSaved(media, 'plan'), favorite: true }
      }
      return { ...s, library: next }
    })
  },
  reorderFavorites(orderedIds: number[]) {
    writeStore((s) => {
      const next = { ...s.library }
      orderedIds.forEach((id, idx) => {
        if (next[id]) next[id] = { ...next[id], favoriteOrder: idx }
      })
      return { ...s, library: next }
    })
  },
  toggleEpisodeWatched(media: Media, episode: number) {
    const current = readStore()
    const uid = current.user.uid
    const existing = current.library[media.id]
    const wasWatched = existing?.watchedEpisodes.includes(episode) ?? false
    if (uid && !wasWatched) {
      void syncHistoryToFirebase(uid, {
        animeId: media.id,
        anilistId: media.id,
        ...(media.idMal ? { malId: media.idMal } : {}),
        episodeId: episode,
        progress: 100,
        timestamp: (media.duration ?? 24) * 60,
        watchTime: (media.duration ?? 24) * 60,
        duration: (media.duration ?? 24) * 60,
        totalEpisodes: media.episodes ?? 0,
        category: current.playback.audio,
        animeTitle: media.title.english || media.title.romaji || media.title.native || 'Untitled',
      })
    }
    writeStore((s) => {
      const next = { ...s.library }
      const entry = next[media.id] ?? mediaToSaved(media, 'watching')
      const set = new Set(entry.watchedEpisodes)
      if (set.has(episode)) set.delete(episode)
      else set.add(episode)
      const transition = !wasWatched ? resolveWatchedLibraryTransition(entry) : null
      next[media.id] = {
        ...entry,
        ...(transition ?? {}),
        watchedEpisodes: [...set].sort((a, b) => a - b),
        updatedAt: Date.now(),
      }
      return { ...s, library: next }
    })
  },
  saveWatchProgress(
    item: Omit<WatchProgress, 'updatedAt'>,
    completed = false,
    opts?: { skipCloudSync?: boolean },
  ) {
    const current = readStore()
    const uid = current.user.uid
    const watchTimeSec = Math.max(0, Math.floor(item.currentTime || 0))
    const durationSec = Math.max(0, Math.floor(item.duration || 0))
    const pct = completed
      ? 100
      : durationSec > 0
        ? Math.min(100, Math.round((watchTimeSec / durationSec) * 100))
        : 0
    const category: WatchCategory = item.category ?? current.playback.audio ?? 'sub'

    if (uid && !opts?.skipCloudSync) {
      void syncHistoryToFirebase(uid, {
        animeId: item.animeId,
        anilistId: item.animeId,
        ...(item.malId ? { malId: item.malId } : {}),
        episodeId: item.episode,
        progress: pct,
        timestamp: watchTimeSec,
        watchTime: watchTimeSec,
        duration: durationSec,
        totalEpisodes: item.totalEpisodes ?? current.library[item.animeId]?.episodes ?? 0,
        category,
        animeTitle: item.title,
      })
    }
    writeStore((s) => {
      const now = Date.now()
      const progress = { ...s.progress }
      const lib = { ...s.library }
      const entry = lib[item.animeId]
      const transition = resolveWatchedLibraryTransition(entry)

      const baseSaved: SavedAnime = entry
        ? {
            ...entry,
            title: item.title || entry.title,
            cover: entry.cover ?? item.cover ?? item.thumbnail,
            banner: entry.banner ?? item.banner ?? item.thumbnail,
            color: entry.color ?? item.color,
            episodes: entry.episodes ?? item.totalEpisodes ?? null,
            status: transition.status,
            rewatched: transition.rewatched,
            rewatchCount: transition.rewatchCount,
            updatedAt: now,
          }
        : {
            id: item.animeId,
            title: item.title || `Anime #${item.animeId}`,
            native: null,
            cover: item.cover ?? item.thumbnail ?? null,
            banner: item.banner ?? item.thumbnail ?? null,
            color: item.color ?? null,
            format: null,
            seasonYear: null,
            averageScore: null,
            episodes: item.totalEpisodes ?? null,
            nextAiringEpisode: null,
            status: 'watching',
            rewatched: false,
            rewatchCount: 0,
            favorite: false,
            favoriteOrder: now,
            watchedEpisodes: [],
            updatedAt: now,
          }

      if (completed) {
        delete progress[item.animeId]
        const watched = new Set(baseSaved.watchedEpisodes)
        watched.add(item.episode)
        baseSaved.watchedEpisodes = [...watched].sort((a, b) => a - b)
      } else {
        progress[item.animeId] = { ...item, category, updatedAt: now }
      }
      lib[item.animeId] = baseSaved

      const key = `${item.animeId}:${item.episode}`
      const historyEntry: HistoryEntry = {
        key,
        animeId: item.animeId,
        episode: item.episode,
        title: item.title,
        episodeTitle: item.episodeTitle,
        thumbnail: item.thumbnail ?? baseSaved.banner ?? baseSaved.cover,
        watchedAt: now,
        progress: pct,
        watchTime: watchTimeSec,
        duration: durationSec,
        totalEpisodes: item.totalEpisodes ?? baseSaved.episodes ?? undefined,
        category,
        anilistId: item.animeId,
        ...(item.malId ? { malId: item.malId } : {}),
      }
      const history = [historyEntry, ...s.history.filter((h) => h.key !== key)].slice(0, 100)
      return {
        ...s,
        library: lib,
        progress,
        history,
        episodeCompletedCount: completed ? s.episodeCompletedCount + 1 : s.episodeCompletedCount,
      }
    })
  },
  removeProgress(animeId: number) {
    const current = readStore()
    const uid = current.user.uid
    const hist = current.history.find((h) => h.animeId === animeId)
    const targetMalId = current.progress[animeId]?.malId ?? hist?.malId
    const targetTitle = current.progress[animeId]?.title ?? hist?.title
    if (uid) {
      void removeHistoryFromFirebase(uid, animeId, {
        malId: targetMalId ?? undefined,
        animeTitle: targetTitle,
      })
    }
    writeStore((s) => {
      const progress = { ...s.progress }
      delete progress[animeId]
      const history = s.history.filter(
        (h) => h.animeId !== animeId && !(targetMalId && h.malId && h.malId === targetMalId),
      )
      return { ...s, progress, history }
    })
  },
  markProgressWatched(mediaId: number, episode: number) {
    const current = readStore()
    const uid = current.user.uid
    const prog = current.progress[mediaId]
    const saved = current.library[mediaId]
    if (uid) {
      const dur = Math.max(0, Math.floor(prog?.duration ?? 0))
      void syncHistoryToFirebase(uid, {
        animeId: mediaId,
        anilistId: mediaId,
        ...(prog?.malId ? { malId: prog.malId } : {}),
        episodeId: episode,
        progress: 100,
        timestamp: dur,
        watchTime: dur,
        duration: dur,
        totalEpisodes: prog?.totalEpisodes ?? saved?.episodes ?? 0,
        category: prog?.category ?? current.playback.audio,
        animeTitle: prog?.title ?? saved?.title ?? `Anime #${mediaId}`,
      })
    }
    writeStore((s) => {
      const progress = { ...s.progress }
      const prevProg = progress[mediaId]
      delete progress[mediaId]
      const lib = { ...s.library }
      const existing = lib[mediaId]
      if (existing) {
        const watched = new Set(existing.watchedEpisodes)
        watched.add(episode)
        const transition = resolveWatchedLibraryTransition(existing)
        lib[mediaId] = {
          ...existing,
          ...transition,
          watchedEpisodes: [...watched].sort((a, b) => a - b),
          updatedAt: Date.now(),
        }
      } else if (prevProg) {
        lib[mediaId] = {
          id: mediaId,
          title: prevProg.title,
          native: null,
          cover: prevProg.cover ?? prevProg.thumbnail,
          banner: prevProg.banner ?? prevProg.thumbnail,
          color: prevProg.color,
          format: null,
          seasonYear: null,
          averageScore: null,
          episodes: prevProg.totalEpisodes ?? null,
          nextAiringEpisode: null,
          status: 'watching',
          rewatched: false,
          rewatchCount: 0,
          favorite: false,
          favoriteOrder: Date.now(),
          watchedEpisodes: [episode],
          updatedAt: Date.now(),
        }
      }
      return { ...s, progress, library: lib, episodeCompletedCount: s.episodeCompletedCount + 1 }
    })
  },
  clearHistoryItem(key: string) {
    const current = readStore()
    const target = current.history.find((h) => h.key === key)
    const uid = current.user.uid
    if (uid && target) {
      const otherEps = current.history.some((h) => h.key !== key && h.animeId === target.animeId)
      if (!otherEps) {
        void removeHistoryFromFirebase(uid, target.animeId, {
          malId: target.malId,
          animeTitle: target.title,
        })
      }
    }
    writeStore((s) => ({ ...s, history: s.history.filter((h) => h.key !== key) }))
  },
  clearAllHistory() {
    const uid = readStore().user.uid
    if (uid) {
      void clearHistoryInFirebase(uid)
    }
    writeStore((s) => ({ ...s, history: [] }))
  },
  applyCloudSync(payload: {
    library: Record<number, SavedAnime>
    progress: Record<number, WatchProgress>
    history: HistoryEntry[]
  }) {
    writeStore((s) => ({
      ...s,
      library: payload.library,
      progress: payload.progress,
      history: payload.history.slice(0, 100),
    }))
  },
  toggleMuteNotification(animeId: number) {
    writeStore((s) => {
      const set = new Set(s.mutedNotifications)
      if (set.has(animeId)) set.delete(animeId)
      else set.add(animeId)
      return { ...s, mutedNotifications: [...set] }
    })
  },
  markNotificationSeen(notifKey: string) {
    writeStore((s) => ({
      ...s,
      seenNotifications: s.seenNotifications.includes(notifKey)
        ? s.seenNotifications
        : [...s.seenNotifications, notifKey].slice(-100),
    }))
  },
  addRecentSearch(q: string) {
    const clean = q.trim()
    if (!clean) return
    writeStore((s) => ({
      ...s,
      recentSearches: [clean, ...s.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6),
    }))
  },
  clearRecentSearches() {
    writeStore((s) => ({ ...s, recentSearches: [] }))
  },
  addComment(animeId: number, text: string, parentId?: string) {
    const clean = text.trim()
    if (!clean) return
    writeStore((s) => {
      const author = s.signedIn ? s.user.name : 'Guest animator'
      const avatar = String(s.user.avatarId)
      const list = s.comments[animeId] ?? []
      if (parentId) {
        const nextList = list.map((c) =>
          c.id === parentId
            ? {
                ...c,
                replies: [
                  ...c.replies,
                  { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, author, avatar, text: clean, createdAt: Date.now() },
                ],
              }
            : c,
        )
        return { ...s, comments: { ...s.comments, [animeId]: nextList } }
      }
      const nextItem: CommentItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        author,
        avatar,
        text: clean,
        createdAt: Date.now(),
        replies: [],
      }
      return { ...s, comments: { ...s.comments, [animeId]: [nextItem, ...list] } }
    })
  },
}
