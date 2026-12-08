export type AvatarPreset = {
  id: number
  label: string
  kanji: string
  tint: string
  frame: string
}

const KANJI = [
  '猫', '狐', '龍', '虎', '鶴', '狼', '星', '月', '風',
  '火', '水', '雷', '影', '光', '剣', '花', '桜', '雪',
  '空', '海', '森', '夢', '音', '心', '翼', '魂', '鬼',
  '神', '侍', '忍', '匠', '彩', '線', '画', '瞬', '響',
  '嵐', '暁', '宵', '凪', '翠', '蒼', '紅', '金', '銀',
  '碧', '茜', '藍', '霧', '氷', '炎', '雲', '虹', '雫',
]

const TINTS = [
  '#5B8CFF', '#E06C75', '#61AFEF', '#98C379', '#E5C07B', '#C678DD',
  '#56B6C2', '#D19A66', '#4EC9B0', '#F472B6', '#38BDF8', '#A3E635',
]

const ROLES = [
  'Key Animator', 'In-Betweener', 'Cel Painter', 'Director', 'Storyboard', 'Compositor',
]

export const AVATARS: AvatarPreset[] = KANJI.map((kanji, id) => ({
  id,
  label: `${ROLES[id % ROLES.length]} #${String(id + 1).padStart(2, '0')}`,
  kanji,
  tint: TINTS[id % TINTS.length],
  frame: `C-${String(id + 1).padStart(3, '0')}`,
}))

export function getAvatar(id: number): AvatarPreset {
  return AVATARS[((id % AVATARS.length) + AVATARS.length) % AVATARS.length]
}
