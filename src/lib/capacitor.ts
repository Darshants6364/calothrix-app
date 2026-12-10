import { Capacitor } from '@capacitor/core';

let initialized = false;

/**
 * Initializes native Capacitor bridges when running inside Android or iOS containers.
 * Safe no-op on standard web browsers.
 *
 * - Status bar + splash
 * - Deep links (auth callback, trainer invites) via src/lib/nativeAuth.ts
 * - Hardware back -> `calotrix:hardware-back` (App.tsx pops its view stack; unhandled = minimize)
 * - Foreground/background -> Supabase token auto-refresh start/stop + `calotrix:app-resume`
 * - Keyboard: accessory bar + scroll focused field into view
 */
export const APP_RESUME_EVENT = 'calotrix:app-resume';

export async function initCapacitorBridge(): Promise<void> {
  if (initialized) return;
  initialized = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    const [{ StatusBar, Style }, { SplashScreen }, { App }, { initNativeDeepLinks }, { supabase }] =
      await Promise.all([
        import('@capacitor/status-bar'),
        import('@capacitor/splash-screen'),
        import('@capacitor/app'),
        import('./nativeAuth.ts'),
        import('./supabase.ts'),
      ]);

    const isDark = document.documentElement.classList.contains('dark');
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#0E1116' : '#F6F7F9' }).catch(() => {});
    }

    await initNativeDeepLinks().catch(() => {});

    App.addListener('backButton', () => {
      // The app routes with React state, not browser history, so every back press goes to App.tsx.
      const evt = new CustomEvent('calotrix:hardware-back', { cancelable: true });
      const notPrevented = window.dispatchEvent(evt);
      if (notPrevented) {
        App.minimizeApp().catch(() => {});
      }
    });

    App.addListener('appStateChange', ({ isActive }) => {
      // supabase-js cannot rely on visibilitychange inside a backgrounded WebView, so token
      // refresh is driven explicitly by the native lifecycle.
      if (isActive) {
        void supabase.auth.startAutoRefresh();
        window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT));
      } else {
        void supabase.auth.stopAutoRefresh();
      }
    });

    try {
      const { Keyboard } = await import('@capacitor/keyboard');
      if (Capacitor.getPlatform() === 'ios') {
        await Keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => {});
      }
      Keyboard.addListener('keyboardDidShow', () => {
        const el = document.activeElement as HTMLElement | null;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      });
    } catch {
      // keyboard plugin unavailable
    }

    await SplashScreen.hide().catch(() => {});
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
  // Native permission state is async; see src/lib/push.ts (registerPushForUser).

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
