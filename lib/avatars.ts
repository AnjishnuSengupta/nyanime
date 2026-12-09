export type AvatarPreset = {
  id: number
  malId: number
  name: string
  series: string
  url: string
}

export const AVATARS: AvatarPreset[] = [
  { id: 0, malId: 17, name: 'Naruto Uzumaki', series: 'Naruto', url: 'https://cdn.myanimelist.net/images/characters/2/284121.jpg' },
  { id: 1, malId: 246, name: 'Son Goku', series: 'Dragon Ball', url: 'https://cdn.myanimelist.net/images/characters/15/72546.jpg' },
  { id: 2, malId: 40, name: 'Monkey D. Luffy', series: 'One Piece', url: 'https://cdn.myanimelist.net/images/characters/9/310307.jpg' },
  { id: 3, malId: 11, name: 'Edward Elric', series: 'Fullmetal Alchemist', url: 'https://cdn.myanimelist.net/images/characters/9/72533.jpg' },
  { id: 4, malId: 45627, name: 'Levi Ackerman', series: 'Attack on Titan', url: 'https://cdn.myanimelist.net/images/characters/2/241413.jpg' },
  { id: 5, malId: 80, name: 'Light Yagami', series: 'Death Note', url: 'https://cdn.myanimelist.net/images/characters/6/63870.jpg' },
  { id: 6, malId: 71, name: 'L Lawliet', series: 'Death Note', url: 'https://cdn.myanimelist.net/images/characters/10/249647.jpg' },
  { id: 7, malId: 417, name: 'Lelouch Lamperouge', series: 'Code Geass', url: 'https://cdn.myanimelist.net/images/characters/8/406163.jpg' },
  { id: 8, malId: 117909, name: 'Izuku Midoriya', series: 'My Hero Academia', url: 'https://cdn.myanimelist.net/images/characters/7/299404.jpg' },
  { id: 9, malId: 40882, name: 'Eren Yeager', series: 'Attack on Titan', url: 'https://cdn.myanimelist.net/images/characters/10/216895.jpg' },
  { id: 10, malId: 13, name: 'Sasuke Uchiha', series: 'Naruto', url: 'https://cdn.myanimelist.net/images/characters/9/131317.jpg' },
  { id: 11, malId: 85, name: 'Kakashi Hatake', series: 'Naruto', url: 'https://cdn.myanimelist.net/images/characters/7/284129.jpg' },
  { id: 12, malId: 36765, name: 'Kirito', series: 'Sword Art Online', url: 'https://cdn.myanimelist.net/images/characters/7/204821.jpg' },
  { id: 13, malId: 12, name: 'Alphonse Elric', series: 'Fullmetal Alchemist', url: 'https://cdn.myanimelist.net/images/characters/5/54265.jpg' },
  { id: 14, malId: 65643, name: 'Koro-sensei', series: 'Assassination Classroom', url: 'https://cdn.myanimelist.net/images/characters/9/277325.jpg' },
  { id: 15, malId: 40881, name: 'Mikasa Ackerman', series: 'Attack on Titan', url: 'https://cdn.myanimelist.net/images/characters/9/215563.jpg' },
  { id: 16, malId: 118737, name: 'Emilia', series: 'Re:Zero', url: 'https://cdn.myanimelist.net/images/characters/16/551926.jpg' },
  { id: 17, malId: 118763, name: 'Rem', series: 'Re:Zero', url: 'https://cdn.myanimelist.net/images/characters/9/311327.jpg' },
  { id: 18, malId: 118765, name: 'Ram', series: 'Re:Zero', url: 'https://cdn.myanimelist.net/images/characters/15/306390.jpg' },
  { id: 19, malId: 146157, name: 'Nezuko Kamado', series: 'Demon Slayer', url: 'https://cdn.myanimelist.net/images/characters/2/378254.jpg' },
  { id: 20, malId: 36828, name: 'Asuna Yuuki', series: 'Sword Art Online', url: 'https://cdn.myanimelist.net/images/characters/15/262053.jpg' },
  { id: 21, malId: 118739, name: 'Mai Sakurajima', series: 'Bunny Girl Senpai', url: 'https://cdn.myanimelist.net/images/characters/2/366639.jpg' },
  { id: 22, malId: 2, name: 'Faye Valentine', series: 'Cowboy Bebop', url: 'https://cdn.myanimelist.net/images/characters/15/264961.jpg' },
]

export function getAvatar(id: number): AvatarPreset {
  const safeId = Number.isFinite(id) ? Math.trunc(id) : 0
  return AVATARS[((safeId % AVATARS.length) + AVATARS.length) % AVATARS.length]
}

export function findAvatarIdByUrl(url?: string | null): number | null {
  if (!url) return null
  const trimmed = url.trim()
  const match = AVATARS.find((a) => a.url === trimmed)
  if (match) return match.id
  if (/^\d+$/.test(trimmed)) return getAvatar(Number(trimmed)).id
  return null
}

export function resolveAvatar(
  value?: string | number | null,
  seed?: string
): { id: number; name: string; series: string; url: string } {
  if (typeof value === 'number') {
    const preset = getAvatar(value)
    return { id: preset.id, name: preset.name, series: preset.series, url: preset.url }
  }
  const str = typeof value === 'string' ? value.trim() : ''
  if (str) {
    if (/^https?:\/\//i.test(str) || str.startsWith('/')) {
      const matched = AVATARS.find((a) => a.url === str)
      if (matched) return { id: matched.id, name: matched.name, series: matched.series, url: matched.url }
      return { id: 0, name: seed || 'Custom avatar', series: 'Profile portrait', url: str }
    }
    if (/^\d+$/.test(str)) {
      const preset = getAvatar(Number(str))
      return { id: preset.id, name: preset.name, series: preset.series, url: preset.url }
    }
  }
  if (seed) {
    let hash = 0
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0
    const preset = getAvatar(Math.abs(hash))
    return { id: preset.id, name: preset.name, series: preset.series, url: preset.url }
  }
  const fallback = AVATARS[0]
  return { id: fallback.id, name: fallback.name, series: fallback.series, url: fallback.url }
}
