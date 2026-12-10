import { apiRequest } from '../services/api/apiClient.ts';
import { getAppPlatform, isNativeApp } from './platform.ts';

/**
 * Native push registration (Android: FCM token, iOS: APNs device token).
 *
 * The token is sent to POST /api/devices/register and the API delivers pushes through
 * FCM HTTP v1 (Android) and APNs token auth (iOS) whenever an in-app notification is created.
 *
 * Android crashes inside PushNotifications.register() when the build has no
 * google-services.json, so registration is gated behind VITE_PUSH_ENABLED=true, which the
 * CI pipeline sets only when the Firebase config secret is present.
 */

export const PUSH_OPEN_EVENT = 'calotrix:push-open';

export interface PushOpenDetail {
  targetView?: string;
  relatedId?: string;
  notificationId?: string;
}

const envMeta = (import.meta as { env?: Record<string, string | undefined> }).env || {};
const PUSH_ENABLED = String(envMeta.VITE_PUSH_ENABLED || '').toLowerCase() === 'true';
const APP_VERSION = String(envMeta.VITE_APP_VERSION || '');
const TOKEN_KEY = 'calotrix_push_token';

let listenersReady = false;
let registering: Promise<void> | null = null;

export function isPushConfigured(): boolean {
  return isNativeApp() && PUSH_ENABLED;
}

async function rememberToken(token: string | null): Promise<void> {
  const { Preferences } = await import('@capacitor/preferences');
  if (token) await Preferences.set({ key: TOKEN_KEY, value: token });
  else await Preferences.remove({ key: TOKEN_KEY });
}

async function readToken(): Promise<string | null> {
  const { Preferences } = await import('@capacitor/preferences');
  const { value } = await Preferences.get({ key: TOKEN_KEY });
  return value;
}

async function ensureListeners(): Promise<void> {
  if (listenersReady) return;
  listenersReady = true;
  const { PushNotifications } = await import('@capacitor/push-notifications');

  await PushNotifications.addListener('registration', async ({ value }) => {
    if (!value) return;
    await rememberToken(value);
    await apiRequest('/api/devices/register', {
      method: 'POST',
      authMode: 'required',
      body: { token: value, platform: getAppPlatform(), appVersion: APP_VERSION },
      fallbackError: 'Could not register this device for notifications.',
    }).catch(() => {
      // Retried on next app launch; push is best-effort.
    });
  });

  await PushNotifications.addListener('registrationError', () => {
    // Usually missing Firebase / APNs entitlement in this build; nothing user-facing to do.
  });

  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const data = (notification?.data || {}) as Record<string, string>;
    window.dispatchEvent(
      new CustomEvent<PushOpenDetail>(PUSH_OPEN_EVENT, {
        detail: {
          targetView: data.targetView,
          relatedId: data.relatedId,
          notificationId: data.notificationId,
        },
      })
    );
  });

  if (getAppPlatform() === 'android') {
    // Heads-up notifications on Android 8+ need a channel with high importance.
    await PushNotifications.createChannel({
      id: 'calotrix_default',
      name: 'Coaching updates',
      description: 'Plans, check-ins and messages from your coach',
      importance: 4,
      visibility: 1,
    }).catch(() => {});
  }
}

/** Ask for permission (once) and register the device for the signed-in user. */
export async function registerPushForUser(): Promise<void> {
  if (!isPushConfigured()) return;
  if (registering) return registering;
  registering = (async () => {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await ensureListeners();
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return;
    await PushNotifications.register();
  })().finally(() => {
    registering = null;
  });
  return registering;
}

/** Called before sign-out so the next person on this phone does not get the previous user's pushes. */
export async function unregisterPushForUser(): Promise<void> {
  if (!isPushConfigured()) return;
  const token = await readToken().catch(() => null);
  if (token) {
    await apiRequest('/api/devices/unregister', {
      method: 'POST',
      authMode: 'required',
      body: { token },
      timeoutMs: 5000,
    }).catch(() => {});
  }
  await rememberToken(null).catch(() => {});
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await PushNotifications.removeAllDeliveredNotifications();
    await PushNotifications.unregister();
  } catch {
    // ignore
  }
}
