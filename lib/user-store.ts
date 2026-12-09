'use client'

import { useSyncExternalStore } from 'react'
import { AVATARS, findAvatarIdByUrl, getAvatar } from './avatars'
import {
  logoutFirebase,
  removeHistoryFromFirebase,
  syncFavoriteToFirebase,
  syncHistoryToFirebase,
  syncProfileToFirebase,
  syncWatchlistToFirebase,
} from './firebase-auth'
import type { Media } from './types'

export type LibraryStatus = 'watching' | 'plan' | 'completed'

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
  color: string | null
  currentTime: number
  duration: number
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
  signIn(name: string, email: string, uid?: string, photoUrl?: string | null) {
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
      },
    }))
  },
  signOut() {
    void logoutFirebase()
    writeStore((s) => ({
      ...s,
      signedIn: false,
      user: { ...s.user, uid: undefined, photoUrl: undefined },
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
    writeStore((s) => {
      const next = { ...s.library }
      const existing = next[media.id] ?? mediaToSaved(media, 'watching')
      const set = new Set(existing.watchedEpisodes)
      if (set.has(episode)) set.delete(episode)
      else set.add(episode)
      next[media.id] = { ...existing, watchedEpisodes: [...set].sort((a, b) => a - b), updatedAt: Date.now() }
      return { ...s, library: next }
    })
  },
  saveWatchProgress(item: Omit<WatchProgress, 'updatedAt'>, completed = false) {
    const uid = readStore().user.uid
    if (uid) {
      const pct = item.duration > 0 ? Math.min(100, Math.round((item.currentTime / item.duration) * 100)) : 0
      void syncHistoryToFirebase(uid, {
        animeId: item.animeId,
        episodeId: item.episode,
        progress: completed ? 100 : pct,
        timestamp: Math.floor(item.currentTime),
        animeTitle: item.title,
      })
    }
    writeStore((s) => {
      const progress = { ...s.progress }
      const lib = { ...s.library }
      const entry = lib[item.animeId]
      if (completed) {
        delete progress[item.animeId]
        if (entry) {
          const watched = new Set(entry.watchedEpisodes)
          watched.add(item.episode)
          lib[item.animeId] = { ...entry, watchedEpisodes: [...watched].sort((a, b) => a - b), updatedAt: Date.now() }
        }
      } else {
        progress[item.animeId] = { ...item, updatedAt: Date.now() }
      }
      const key = `${item.animeId}:${item.episode}`
      const historyEntry: HistoryEntry = {
        key,
        animeId: item.animeId,
        episode: item.episode,
        title: item.title,
        episodeTitle: item.episodeTitle,
        thumbnail: item.thumbnail,
        watchedAt: Date.now(),
      }
      const history = [historyEntry, ...s.history.filter((h) => h.key !== key)].slice(0, 80)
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
    const uid = readStore().user.uid
    if (uid) {
      void removeHistoryFromFirebase(uid, animeId)
    }
    writeStore((s) => {
      const progress = { ...s.progress }
      delete progress[animeId]
      return { ...s, progress }
    })
  },
  markProgressWatched(mediaId: number, episode: number) {
    writeStore((s) => {
      const progress = { ...s.progress }
      delete progress[mediaId]
      const lib = { ...s.library }
      if (lib[mediaId]) {
        const watched = new Set(lib[mediaId].watchedEpisodes)
        watched.add(episode)
        lib[mediaId] = { ...lib[mediaId], watchedEpisodes: [...watched].sort((a, b) => a - b), updatedAt: Date.now() }
      }
      return { ...s, progress, library: lib, episodeCompletedCount: s.episodeCompletedCount + 1 }
    })
  },
  clearHistoryItem(key: string) {
    writeStore((s) => ({ ...s, history: s.history.filter((h) => h.key !== key) }))
  },
  clearAllHistory() {
    writeStore((s) => ({ ...s, history: [] }))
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
