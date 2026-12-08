import { Capacitor } from '@capacitor/core';

let initialized = false;

/**
 * Initializes native Capacitor bridges when running inside Android or iOS containers.
 * Safe no-op on standard web browsers.
 *
 * Deferred native plugin hooks (Phase 6 after dedicated Firebase project & store setup):
 * - TODO(Phase 6 - Push): Register @capacitor/push-notifications listeners & store FCM token on user doc.
 * - TODO(Phase 6 - Deep Links): Handle App.addListener('appUrlOpen') for universal/app invite links.
 * - TODO(Phase 6 - Health): Bridge Health Connect / Apple HealthKit step & active energy sync.
 */
export async function initCapacitorBridge(): Promise<void> {
  if (initialized) return;
  initialized = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    const [{ StatusBar, Style }, { SplashScreen }, { App }] = await Promise.all([
      import('@capacitor/status-bar'),
      import('@capacitor/splash-screen'),
      import('@capacitor/app'),
    ]);

    const isDark = document.documentElement.classList.contains('dark');
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#0E1116' : '#F6F7F9' }).catch(() => {});
    }

    await SplashScreen.hide().catch(() => {});

    App.addListener('backButton', ({ canGoBack }) => {
      if (canGoBack && window.history.length > 1) {
        window.history.back();
        return;
      }
      // Dispatch an internal navigation fallback event before minimizing
      const evt = new CustomEvent('calotrix:hardware-back', { cancelable: true });
      const notPrevented = window.dispatchEvent(evt);
      if (notPrevented) {
        App.minimizeApp().catch(() => {});
      }
    });
  } catch {
    // Native plugin bridge unavailable in non-native runtime
  }
}

export interface PushNotificationReadiness {
  platform: string;
  isNative: boolean;
  supported: boolean;
  permissionState: 'granted' | 'denied' | 'default' | 'unsupported' | 'native_pending_plugin';
}

export function getPushNotificationReadiness(): PushNotificationReadiness {
  const isNative = Capacitor.isNativePlatform();
  const platform = Capacitor.getPlatform();

  if (isNative) {
    return {
      platform,
      isNative: true,
      supported: true,
      permissionState: 'native_pending_plugin',
    };
  }

  if (typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator) {
    return {
      platform,
      isNative: false,
      supported: true,
      permissionState: window.Notification.permission,
    };
  }

  return {
    platform,
    isNative: false,
    supported: false,
    permissionState: 'unsupported',
  };
}

export async function syncNativeStatusBar(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#0E1116' : '#F6F7F9' }).catch(() => {});
    }
  } catch {
    // Ignore outside native shell
  }
}
