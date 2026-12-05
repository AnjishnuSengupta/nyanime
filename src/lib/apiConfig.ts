const DEFAULT_BACKEND_URL = 'https://nyanime-5nwv.onrender.com';

export function getBackendUrl(isLocalHost = false): string {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  if (import.meta.env.DEV || isLocalHost) {
    return '';
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host === 'www.nyanime.qd.je' || host === 'nyanime.qd.je' || host.endsWith('.pages.dev')) {
      return '';
    }
  }
  return DEFAULT_BACKEND_URL;
}

export function getDirectBackendUrl(): string {
  return import.meta.env.VITE_API_URL || DEFAULT_BACKEND_URL;
}
