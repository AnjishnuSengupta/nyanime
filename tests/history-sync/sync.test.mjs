import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCanonicalHistoryItem,
  extractRecordIds,
  historyRecordMatchesTarget,
  isPlaceholderTitle,
  localSnapshotsToCanonical,
  normalizeFirestoreHistoryItem,
  reconcileHistoryRecords,
  resolveWatchedLibraryTransition,
} from '../../lib/history-sync.ts'

test('extractRecordIds handles AniList slug, MAL slug, legacy MAL animeId, and plain numeric', () => {
  assert.deepEqual(extractRecordIds({ animeId: 52991, animeSlug: 'anilist::154587' }), {
    rawSlug: 'anilist::154587',
    anilistId: 154587,
    malId: 52991,
    numericId: 52991,
  })
  assert.deepEqual(extractRecordIds({ animeId: 21, animeSlug: 'mal::21' }), {
    rawSlug: 'mal::21',
    anilistId: 0,
    malId: 21,
    numericId: 21,
  })
  assert.deepEqual(extractRecordIds({ animeId: 52991 }), {
    rawSlug: '',
    anilistId: 0,
    malId: 52991,
    numericId: 52991,
  })
  assert.deepEqual(extractRecordIds({ animeSlug: '154587', animeId: 0 }), {
    rawSlug: '154587',
    anilistId: 154587,
    malId: 0,
    numericId: 0,
  })
})

test('normalizeFirestoreHistoryItem decodes website, ny-cli REST fallback, and legacy /api/cli/sync-watch records', () => {
  // 1. Legacy website record (timestamp in seconds, lastWatched Date)
  const webRec = normalizeFirestoreHistoryItem({
    animeId: 154587,
    animeSlug: 'anilist::154587',
    animeTitle: 'Frieren: Beyond Journey’s End',
    episodeId: 4,
    progress: 50,
    timestamp: 720,
    lastWatched: new Date('2026-12-20T10:00:00.000Z'),
  })
  assert.equal(webRec.anilistId, 154587)
  assert.equal(webRec.animeId, 154587)
  assert.equal(webRec.watchTime, 720)
  assert.equal(webRec.progress, 50)
  assert.equal(webRec.episodeId, 4)
  assert.equal(webRec.lastWatchedMs, Date.parse('2026-12-20T10:00:00.000Z'))

  // 2. ny-cli Firestore REST fallback record (ISO lastWatched, watchTime + duration + category)
  const cliRec = normalizeFirestoreHistoryItem({
    animeId: 154587,
    anilistId: 154587,
    malId: 52991,
    animeSlug: 'anilist::154587',
    animeTitle: "Frieren: Beyond Journey's End",
    episodeId: 5,
    watchTime: 600,
    duration: 1440,
    totalEpisodes: 28,
    category: 'dub',
    lastWatched: '2026-12-20T11:00:00.000Z',
  })
  assert.equal(cliRec.anilistId, 154587)
  assert.equal(cliRec.malId, 52991)
  assert.equal(cliRec.watchTime, 600)
  assert.equal(cliRec.duration, 1440)
  assert.equal(cliRec.progress, 42)
  assert.equal(cliRec.category, 'dub')
  assert.equal(cliRec.totalEpisodes, 28)

  // 3. Legacy /api/cli/sync-watch record (animeId = MAL ID, animeSlug = anilist::id)
  const legacyRec = normalizeFirestoreHistoryItem({
    animeId: 52991,
    animeSlug: 'anilist::154587',
    animeTitle: 'Frieren',
    episodeId: 3,
    watchTime: 1400,
    duration: 1440,
    lastWatched: { toDate: () => new Date('2026-12-20T09:00:00.000Z') },
  })
  assert.equal(legacyRec.anilistId, 154587)
  assert.equal(legacyRec.malId, 52991)
  assert.equal(legacyRec.completed, true)
})

test('reconcileHistoryRecords merges AniList & MAL entries without duplicates and picks newer/further', () => {
  const local = [
    normalizeFirestoreHistoryItem({
      animeId: 154587,
      animeSlug: 'anilist::154587',
      animeTitle: 'Frieren',
      episodeId: 4,
      watchTime: 300,
      duration: 1440,
      lastWatched: '2026-12-20T10:00:00.000Z',
    }),
  ]
  const cloud = [
    normalizeFirestoreHistoryItem({
      animeId: 52991,
      malId: 52991,
      animeSlug: 'anilist::154587',
      animeTitle: "Frieren: Beyond Journey's End",
      episodeId: 6,
      watchTime: 900,
      duration: 1440,
      totalEpisodes: 28,
      lastWatched: '2026-12-20T12:00:00.000Z',
    }),
    normalizeFirestoreHistoryItem({
      animeId: 21,
      animeSlug: 'mal::21',
      animeTitle: 'One Piece',
      episodeId: 1120,
      watchTime: 500,
      duration: 1400,
      lastWatched: '2026-12-20T11:30:00.000Z',
    }),
  ]

  const { merged, pulledCount, toPush } = reconcileHistoryRecords(local, cloud)
  assert.equal(merged.length, 2)
  assert.equal(pulledCount, 2)
  assert.equal(toPush.length, 0)

  const frieren = merged.find((m) => m.anilistId === 154587)
  assert.ok(frieren)
  assert.equal(frieren.episodeId, 6)
  assert.equal(frieren.malId, 52991)
  assert.equal(frieren.watchTime, 900)
  assert.equal(frieren.totalEpisodes, 28)
})

