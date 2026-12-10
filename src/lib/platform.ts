import { Capacitor } from '@capacitor/core';

/** Custom URL scheme registered in AndroidManifest.xml and iOS Info.plist (CFBundleURLSchemes). */
export const NATIVE_URL_SCHEME = 'app.calotrix.fitness';

/**
 * Single deep-link target for every Supabase auth redirect on native
 * (OAuth, email confirmation, password recovery, magic links).
 * Must be listed under Supabase → Authentication → URL Configuration → Redirect URLs.
 */
export const NATIVE_AUTH_CALLBACK_URL = `${NATIVE_URL_SCHEME}://auth-callback`;

export type AppPlatform = 'ios' | 'android' | 'web';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getAppPlatform(): AppPlatform {
  const p = Capacitor.getPlatform();
  return p === 'ios' || p === 'android' ? p : 'web';
}

const envMeta = (import.meta as { env?: Record<string, string | undefined> }).env || {};

/**
 * Public https origin of the web app (used for shareable links such as trainer invites).
 * On native the WebView origin is https://localhost, which is useless to share.
 */
export function getPublicWebOrigin(): string {
  const configured = String(envMeta.VITE_PUBLIC_WEB_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (typeof window !== 'undefined' && !isNativeApp()) return window.location.origin;
  // The Express server on Render serves both /api and the web SPA, so its origin is a valid web origin.
  return String(envMeta.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
}

/** Where Supabase should send the user back after an auth email or OAuth hop. */
export function getAuthRedirectUrl(): string {
  if (isNativeApp()) return NATIVE_AUTH_CALLBACK_URL;
  return typeof window !== 'undefined' ? window.location.origin : '';
}
