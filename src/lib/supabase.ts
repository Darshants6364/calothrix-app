import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';

const envMeta = (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env) || {};
const processEnv = typeof process !== 'undefined' && process.env ? process.env : {};

const supabaseUrl =
  envMeta.VITE_SUPABASE_URL ||
  processEnv.VITE_SUPABASE_URL ||
  processEnv.SUPABASE_URL ||
  'https://placeholder.supabase.co';

const supabaseAnonKey =
  envMeta.VITE_SUPABASE_ANON_KEY ||
  processEnv.VITE_SUPABASE_ANON_KEY ||
  processEnv.SUPABASE_ANON_KEY ||
  'placeholder-anon-key';

export const SUPABASE_STORAGE_BUCKET =
  envMeta.VITE_SUPABASE_STORAGE_BUCKET ||
  processEnv.VITE_SUPABASE_STORAGE_BUCKET ||
  processEnv.SUPABASE_STORAGE_BUCKET ||
  'calotrix-media';

const isNativeRuntime = Capacitor.isNativePlatform();

/**
 * On iOS/Android the session (and PKCE code verifier) is kept in native key-value storage
 * via @capacitor/preferences. WKWebView localStorage can be evicted by the OS under storage
 * pressure, which would silently sign users out.
 */
interface AsyncAuthStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const nativeAuthStorage: AsyncAuthStorage = {
  async getItem(key) {
    const { Preferences } = await import('@capacitor/preferences');
    const { value } = await Preferences.get({ key });
    return value;
  },
  async setItem(key, value) {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.set({ key, value });
  },
  async removeItem(key) {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.remove({ key });
  },
};

export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // Native auth redirects arrive through the app.calotrix.fitness:// deep link and are
    // exchanged in src/lib/nativeAuth.ts, never through the WebView URL.
    detectSessionInUrl: !isNativeRuntime,
    flowType: 'pkce',
    ...(isNativeRuntime ? { storage: nativeAuthStorage } : {}),
  },
});

/**
 * Normalized authenticated user interface preserving compatibility across all Calotrix UI components.
 */
export interface AppAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  phoneNumber: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  tenantId: string | null;
  providerData: Array<{
    providerId: string;
    email?: string | null;
    phoneNumber?: string | null;
  }>;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  reload: () => Promise<void>;
}

let cachedAuthUser: AppAuthUser | null = null;

function mapProviderId(provider?: string): string {
  if (provider === 'google') return 'google.com';
  if (provider === 'apple') return 'apple.com';
  if (provider === 'phone') return 'phone';
  if (provider === 'email') return 'password';
  return provider || 'password';
}

export function toAppAuthUser(user: User | null | undefined): AppAuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const appMeta = (user.app_metadata || {}) as Record<string, unknown>;
  const providersRaw = Array.isArray(appMeta.providers)
    ? (appMeta.providers as string[])
    : typeof appMeta.provider === 'string'
      ? [appMeta.provider]
      : Array.isArray(user.identities)
        ? user.identities.map((id) => id.provider)
        : [];
  const providerData = providersRaw.map((p) => ({
    providerId: mapProviderId(p),
    email: user.email || null,
    phoneNumber: user.phone || null,
  }));

  const displayName =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    (typeof meta.displayName === 'string' && meta.displayName) ||
    null;

  const photoURL =
    (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
    (typeof meta.picture === 'string' && meta.picture) ||
    null;

  const mapped: AppAuthUser = {
    uid: user.id,
    email: user.email || null,
    displayName,
    photoURL,
    phoneNumber: user.phone || null,
    emailVerified: Boolean(user.email_confirmed_at || user.phone_confirmed_at),
    isAnonymous: Boolean(user.is_anonymous),
    tenantId: null,
    providerData,
    getIdToken: async (forceRefresh = false) => {
      if (forceRefresh) {
        const { data, error } = await supabase.auth.refreshSession();
        if (!error && data.session?.access_token) {
          return data.session.access_token;
        }
      }
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        return data.session.access_token;
      }
      const { data: refreshed } = await supabase.auth.refreshSession();
      return refreshed.session?.access_token || '';
    },
    reload: async () => {
      const { data } = await supabase.auth.getUser();
      if (data.user) {
        const next = toAppAuthUser(data.user);
        cachedAuthUser = next;
      }
    },
  };
  return mapped;
}

export function setCachedAuthUser(user: AppAuthUser | null): void {
  cachedAuthUser = user;
}

export function getCachedAuthUser(): AppAuthUser | null {
  return cachedAuthUser;
}

export async function getCurrentAppUser(): Promise<AppAuthUser | null> {
  if (cachedAuthUser) return cachedAuthUser;
  const { data } = await supabase.auth.getSession();
  const mapped = toAppAuthUser(data.session?.user ?? null);
  cachedAuthUser = mapped;
  return mapped;
}

export async function getCurrentAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) {
    return data.session.access_token;
  }
  return null;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface DatabaseErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
  };
}

export function handleDatabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const user = cachedAuthUser;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message: unknown }).message)
        : String(error);
  const errInfo: DatabaseErrorInfo = {
    error: message,
    authInfo: {
      userId: user?.uid || null,
      email: user?.email || null,
      emailVerified: user?.emailVerified ?? null,
    },
    operationType,
    path,
  };
  console.error('Supabase Database Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const handleFirestoreError = handleDatabaseError;

// Local table change event bus so local mutations trigger instant UI state updates alongside Realtime
const tableListeners = new Map<string, Set<() => void>>();

export function emitTableChange(table: string): void {
  const listeners = tableListeners.get(table);
  if (!listeners) return;
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeTableChange(table: string, callback: () => void): () => void {
  let set = tableListeners.get(table);
  if (!set) {
    set = new Set();
    tableListeners.set(table, set);
  }
  set.add(callback);
  return () => {
    set?.delete(callback);
    if (set && set.size === 0) {
      tableListeners.delete(table);
    }
  };
}
