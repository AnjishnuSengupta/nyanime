'use client'

import type { ExposureMark, PartyAudio } from './protocol'

export type PartyBridgeAction = 'play' | 'pause' | 'seek' | 'rate' | 'episode' | 'audio' | 'skip_intro'

export interface PartyPlayerBridge {
  roomId: string
  canControl: boolean
  isHost: boolean
  syncStatusLabel: string
  autoplayBlocked: boolean
  onDismissAutoplayPrompt: () => void
  exposureMarks: ExposureMark[]
  exposureEnabled: boolean
  onRegisterVideo: (video: HTMLVideoElement | null) => void
  onUserPlay: (currentTimeSec: number) => void
  onUserPause: (currentTimeSec: number) => void
  onUserSeek: (targetSec: number) => void
  onUserRateChange: (rate: number) => void
  onUserAudioChange: (audio: PartyAudio) => void
  onUserEpisodeAdvance: (nextEpisode: number) => void
  onUserSkipIntro: (targetSec: number) => void
}
