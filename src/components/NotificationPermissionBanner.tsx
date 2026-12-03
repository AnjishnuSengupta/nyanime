import { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import {
  dismissNotificationPrompt,
  getNotificationPermission,
  isNotificationSupported,
  isPromptDismissed,
  requestEpisodeNotifications,
} from '@/services/episodeNotificationService';
import { toast } from '@/hooks/use-toast';

/**
 * Non-intrusive banner inviting users to allow browser notifications for
 * new episode releases on anime they are watching.
 */
const NotificationPermissionBanner = () => {
  const [visible, setVisible] = useState(false);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    const syncVisibility = () => {
      if (!isNotificationSupported()) {
        setVisible(false);
        return;
      }
      const permission = getNotificationPermission();
      const dismissed = isPromptDismissed();
      setVisible(permission === 'default' && !dismissed);
    };

    syncVisibility();
    window.addEventListener('episodeAlertsChanged', syncVisibility);
    return () => window.removeEventListener('episodeAlertsChanged', syncVisibility);
  }, []);

  if (!visible) return null;

  const handleEnable = async () => {
    setRequesting(true);
    try {
      const result = await requestEpisodeNotifications();
      if (result === 'granted') {
        setVisible(false);
        toast({
          title: 'Episode alerts enabled',
          description: "You'll get notified when a new episode drops for shows you're watching.",
        });
      } else if (result === 'denied') {
        setVisible(false);
        toast({
          title: 'Notifications blocked',
          description: 'You can re-enable notifications anytime from your browser site settings.',
          variant: 'destructive',
        });
      }
    } finally {
      setRequesting(false);
    }
  };

  const handleDismiss = () => {
    dismissNotificationPrompt();
    setVisible(false);
  };

  return (
    <section className="pt-4 pb-1">
      <div className="container mx-auto px-4 md:px-6">
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-anime-purple/25 bg-[#12121f]/80 backdrop-blur-xl px-4 py-3.5 shadow-[0_10px_30px_rgba(0,0,0,0.3)]">
          <div className="flex items-start sm:items-center gap-3 pr-7 sm:pr-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-anime-purple/20 border border-anime-purple/30 text-anime-purple">
              <BellRing className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-medium text-white">Get notified when new episodes air</p>
              <p className="text-xs text-white/60">
                Allow browser notifications to get an alert whenever your currently watching anime drops a new episode.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
            <button
              type="button"
              onClick={handleDismiss}
              className="px-3 py-1.5 text-xs font-medium text-white/60 hover:text-white rounded-full transition-colors"
            >
              Not now
            </button>
            <button
              type="button"
              disabled={requesting}
              onClick={() => void handleEnable()}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-anime-purple hover:bg-anime-purple/90 active:scale-[0.97] rounded-full transition-[transform,background-color] duration-150 disabled:opacity-60"
            >
              {requesting ? 'Requesting...' : 'Enable Alerts'}
            </button>
          </div>

          <button
            type="button"
            aria-label="Dismiss notification prompt"
            onClick={handleDismiss}
            className="sm:hidden absolute top-3 right-3 text-white/50 hover:text-white p-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </section>
  );
};

export default NotificationPermissionBanner;