test('resolveWatchedLibraryTransition handles missing, plan, watching, and completed -> rewatched', () => {
  assert.deepEqual(resolveWatchedLibraryTransition(undefined), {
    status: 'watching',
    rewatched: false,
    rewatchCount: 0,
  })
  assert.deepEqual(resolveWatchedLibraryTransition({ status: 'plan' }), {
    status: 'watching',
    rewatched: false,
    rewatchCount: 0,
  })
  assert.deepEqual(resolveWatchedLibraryTransition({ status: 'completed', rewatchCount: 0 }), {
    status: 'watching',
    rewatched: true,
    rewatchCount: 1,
  })
  assert.deepEqual(resolveWatchedLibraryTransition({ status: 'completed', rewatched: true, rewatchCount: 1 }), {
    status: 'watching',
    rewatched: true,
    rewatchCount: 2,
  })
  assert.deepEqual(resolveWatchedLibraryTransition({ status: 'watching', rewatched: true, rewatchCount: 1 }), {
    status: 'watching',
    rewatched: true,
    rewatchCount: 1,
  })
})

test('buildCanonicalHistoryItem outputs schema compatible with ny-cli and website', () => {
  const item = buildCanonicalHistoryItem({
    animeId: 154587,
    anilistId: 154587,
    malId: 52991,
    animeTitle: 'Frieren',
    episodeId: 7,
    watchTime: 720,
    duration: 1440,
    totalEpisodes: 28,
    category: 'sub',
    lastWatched: new Date('2026-12-20T12:00:00.000Z'),
  })
  assert.equal(item.animeId, 154587)
  assert.equal(item.anilistId, 154587)
  assert.equal(item.malId, 52991)
  assert.equal(item.animeSlug, 'anilist::154587')
  assert.equal(item.timestamp, 720)
  assert.equal(item.watchTime, 720)
  assert.equal(item.duration, 1440)
  assert.equal(item.progress, 50)
  assert.equal(item.totalEpisodes, 28)
  assert.equal(item.category, 'sub')
})

test('historyRecordMatchesTarget matches across AniList ID, MAL ID, slug, and title', () => {
  const legacyMalOnly = {
    animeId: 52991,
    animeSlug: 'mal::52991',
    animeTitle: "Frieren: Beyond Journey's End",
  }
  assert.equal(
    historyRecordMatchesTarget(legacyMalOnly, { animeId: 154587, anilistId: 154587, malId: 52991 }),
    true,
  )
  assert.equal(
    historyRecordMatchesTarget(legacyMalOnly, { animeId: 154587, animeTitle: 'Frieren: Beyond Journey’s End' }),
    true,
  )
  assert.equal(historyRecordMatchesTarget(legacyMalOnly, { animeId: 99999, anilistId: 99999 }), false)
})

test('placeholder title never overwrites a real title during reconciliation or build', () => {
  assert.equal(isPlaceholderTitle('Anime #154587'), true)
  assert.equal(isPlaceholderTitle('Untitled'), true)
  assert.equal(isPlaceholderTitle(''), true)
  assert.equal(isPlaceholderTitle("Frieren: Beyond Journey's End"), false)

  const local = [
    normalizeFirestoreHistoryItem({
      animeId: 154587,
      animeSlug: 'anilist::154587',
      animeTitle: "Frieren: Beyond Journey's End",
      episodeId: 4,
      watchTime: 300,
      duration: 1440,
      lastWatched: '2026-12-20T10:00:00.000Z',
    }),
  ]
  const cloud = [
    normalizeFirestoreHistoryItem({
      animeId: 154587,
      animeSlug: 'anilist::154587',
      animeTitle: 'Anime #154587',
      episodeId: 5,
      watchTime: 600,
      duration: 1440,
      lastWatched: '2026-12-20T12:00:00.000Z',
    }),
  ]
  const { merged } = reconcileHistoryRecords(local, cloud)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].episodeId, 5)
  assert.equal(merged[0].animeTitle, "Frieren: Beyond Journey's End")

  const built = buildCanonicalHistoryItem({
    animeId: 154587,
    anilistId: 154587,
    animeTitle: '',
    episodeId: 5,
  })
  assert.equal(built.animeTitle, '')
})

test('localSnapshotsToCanonical collapses progress + history per anime', () => {
  const canonical = localSnapshotsToCanonical(
    {
      154587: {
        animeId: 154587,
        episode: 4,
        title: 'Frieren',
        episodeTitle: null,
        thumbnail: null,
        cover: null,
        color: null,
        currentTime: 600,
        duration: 1440,
        totalEpisodes: 28,
        category: 'sub',
        malId: 52991,
        updatedAt: 20000,
      },
    },
    [
      {
        key: '154587:3',
        animeId: 154587,
        episode: 3,
        title: 'Frieren',
        episodeTitle: null,
        thumbnail: null,
        watchedAt: 10000,
        progress: 100,
      },
    ],
  )
  assert.equal(canonical.length, 1)
  assert.equal(canonical[0].episodeId, 4)
  assert.equal(canonical[0].watchTime, 600)
  assert.equal(canonical[0].progress, 42)
  assert.equal(canonical[0].malId, 52991)
})
