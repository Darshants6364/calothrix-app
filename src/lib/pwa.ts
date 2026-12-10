import { Capacitor } from '@capacitor/core';

/**
 * Registers the PWA service worker on the web only.
 * Inside the Capacitor shell the bundle is already local, and a service worker would
 * cache stale JS across app-store updates, so it is skipped and any leftover worker is removed.
 */
export async function registerWebServiceWorker(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  if (Capacitor.isNativePlatform()) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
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
