const DEFAULT_BACKEND_URL = 'https://nyanime-5nwv.onrender.com';

export function getBackendUrl(isLocalHost = false): string {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  return import.meta.env.DEV || isLocalHost ? '' : DEFAULT_BACKEND_URL;
}
