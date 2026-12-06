import { auth } from '../../lib/firebase.ts';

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

export async function getRequiredAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiClientError(401, 'Please sign in to continue.');
  }
  return user.getIdToken();
}

export async function getOptionalAuthToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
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

  const res = await fetch(path, {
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
