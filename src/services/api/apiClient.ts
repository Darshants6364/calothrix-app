import { getCurrentAccessToken } from '../../lib/supabase.ts';

export class ApiClientError extends Error {
  readonly status: number;
  readonly payload?: unknown;

  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.payload = payload;
  }
}

/**
 * Resolves an API path against VITE_API_BASE_URL.
 * - Web (same origin as the Express server): leave VITE_API_BASE_URL empty, relative paths are used.
 * - Native (Capacitor) builds: the WebView origin is https://localhost / capacitor://localhost,
 *   so the deployed API origin (e.g. https://calotrix-api.onrender.com) MUST be set at build time.
 */
const RAW_API_BASE = String(import.meta.env?.VITE_API_BASE_URL ?? '').trim();
export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalized}`;
}

export async function getRequiredAuthToken(): Promise<string> {
  const token = await getCurrentAccessToken();
  if (!token) {
    throw new ApiClientError(401, 'Please sign in to continue.');
  }
  return token;
}

export async function getOptionalAuthToken(): Promise<string | null> {
  try {
    return await getCurrentAccessToken();
  } catch {
    return null;
  }
}

export function extractApiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const rawError = (payload as { error?: unknown; errorMessage?: unknown }).error ??
    (payload as { errorMessage?: unknown }).errorMessage;
  if (typeof rawError !== 'string') return fallback;
  const clean = rawError.trim();
  if (!clean) return fallback;
  if (clean.startsWith('{') && clean.endsWith('}')) {
    try {
      const parsed = JSON.parse(clean) as {
        error?: { code?: number; message?: string; status?: string };
        message?: string;
      };
      if (parsed.error?.code === 503 || parsed.error?.status === 'UNAVAILABLE') {
        return 'AI Coach is temporarily experiencing high demand. Please tap Retry in a moment.';
      }
      if (parsed.error?.message) return parsed.error.message;
      if (parsed.message) return parsed.message;
    } catch {
      // keep raw
    }
  }
  return clean;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  authMode?: 'required' | 'optional' | 'none';
  explicitToken?: string;
  timeoutMs?: number;
  fallbackError?: string;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    authMode = 'required',
    explicitToken,
    timeoutMs = 35_000,
    fallbackError = 'Request failed.',
  } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (explicitToken) {
    headers.Authorization = `Bearer ${explicitToken}`;
  } else if (authMode === 'required') {
    const token = await getRequiredAuthToken();
    headers.Authorization = `Bearer ${token}`;
  } else if (authMode === 'optional') {
    const token = await getOptionalAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(apiUrl(path), {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? { signal: AbortSignal.timeout(timeoutMs) }
      : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as T;
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      extractApiErrorMessage(payload, fallbackError),
      payload
    );
  }
  return payload;
}
