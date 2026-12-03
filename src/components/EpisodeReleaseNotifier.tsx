import { useEffect } from 'react';
import { checkAndNotifyNewEpisodes } from '@/services/episodeNotificationService';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Periodically checks for newly released episodes of anime in the user's watch history
 * when browser notifications are enabled.
 */
const EpisodeReleaseNotifier = () => {
  useEffect(() => {
    const controller = new AbortController();

    const runCheck = () => {
      void checkAndNotifyNewEpisodes(controller.signal);
    };

    const initialTimer = window.setTimeout(runCheck, 2500);
    const interval = window.setInterval(runCheck, CHECK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      }
    };

    window.addEventListener('authStateChanged', runCheck);
    window.addEventListener('episodeAlertsChanged', runCheck);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      controller.abort();
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      window.removeEventListener('authStateChanged', runCheck);
      window.removeEventListener('episodeAlertsChanged', runCheck);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return null;
};

export default EpisodeReleaseNotifier;
