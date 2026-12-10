import { supabase } from './supabase.ts';
import { NATIVE_AUTH_CALLBACK_URL, NATIVE_URL_SCHEME, isNativeApp } from './platform.ts';

/**
 * Native auth + deep link handling.
 *
 * Flow (OAuth): signInWithOAuth({ skipBrowserRedirect }) -> open the provider URL in the system
 * browser sheet (SFSafariViewController / Chrome Custom Tab) -> Supabase redirects to
 * app.calotrix.fitness://auth-callback?code=... -> the OS reopens the app -> appUrlOpen ->
 * exchangeCodeForSession(code). Email confirmation and password-recovery links use the same
 * callback, so a single handler covers all of them. PASSWORD_RECOVERY is emitted by supabase-js
 * after the exchange when the code came from resetPasswordForEmail.
 */

export const DEEP_LINK_INVITE_EVENT = 'calotrix:invite-link';
export const DEEP_LINK_AUTH_ERROR_EVENT = 'calotrix:auth-link-error';
export const DEEP_LINK_AUTH_SUCCESS_EVENT = 'calotrix:auth-link-success';

export interface InviteDeepLinkDetail {
  invite: string;
  coach: string;
}

const handledCodes = new Set<string>();

// Cold-start links can arrive before React mounts, so the latest invite is also buffered.
let pendingInvite: InviteDeepLinkDetail | null = null;

export function takePendingInviteDeepLink(): InviteDeepLinkDetail | null {
  const value = pendingInvite;
  pendingInvite = null;
  return value;
}

function collectParams(url: URL): URLSearchParams {
  const params = new URLSearchParams(url.search);
  // Supabase puts errors (and implicit-flow tokens) in the fragment.
  const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  if (hash) {
    for (const [k, v] of new URLSearchParams(hash)) {
      if (!params.has(k)) params.set(k, v);
    }
  }
  return params;
}

async function closeAuthBrowser(): Promise<void> {
  try {
    const { Browser } = await import('@capacitor/browser');
    await Browser.close();
  } catch {
    // Android closes the Custom Tab itself; iOS may already be closed.
  }
}

function emit<T>(name: string, detail: T): void {
  window.dispatchEvent(new CustomEvent<T>(name, { detail }));
}

/**
 * Parses any URL the OS hands to the app. Returns true when the URL was recognised.
 * Accepts the custom scheme (app.calotrix.fitness://...) and https web links that carry
 * invite params (for future App Links / Universal Links).
 */
export async function handleIncomingAppUrl(rawUrl: string): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }

  const params = collectParams(url);
  const isAuthCallback =
    url.protocol === `${NATIVE_URL_SCHEME}:` &&
    (url.host === 'auth-callback' || url.pathname.replace(/^\/+/, '').startsWith('auth-callback'));

  const errorDescription = params.get('error_description') || params.get('error');
  if (isAuthCallback && errorDescription) {
    await closeAuthBrowser();
    emit(DEEP_LINK_AUTH_ERROR_EVENT, { message: errorDescription.replace(/\+/g, ' ') });
    return true;
  }

  const code = params.get('code');
  if (code) {
    if (handledCodes.has(code)) return true;
    handledCodes.add(code);
    await closeAuthBrowser();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      emit(DEEP_LINK_AUTH_ERROR_EVENT, {
        message:
          /code verifier|both auth code and code verifier/i.test(error.message)
            ? 'This link was opened on a different device or has expired. Please sign in again on this device.'
            : error.message,
      });
    } else {
      emit(DEEP_LINK_AUTH_SUCCESS_EVENT, { type: params.get('type') || 'callback' });
    }
    return true;
  }

  // Implicit flow fallback (older email templates that link with #access_token=...)
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    await closeAuthBrowser();
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) emit(DEEP_LINK_AUTH_ERROR_EVENT, { message: error.message });
    else emit(DEEP_LINK_AUTH_SUCCESS_EVENT, { type: params.get('type') || 'callback' });
    return true;
  }

  const invite = (params.get('invite') || '').trim();
  const coach = (params.get('coach') || '').trim().toUpperCase();
  if (invite || coach) {
    pendingInvite = { invite, coach };
    emit<InviteDeepLinkDetail>(DEEP_LINK_INVITE_EVENT, { invite, coach });
    return true;
  }

  if (isAuthCallback) {
    await closeAuthBrowser();
    return true;
  }
  return false;
}

/** Starts Google / Apple OAuth in the system browser sheet. Resolves once the sheet opens. */
export async function startNativeOAuth(provider: 'google' | 'apple'): Promise<void> {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: NATIVE_AUTH_CALLBACK_URL,
      skipBrowserRedirect: true,
    },
  });
  if (error) throw error;
  if (!data?.url) throw new Error('Could not start sign-in. Please try again.');
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url: data.url, presentationStyle: 'popover', windowName: '_self' });
}

let listenersAttached = false;

/** Registers appUrlOpen + cold-start launch URL handling. Called once from the native bridge. */
export async function initNativeDeepLinks(): Promise<void> {
  if (!isNativeApp() || listenersAttached) return;
  listenersAttached = true;
  const { App } = await import('@capacitor/app');

  await App.addListener('appUrlOpen', ({ url }) => {
    void handleIncomingAppUrl(url);
  });

  // Cold start: the app was launched by tapping the link.
  try {
    const launch = await App.getLaunchUrl();
    if (launch?.url) await handleIncomingAppUrl(launch.url);
  } catch {
    // no launch url
  }
}
