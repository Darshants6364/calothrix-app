import { apiRequest } from './apiClient.ts';

export async function verifyAdminSessionApi(explicitToken?: string): Promise<{
  ok: boolean;
  isAdmin: boolean;
  uid?: string;
}> {
  return apiRequest('/api/admin/session', {
    method: 'GET',
    explicitToken,
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Admin verification failed.',
  });
}
