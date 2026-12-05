import React, { useEffect, useState } from 'react';
import { ShieldAlert, RefreshCw, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

const SESSION_DISMISS_KEY = 'nyanime:shield-notice-dismissed';

interface ShieldNoticeModalProps {
  onRetry?: () => void;
}

const ShieldNoticeModal: React.FC<ShieldNoticeModalProps> = ({ onRetry }) => {
  const [open, setOpen] = useState(false);
  const [blockedSource, setBlockedSource] = useState<'catalog' | 'media' | 'playback'>('catalog');

  useEffect(() => {
    const onBlocked = (event: Event) => {
      try {
        if (sessionStorage.getItem(SESSION_DISMISS_KEY) === '1') return;
      } catch {
        // Ignore storage restriction
      }
      const customEvent = event as CustomEvent<{ source?: 'catalog' | 'media' | 'playback' }>;
      setBlockedSource(customEvent.detail?.source || 'catalog');
      setOpen(true);
    };

    window.addEventListener('nyanime:content-blocked', onBlocked);
    return () => {
      window.removeEventListener('nyanime:content-blocked', onBlocked);
    };
  }, []);

  const handleDismiss = () => {
    try {
      sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
    } catch {
      // Ignore storage restriction
    }
    setOpen(false);
  };

  const handleRetry = () => {
    try {
      sessionStorage.removeItem(SESSION_DISMISS_KEY);
    } catch {
      // Ignore
    }
    setOpen(false);
    if (onRetry) {
      onRetry();
    } else {
      window.dispatchEvent(new Event('nyanime:retry-catalog'));
    }
  };

  const handleReload = () => {
    try {
      sessionStorage.removeItem(SESSION_DISMISS_KEY);
    } catch {
      // Ignore
    }
    window.location.reload();
  };

  const detailText =
    blockedSource === 'playback'
      ? 'Stream servers or third-party playback embeds are being blocked by your browser shield or ad blocker.'
      : blockedSource === 'media'
      ? 'Anime artwork and third-party media appear to be blocked by your browser shield or content blocker.'
      : 'Third-party anime data requests are being blocked by an ad blocker, privacy shield, or DNS filter, causing the page to stay stuck loading.';

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleDismiss()}>
      <DialogContent
        data-notice="content-access"
        className="border-white/15 bg-[#12121d]/95 text-white backdrop-blur-xl sm:max-w-md"
      >
        <DialogHeader>
          <div className="mx-auto sm:mx-0 mb-2 flex h-11 w-11 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-500/15 text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <DialogTitle className="text-lg font-semibold text-white">
            Please Pause Your Ad Blocker
          </DialogTitle>
          <DialogDescription className="text-sm text-white/75 leading-relaxed pt-1 space-y-2">
            <span className="block">{detailText}</span>
            <span className="block text-white/90 font-medium">
              NyAnime has zero ads. Please disable or pause uBlock Origin, Brave Shields, AdGuard, or your content blocker for{' '}
              <span className="text-anime-purple">www.nyanime.qd.je</span> so third-party anime content can load.
            </span>
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="flex-col sm:flex-row gap-2 pt-2">
          <Button
            type="button"
            variant="ghost"
            onClick={handleDismiss}
            className="text-white/70 hover:text-white hover:bg-white/10"
          >
            <X className="h-4 w-4 mr-1.5" />
            Dismiss
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleRetry}
            className="border-white/15 bg-white/5 text-white hover:bg-white/10"
          >
            Retry Loading
          </Button>
          <Button
            type="button"
            onClick={handleReload}
            className="bg-anime-purple text-white hover:bg-anime-purple/90"
          >
            <RefreshCw className="h-4 w-4 mr-1.5" />
            Reload Page
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ShieldNoticeModal;
