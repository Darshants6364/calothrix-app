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
  model?: string;
  promptVersion?: string;
  statusCode: number;
  message: string;
}

const rateBuckets = new Map<string, number[]>();
const recentAiErrors: AiErrorLogEntry[] = [];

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
    `[AI:${full.task}] (${full.statusCode}) model=${full.model || 'n/a'} prompt=${full.promptVersion || 'n/a'} uid=${full.uid || 'anon'} :: ${full.message}`
  );
}

export function getRecentAiErrors(): AiErrorLogEntry[] {
  return [...recentAiErrors];
}
