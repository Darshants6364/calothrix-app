import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import type {
  AiUsageMetadataContract,
  UserFitnessProfileContract,
  ValidationResult,
} from '../../src/shared/contracts/index.ts';
import {
  checkUserRateLimit,
  enforceFreeAiQuota,
  estimateGeminiCost,
  logAiExecutionError,
  readAppLimitsWithCallerToken,
  recordAiUsageEvent,
  type AppLimitsPayload,
} from '../services/aiUsageService.ts';
import { readCallerSafetyProfile } from '../services/authPermissionsService.ts';
import { AI_MODEL_CONFIGS, type AiTaskName } from './modelConfig.ts';

export class AiServiceError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AiServiceError(503, 'GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new AiServiceError(504, `ETIMEDOUT: ${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function extractGeminiErrorDetails(err: unknown): {
  status?: number;
  apiStatus?: string;
  message: string;
} {
  const raw = err as { status?: number; statusCode?: number; code?: number; message?: string } | undefined;
  let status =
    typeof raw?.statusCode === 'number'
      ? raw.statusCode
      : typeof raw?.status === 'number'
        ? raw.status
        : typeof raw?.code === 'number'
          ? raw.code
          : undefined;
  let apiStatus = '';
  let message = err instanceof Error ? err.message : String(err || 'AI request failed.');

  const trimmed = message.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
        status?: string;
      };
      const inner = parsed.error || parsed;
      if (typeof inner.code === 'number') status = inner.code;
      if (typeof inner.status === 'string') apiStatus = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        message = inner.message.trim();
      }
    } catch {
      // Keep original message if not JSON
    }
  }
  return { status, apiStatus, message };
}

export function isTransientGeminiError(err: unknown): boolean {
  const { status, apiStatus, message } = extractGeminiErrorDetails(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const upper = `${apiStatus} ${message}`.toUpperCase();
  return (
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('TRY AGAIN LATER') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('ECONNRESET') ||
    upper.includes('FETCH FAILED')
  );
}

export function formatGeminiApiError(
  err: unknown,
  fallbackMsg: string
): { statusCode: number; message: string } {
  if (err instanceof AiServiceError) {
    return { statusCode: err.statusCode, message: err.message };
  }
  const { status, apiStatus, message } = extractGeminiErrorDetails(err);
  const upper = `${apiStatus} ${message}`.toUpperCase();

  if (status === 504 || upper.includes('ETIMEDOUT') || upper.includes('TIMED OUT')) {
    return {
      statusCode: 504,
      message: 'AI Coach took too long to respond. Please tap Retry in a moment.',
    };
  }
  if (status === 503 || upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND')) {
    return {
      statusCode: 503,
      message: 'AI Coach is temporarily experiencing high demand. Please tap Retry in a moment.',
    };
  }
  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED')) {
    return {
      statusCode: 429,
      message: 'AI request quota is busy right now. Please wait a moment and try again.',
    };
  }
  if (
    status === 400 ||
    status === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('GEMINI_API_KEY')
  ) {
    return {
      statusCode: 503,
      message: 'AI service key needs attention in Settings > Secrets.',
    };
  }
  return {
    statusCode: 500,
    message: message.slice(0, 220) || fallbackMsg,
  };
}

export async function callGeminiWithResilience<T>(params: {
  primaryModel?: string;
  fallbackModels?: string[];
  timeoutMs?: number;
  maxAttemptsPerModel?: number;
  baseBackoffMs?: number;
  execute: (modelName: string) => Promise<T>;
}): Promise<{ result: T; model: string }> {
  const modelsToTry = Array.from(
    new Set([
      params.primaryModel || 'gemini-4-hydrogen',
      ...(params.fallbackModels || ['gemini-3.1-flash-lite']),
    ])
  );
  const maxAttempts = params.maxAttemptsPerModel ?? 2;
  const timeoutMs = params.timeoutMs ?? 28_000;
  const baseBackoffMs = params.baseBackoffMs ?? 650;
  let lastError: unknown;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const modelName = modelsToTry[mIdx];
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const result = await withTimeout(
          params.execute(modelName),
          timeoutMs,
          `Gemini(${modelName})`
        );
        return { result, model: modelName };
      } catch (err) {
        lastError = err;
        if (!isTransientGeminiError(err)) {
          throw err;
        }
        const isLastAttemptOfAll =
          mIdx === modelsToTry.length - 1 && attempt === maxAttempts - 1;
        if (isLastAttemptOfAll) {
          throw err;
        }
        const backoffMs =
          attempt === 0
            ? baseBackoffMs + Math.floor(Math.random() * 250)
            : baseBackoffMs * 2 + 100 + Math.floor(Math.random() * 350);
        await sleep(backoffMs);
      }
    }
  }
  throw lastError;
}

export interface ExecuteAiTaskParams<TOutput> {
  task: AiTaskName;
  uid: string;
  trainerId?: string;
  targetUserId?: string;
  requestId?: string;
  authHeader?: string;
  promptVersion: string;
  rateLimit?: {
    bucketPrefix: string;
    maxRequests: number;
    windowMs: number;
    limitMessage?: (retryAfterSec: number) => string;
  };
  enforceWeeklyQuota?: boolean;
  quotaExceededMessage?: (limit: number | null) => string;
  fallbackErrorMessage: string;
  buildRequest: (ctx: {
    ai: GoogleGenAI;
    modelName: string;
    callerProfile: UserFitnessProfileContract;
    limits: AppLimitsPayload;
  }) => Promise<GenerateContentResponse>;
  validateAndTransform: (
    rawParsed: unknown,
    ctx: { callerProfile: UserFitnessProfileContract; limits: AppLimitsPayload }
  ) => ValidationResult<TOutput>;
}

