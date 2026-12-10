import React, { useEffect, useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import { Icon } from './CommonUI.tsx';
import { isNativeApp } from '../../lib/platform.ts';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (isNativeApp()) {
      // navigator.onLine is unreliable inside Android/iOS WebViews; use the OS network state.
      let remove: (() => void) | null = null;
      let disposed = false;
      void import('@capacitor/network').then(async ({ Network }) => {
        const status = await Network.getStatus().catch(() => null);
        if (!disposed && status) setIsOnline(status.connected);
        const handle = await Network.addListener('networkStatusChange', (s) => setIsOnline(s.connected));
        if (disposed) void handle.remove();
        else remove = () => void handle.remove();
      });
      return () => {
        disposed = true;
        remove?.();
      };
    }
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="sticky top-0 z-40 w-full bg-light-warning/15 dark:bg-dark-warning/15 border-b border-light-warning/30 dark:border-dark-warning/30 px-4 py-2 flex items-center justify-center gap-2 text-label-sm font-medium text-light-warning dark:text-dark-warning safe-top"
    >
      <Icon name="cloud_off" className="text-[16px]" />
      <span>
        {isNativeApp()
          ? "You're offline. Logged workouts are kept on this device and sync when you reconnect."
          : 'Offline mode — cached view active. Changes will sync when back online.'}
      </span>
    </div>
  );
};

export const PWAInstallBanner: React.FC = () => {
  const { canInstall, dismissed, promptInstall, dismissPrompt } = usePWAInstall();

  if (isNativeApp() || !canInstall || dismissed) return null;

  return (
    <div className="w-full max-w-[430px] md:max-w-[540px] mx-auto px-page-margin pt-2">
      <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/40 px-3 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <img src="/pwa-192x192.png" alt="Calotrix" className="w-8 h-8 rounded-sm shrink-0" />
          <div className="min-w-0">
            <p className="text-label-md font-semibold truncate">Install Calotrix app</p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
              Faster launch &amp; offline workout shell
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={promptInstall}
            className="min-h-[34px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
          >
            Install
          </button>
          <button
            type="button"
            onClick={dismissPrompt}
            aria-label="Dismiss install prompt"
            className="p-1.5 rounded-sm text-light-text-secondary dark:text-dark-text-secondary"
          >
            <Icon name="close" className="text-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
};
