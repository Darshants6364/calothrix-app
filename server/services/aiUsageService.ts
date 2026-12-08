import {
  MODEL_TOKEN_RATES_USD_PER_1M,
  USD_TO_INR_RATE,
  type AiTaskName,
} from '../ai/modelConfig.ts';
import {
  fetchFirestoreDocRest,
  parseFirestoreInt,
  runFirestoreQueryRest,
} from '../config/firebaseRest.ts';

export interface AppLimitsPayload {
  freeAiScansPerWeek: number | null;
  freeHistoryDays: number | null;
  freePlanCount: number | null;
}

export const DEFAULT_LIMITS: AppLimitsPayload = {
  freeAiScansPerWeek: null,
  freeHistoryDays: null,
  freePlanCount: null,
};

export interface AiQuotaResult {
  allowed: boolean;
  used: number;
  limit: number | null;
}

export interface AiErrorLogEntry {
  timestamp: string;
  task: AiTaskName;
  uid?: string;
  trainerId?: string;
  model?: string;
  promptVersion?: string;
  statusCode: number;
  message: string;
}

export interface AiUsageTelemetryEntry {
  timestamp: string;
  requestId?: string;
  task: AiTaskName;
  uid: string;
  trainerId?: string;
  targetUserId?: string;
  model: string;
  promptVersion?: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  latencyMs: number;
  status: 'success' | 'failure';
  statusCode: number;
  quotaConsumed: boolean;
  errorCode?: string;
}

export interface AiUsageTelemetrySummary {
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
    task: AiTaskName;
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
  recentEvents: AiUsageTelemetryEntry[];
}

const rateBuckets = new Map<string, number[]>();
const recentAiErrors: AiErrorLogEntry[] = [];
const recentAiTelemetry: AiUsageTelemetryEntry[] = [];
const MAX_TELEMETRY_BUFFER = 500;

export function checkUserRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateBuckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  rateBuckets.set(bucketKey, existing);
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimitsForTests(): void {
  rateBuckets.clear();
  recentAiErrors.length = 0;
  recentAiTelemetry.length = 0;
}

export async function readAppLimitsWithCallerToken(authHeader?: string): Promise<AppLimitsPayload> {
  if (!authHeader) return DEFAULT_LIMITS;
  try {
    const doc = await fetchFirestoreDocRest('appConfig', 'limits', authHeader);
    if (!doc.exists) return DEFAULT_LIMITS;
    const fields = doc.fields;
    return {
      freeAiScansPerWeek: parseFirestoreInt(fields.freeAiScansPerWeek),
      freeHistoryDays: parseFirestoreInt(fields.freeHistoryDays),
      freePlanCount: parseFirestoreInt(fields.freePlanCount),
    };
  } catch {
    return DEFAULT_LIMITS;
  }
}

export async function countRecentWeeklyAiScans(uid: string, authHeader?: string): Promise<number> {
  if (!authHeader || !uid) return 0;
  try {
    const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const rows = await runFirestoreQueryRest(
      {
        from: [{ collectionId: 'ai_scans' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'userId' },
                  op: 'EQUAL',
                  value: { stringValue: uid },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'createdAt' },
                  op: 'GREATER_THAN_OR_EQUAL',
                  value: { timestampValue: cutoffIso },
                },
              },
            ],
          },
        },
        limit: 50,
      },
      authHeader
    );
    return rows.filter((r) => Boolean(r.document)).length;
  } catch {
    return 0;
  }
}

export async function enforceFreeAiQuota(
  uid: string,
  authHeader: string | undefined,
  limits: AppLimitsPayload,
  isPro: boolean
): Promise<AiQuotaResult> {
  const limit = limits.freeAiScansPerWeek;
  if (isPro || typeof limit !== 'number' || limit <= 0) {
    return { allowed: true, used: 0, limit };
  }
  const used = await countRecentWeeklyAiScans(uid, authHeader);
  return { allowed: used < limit, used, limit };
}

export function estimateGeminiCost(
  usageMeta?: { promptTokenCount?: number; candidatesTokenCount?: number },
  modelName = 'gemini-4-hydrogen'
) {
  const promptTokens = Number(usageMeta?.promptTokenCount || 0);
  const outputTokens = Number(usageMeta?.candidatesTokenCount || 0);
  const rates = MODEL_TOKEN_RATES_USD_PER_1M[modelName] || { input: 0.15, output: 0.6 };
  const usd = Number(
    ((promptTokens * rates.input + outputTokens * rates.output) / 1_000_000).toFixed(6)
  );
  const inr = Number((usd * USD_TO_INR_RATE).toFixed(4));
  return { promptTokens, outputTokens, estimatedCostUsd: usd, estimatedCostInr: inr };
}

