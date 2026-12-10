import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  email_verified: boolean;
  phone_number: string | null;
}

function readSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

function readSupabaseServiceKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export const SUPABASE_STORAGE_BUCKET = (
  process.env.SUPABASE_STORAGE_BUCKET ||
  process.env.VITE_SUPABASE_STORAGE_BUCKET ||
  'calotrix-media'
).trim();

export function isSupabaseConfigured(): boolean {
  const url = readSupabaseUrl();
  const key = readSupabaseServiceKey();
  return Boolean(url && key && !url.includes('placeholder.supabase.co'));
}

let cachedUrl = '';
let cachedKey = '';
let cachedClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  const resolvedUrl = readSupabaseUrl() || 'https://placeholder.supabase.co';
  const resolvedServiceKey = readSupabaseServiceKey() || 'placeholder-service-key';

  if (!cachedClient || cachedUrl !== resolvedUrl || cachedKey !== resolvedServiceKey) {
    cachedUrl = resolvedUrl;
    cachedKey = resolvedServiceKey;
    cachedClient = createClient(resolvedUrl, resolvedServiceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (...args) => globalThis.fetch(...args),
      },
    });
  }

  return cachedClient;
}

export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop, _receiver) {
    const client = getSupabaseAdmin();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export async function verifySupabaseAccessToken(token: string): Promise<AuthenticatedUser> {
  if (!token) {
    throw new Error('Missing access token');
  }
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase server credentials are not configured');
  }
  const { data, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !data?.user) {
    throw new Error(error?.message || 'Invalid or expired access token');
  }
  const user = data.user;
  return {
    uid: user.id,
    email: user.email ?? null,
    email_verified: Boolean(user.email_confirmed_at || user.phone_confirmed_at),
    phone_number: user.phone ?? null,
  };
}
