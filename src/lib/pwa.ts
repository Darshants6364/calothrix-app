import { Capacitor } from '@capacitor/core';

/**
 * Registers the PWA service worker on production web builds only.
 * Inside Capacitor or Vite dev mode, a service worker serves stale bundles or
 * intercepts navigation, so it is skipped and any leftover worker/cache is removed.
 */
export async function registerWebServiceWorker(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  if (Capacitor.isNativePlatform() || !import.meta.env.PROD) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.includes('workbox')).map((k) => caches.delete(k))
        );
      }
    } catch {
      // ignore
    }
    return;
  }

  try {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({ immediate: true });
  } catch {
    // Service worker unavailable (e.g. private mode); app still works online.
  }
}
