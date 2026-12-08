import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  email_verified: boolean;
  phone_number: string | null;
}

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

export const SUPABASE_STORAGE_BUCKET = (
  process.env.SUPABASE_STORAGE_BUCKET ||
  process.env.VITE_SUPABASE_STORAGE_BUCKET ||
  'calotrix-media'
).trim();

export function isSupabaseConfigured(): boolean {
  return Boolean(
    SUPABASE_URL &&
      SUPABASE_SERVICE_ROLE_KEY &&
      !SUPABASE_URL.includes('placeholder.supabase.co')
  );
}

const resolvedUrl = SUPABASE_URL || 'https://placeholder.supabase.co';
const resolvedServiceKey = SUPABASE_SERVICE_ROLE_KEY || 'placeholder-service-key';

export const supabaseAdmin: SupabaseClient = createClient(resolvedUrl, resolvedServiceKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: (...args) => globalThis.fetch(...args),
  },
});

export async function verifySupabaseAccessToken(token: string): Promise<AuthenticatedUser> {
  if (!token) {
    throw new Error('Missing access token');
  }
  const { data, error } = await supabaseAdmin.auth.getUser(token);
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
