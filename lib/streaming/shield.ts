/**
 * Emits a deduplicated client event when a browser shield, extension, or filter
 * blocks catalog, artwork, or playback requests so ShieldNoticeModal can guide recovery.
 */
export type BlockedSourceKind = 'catalog' | 'media' | 'playback'

export function reportContentBlocked(source: BlockedSourceKind = 'catalog') {
  if (typeof window === 'undefined') return
  try {
    if (window.navigator && window.navigator.onLine === false) return
    window.dispatchEvent(new CustomEvent('nyanime:content-blocked', { detail: { source } }))
  } catch {
    // Ignore storage/window event errors in restricted contexts
  }
}