export interface ExecuteAiTaskResult<TOutput> {
  data: TOutput;
  usage: AiUsageMetadataContract;
  limits: AppLimitsPayload;
  callerProfile: UserFitnessProfileContract;
}

export async function executeStructuredAiTask<TOutput>(
  params: ExecuteAiTaskParams<TOutput>
): Promise<ExecuteAiTaskResult<TOutput>> {
  const startMs = Date.now();
  const modelCfg = AI_MODEL_CONFIGS[params.task];

  if (params.rateLimit) {
    const rate = checkUserRateLimit(
      `${params.rateLimit.bucketPrefix}:${params.uid}`,
      params.rateLimit.maxRequests,
      params.rateLimit.windowMs
    );
    if (!rate.allowed) {
      const msg = params.rateLimit.limitMessage
        ? params.rateLimit.limitMessage(rate.retryAfterSec)
        : `Please wait ${rate.retryAfterSec}s before making another request.`;
      recordAiUsageEvent({
        requestId: params.requestId,
        task: params.task,
        uid: params.uid,
        trainerId: params.trainerId,
        targetUserId: params.targetUserId,
        model: modelCfg.primaryModel,
        promptVersion: params.promptVersion,
        promptTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        estimatedCostInr: 0,
        latencyMs: Date.now() - startMs,
        status: 'failure',
        statusCode: 429,
        quotaConsumed: false,
        errorCode: 'RATE_LIMITED',
      });
      throw new AiServiceError(429, msg);
    }
  }

  let selectedModel = modelCfg.primaryModel;
  let quotaConsumed = false;
  try {
    const [limits, callerProfile] = await Promise.all([
      readAppLimitsWithCallerToken(params.authHeader),
      readCallerSafetyProfile(params.uid, params.authHeader),
    ]);

    if (params.enforceWeeklyQuota !== false) {
      const quota = await enforceFreeAiQuota(
        params.uid,
        params.authHeader,
        limits,
        callerProfile.isPro
      );
      if (!quota.allowed) {
        const msg = params.quotaExceededMessage
          ? params.quotaExceededMessage(quota.limit)
          : `Weekly free AI limit reached (${quota.limit}/week). Upgrade to Pro for unlimited AI access.`;
        throw new AiServiceError(429, msg);
      }
      quotaConsumed = !callerProfile.isPro;
    }

    const ai = getGeminiClient();
    const { result: response, model } = await callGeminiWithResilience({
      primaryModel: modelCfg.primaryModel,
      fallbackModels: modelCfg.fallbackModels,
      timeoutMs: modelCfg.timeoutMs,
      maxAttemptsPerModel: modelCfg.maxAttemptsPerModel,
      baseBackoffMs: modelCfg.baseBackoffMs,
      execute: (modelName) =>
        params.buildRequest({
          ai,
          modelName,
          callerProfile,
          limits,
        }),
    });
    selectedModel = model;

    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(response.text || '{}');
    } catch {
      throw new AiServiceError(502, 'AI returned invalid JSON format. Please try again.');
    }

    const validated = params.validateAndTransform(rawParsed, { callerProfile, limits });
    if (!validated.ok) {
      throw new AiServiceError(502, validated.error);
    }

    const cost = estimateGeminiCost(response.usageMetadata, selectedModel);
    const latencyMs = Date.now() - startMs;
    recordAiUsageEvent({
      requestId: params.requestId,
      task: params.task,
      uid: params.uid,
      trainerId: params.trainerId,
      targetUserId: params.targetUserId,
      model: selectedModel,
      promptVersion: params.promptVersion,
      promptTokens: cost.promptTokens,
      outputTokens: cost.outputTokens,
      estimatedCostUsd: cost.estimatedCostUsd,
      estimatedCostInr: cost.estimatedCostInr,
      latencyMs,
      status: 'success',
      statusCode: 200,
      quotaConsumed,
    });

    return {
      data: validated.data,
      usage: {
        model: selectedModel,
        promptVersion: params.promptVersion,
        latencyMs,
        ...(params.trainerId ? { trainerId: params.trainerId } : {}),
        status: 'success',
        quotaConsumed,
        ...cost,
      },
      limits,
      callerProfile,
    };
  } catch (err) {
    const formatted = formatGeminiApiError(err, params.fallbackErrorMessage);
    const latencyMs = Date.now() - startMs;
    const errorCode =
      formatted.statusCode === 429
        ? 'QUOTA_OR_RATE_LIMIT'
        : formatted.statusCode === 504
          ? 'TIMEOUT'
          : formatted.statusCode === 503
            ? 'SERVICE_UNAVAILABLE'
            : formatted.statusCode === 502
              ? 'INVALID_STRUCTURED_OUTPUT'
              : 'AI_EXECUTION_ERROR';

    recordAiUsageEvent({
      requestId: params.requestId,
      task: params.task,
      uid: params.uid,
      trainerId: params.trainerId,
      targetUserId: params.targetUserId,
      model: selectedModel,
      promptVersion: params.promptVersion,
      promptTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      estimatedCostInr: 0,
      latencyMs,
      status: 'failure',
      statusCode: formatted.statusCode,
      quotaConsumed: false,
      errorCode,
    });
    logAiExecutionError({
      task: params.task,
      uid: params.uid,
      trainerId: params.trainerId,
      model: selectedModel,
      promptVersion: params.promptVersion,
      statusCode: formatted.statusCode,
      message: formatted.message,
    });
    throw new AiServiceError(formatted.statusCode, formatted.message);
  }
}
