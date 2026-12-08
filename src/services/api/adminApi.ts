import { apiRequest } from './apiClient.ts';

export interface AdminAiTelemetrySummary {
  totalRequests: number;
  successCount: number;
  failureCount: number;
  failureRatePct: number;
  totalTokens: number;
  totalCostUsd: number;
  totalCostInr: number;
  quotaConsumedCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  byModel: Array<{
    model: string;
    requests: number;
    failures: number;
    tokens: number;
    costInr: number;
    avgLatencyMs: number;
  }>;
  byTask: Array<{
    task: string;
    requests: number;
    failures: number;
    tokens: number;
    costInr: number;
    avgLatencyMs: number;
  }>;
  byTrainer: Array<{
    trainerId: string;
    requests: number;
    failures: number;
    tokens: number;
    costInr: number;
  }>;
}

export interface AdminSystemHealthPayload {
  ok: boolean;
  status: 'ok' | 'degraded';
  uptimeSec: number;
  timestamp: string;
  aiConfigured: boolean;
  razorpayConfigured: boolean;
  weeklyCronSecretConfigured: boolean;
  recentErrorCount: number;
}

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

export async function getAdminAiUsageTelemetryApi(
  explicitToken?: string
): Promise<{ ok: boolean; telemetry: AdminAiTelemetrySummary }> {
  return apiRequest('/api/admin/ai-usage', {
    method: 'GET',
    explicitToken,
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Could not load AI telemetry.',
  });
}

export async function getAdminSystemHealthApi(
  explicitToken?: string
): Promise<AdminSystemHealthPayload> {
  return apiRequest('/api/admin/system-health', {
    method: 'GET',
    explicitToken,
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Could not load system health.',
  });
}