export function recordAiUsageEvent(
  entry: Omit<AiUsageTelemetryEntry, 'timestamp' | 'totalTokens'>
): AiUsageTelemetryEntry {
  const totalTokens = Math.max(0, entry.promptTokens) + Math.max(0, entry.outputTokens);
  const full: AiUsageTelemetryEntry = {
    ...entry,
    totalTokens,
    latencyMs: Math.max(0, Math.round(entry.latencyMs)),
    timestamp: new Date().toISOString(),
  };
  recentAiTelemetry.push(full);
  if (recentAiTelemetry.length > MAX_TELEMETRY_BUFFER) {
    recentAiTelemetry.shift();
  }
  return full;
}

export function getAiUsageTelemetry(): AiUsageTelemetrySummary {
  const totalRequests = recentAiTelemetry.length;
  let successCount = 0;
  let failureCount = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalCostInr = 0;
  let quotaConsumedCount = 0;
  const latencies: number[] = [];

  const modelMap = new Map<
    string,
    { requests: number; failures: number; tokens: number; costInr: number; latencySum: number }
  >();
  const taskMap = new Map<
    AiTaskName,
    { requests: number; failures: number; tokens: number; costInr: number; latencySum: number }
  >();
  const trainerMap = new Map<
    string,
    { requests: number; failures: number; tokens: number; costInr: number }
  >();

  for (const item of recentAiTelemetry) {
    if (item.status === 'success') successCount += 1;
    else failureCount += 1;
    totalTokens += item.totalTokens;
    totalCostUsd += item.estimatedCostUsd;
    totalCostInr += item.estimatedCostInr;
    if (item.quotaConsumed) quotaConsumedCount += 1;
    latencies.push(item.latencyMs);

    const m = modelMap.get(item.model) || {
      requests: 0,
      failures: 0,
      tokens: 0,
      costInr: 0,
      latencySum: 0,
    };
    m.requests += 1;
    if (item.status === 'failure') m.failures += 1;
    m.tokens += item.totalTokens;
    m.costInr += item.estimatedCostInr;
    m.latencySum += item.latencyMs;
    modelMap.set(item.model, m);

    const t = taskMap.get(item.task) || {
      requests: 0,
      failures: 0,
      tokens: 0,
      costInr: 0,
      latencySum: 0,
    };
    t.requests += 1;
    if (item.status === 'failure') t.failures += 1;
    t.tokens += item.totalTokens;
    t.costInr += item.estimatedCostInr;
    t.latencySum += item.latencyMs;
    taskMap.set(item.task, t);

    if (item.trainerId) {
      const tr = trainerMap.get(item.trainerId) || {
        requests: 0,
        failures: 0,
        tokens: 0,
        costInr: 0,
      };
      tr.requests += 1;
      if (item.status === 'failure') tr.failures += 1;
      tr.tokens += item.totalTokens;
      tr.costInr += item.estimatedCostInr;
      trainerMap.set(item.trainerId, tr);
    }
  }

  latencies.sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, l) => sum + l, 0) / latencies.length)
      : 0;
  const p95Idx = latencies.length > 0 ? Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95)) : 0;
  const p95LatencyMs = latencies.length > 0 ? latencies[p95Idx] : 0;

  return {
    totalRequests,
    successCount,
    failureCount,
    failureRatePct: totalRequests > 0 ? Number(((failureCount / totalRequests) * 100).toFixed(1)) : 0,
    totalTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    totalCostInr: Number(totalCostInr.toFixed(4)),
    quotaConsumedCount,
    avgLatencyMs,
    p95LatencyMs,
    byModel: Array.from(modelMap.entries()).map(([model, v]) => ({
      model,
      requests: v.requests,
      failures: v.failures,
      tokens: v.tokens,
      costInr: Number(v.costInr.toFixed(4)),
      avgLatencyMs: Math.round(v.latencySum / v.requests),
    })),
    byTask: Array.from(taskMap.entries()).map(([task, v]) => ({
      task,
      requests: v.requests,
      failures: v.failures,
      tokens: v.tokens,
      costInr: Number(v.costInr.toFixed(4)),
      avgLatencyMs: Math.round(v.latencySum / v.requests),
    })),
    byTrainer: Array.from(trainerMap.entries()).map(([trainerId, v]) => ({
      trainerId,
      requests: v.requests,
      failures: v.failures,
      tokens: v.tokens,
      costInr: Number(v.costInr.toFixed(4)),
    })),
    recentEvents: recentAiTelemetry.slice(-50).reverse(),
  };
}

export function logAiExecutionError(entry: Omit<AiErrorLogEntry, 'timestamp'>): void {
  const full: AiErrorLogEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };
  recentAiErrors.push(full);
  if (recentAiErrors.length > 100) {
    recentAiErrors.shift();
  }
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'ai_execution_error',
      timestamp: full.timestamp,
      task: full.task,
      statusCode: full.statusCode,
      model: full.model || 'n/a',
      promptVersion: full.promptVersion || 'n/a',
      uid: full.uid || 'anon',
      trainerId: full.trainerId || undefined,
      message: full.message,
    })
  );
}

export function getRecentAiErrors(): AiErrorLogEntry[] {
  return [...recentAiErrors];
}
