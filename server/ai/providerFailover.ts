import { GoogleGenAI, type Schema } from '@google/genai';
import {
  AI_MODEL_CONFIGS,
  AI_PROVIDER_DEFAULTS,
  DEFAULT_AI_PROVIDER_ORDER,
  type AiProviderName,
  type AiTaskName,
} from './modelConfig.ts';

export interface ProviderFailoverAttempt {
  provider: AiProviderName;
  model: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
}

export interface ProviderJsonExecutionResult<T> {
  data: T;
  providerUsed: AiProviderName;
  modelUsed: string;
  promptTokens: number;
  outputTokens: number;
  latencyMs: number;
  attempts: ProviderFailoverAttempt[];
}

export interface ProviderAudioTranscriptionResult {
  transcript: string;
  providerUsed: AiProviderName;
  modelUsed: string;
  latencyMs: number;
  attempts: ProviderFailoverAttempt[];
}

interface CircuitState {
  consecutiveFailures: number;
  openUntilMs: number;
  lastError?: string;
}

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 60_000;

const circuitBreakers: Record<AiProviderName, CircuitState> = {
  groq: { consecutiveFailures: 0, openUntilMs: 0 },
  openrouter: { consecutiveFailures: 0, openUntilMs: 0 },
  gemini: { consecutiveFailures: 0, openUntilMs: 0 },
};

export function resetAiProviderCircuitBreakers(): void {
  (Object.keys(circuitBreakers) as AiProviderName[]).forEach((provider) => {
    circuitBreakers[provider] = { consecutiveFailures: 0, openUntilMs: 0 };
  });
}

export function getAiProviderHealth(nowMs = Date.now()): Record<
  AiProviderName,
  { configured: boolean; circuitOpen: boolean; cooldownRemainingMs: number; consecutiveFailures: number }
> {
  return {
    groq: {
      configured: Boolean(process.env.GROQ_API_KEY?.trim()),
      circuitOpen: circuitBreakers.groq.openUntilMs > nowMs,
      cooldownRemainingMs: Math.max(0, circuitBreakers.groq.openUntilMs - nowMs),
      consecutiveFailures: circuitBreakers.groq.consecutiveFailures,
    },
    openrouter: {
      configured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      circuitOpen: circuitBreakers.openrouter.openUntilMs > nowMs,
      cooldownRemainingMs: Math.max(0, circuitBreakers.openrouter.openUntilMs - nowMs),
      consecutiveFailures: circuitBreakers.openrouter.consecutiveFailures,
    },
    gemini: {
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      circuitOpen: circuitBreakers.gemini.openUntilMs > nowMs,
      cooldownRemainingMs: Math.max(0, circuitBreakers.gemini.openUntilMs - nowMs),
      consecutiveFailures: circuitBreakers.gemini.consecutiveFailures,
    },
  };
}

export function resolveConfiguredProviderOrder(
  override?: AiProviderName[]
): AiProviderName[] {
  if (override && override.length > 0) {
    return override.filter(
      (p, idx, arr) =>
        (p === 'groq' || p === 'openrouter' || p === 'gemini') && arr.indexOf(p) === idx
    );
  }
  const raw = (process.env.AI_PROVIDER_ORDER || '').trim();
  if (!raw) return [...DEFAULT_AI_PROVIDER_ORDER];
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(
      (s): s is AiProviderName => s === 'groq' || s === 'openrouter' || s === 'gemini'
    )
    .filter((p, idx, arr) => arr.indexOf(p) === idx);
  return parsed.length > 0 ? parsed : [...DEFAULT_AI_PROVIDER_ORDER];
}

function recordProviderSuccess(provider: AiProviderName): void {
  circuitBreakers[provider] = { consecutiveFailures: 0, openUntilMs: 0 };
}

function recordProviderFailure(provider: AiProviderName, errMsg: string, nowMs = Date.now()): void {
  const prev = circuitBreakers[provider];
  const consecutiveFailures = prev.consecutiveFailures + 1;
  const openUntilMs =
    consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD ? nowMs + CIRCUIT_COOLDOWN_MS : 0;
  circuitBreakers[provider] = {
    consecutiveFailures,
    openUntilMs,
    lastError: errMsg.slice(0, 200),
  };
}

function isCircuitOpen(provider: AiProviderName, nowMs = Date.now()): boolean {
  const state = circuitBreakers[provider];
  if (state.openUntilMs <= nowMs) {
    if (state.openUntilMs > 0) {
      circuitBreakers[provider] = { consecutiveFailures: 0, openUntilMs: 0 };
    }
    return false;
  }
  return true;
}

export function extractJsonFromModelText(raw: string): unknown {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('Model returned empty response');
  }
  // Strip ```json ... ``` fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstObj = candidate.indexOf('{');
    const lastObj = candidate.lastIndexOf('}');
    if (firstObj !== -1 && lastObj > firstObj) {
      return JSON.parse(candidate.slice(firstObj, lastObj + 1));
    }
    const firstArr = candidate.indexOf('[');
    const lastArr = candidate.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      return JSON.parse(candidate.slice(firstArr, lastArr + 1));
    }
    throw new Error('Could not parse JSON from AI response');
  }
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanBase64Payload(raw: string): string {
  const idx = raw.indexOf(',');
  return raw.startsWith('data:') && idx !== -1 ? raw.slice(idx + 1) : raw;
}

async function callOpenAiCompatibleProvider(params: {
  provider: 'groq' | 'openrouter';
  apiKey: string;
  baseUrl: string;
  model: string;
  systemPrompt?: string;
  userPrompt: string;
  imageBase64?: string;
  mimeType?: string;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
}): Promise<{ text: string; promptTokens: number; outputTokens: number }> {
  const cleanImg = params.imageBase64 ? cleanBase64Payload(params.imageBase64) : undefined;
  const userContent: unknown = cleanImg
    ? [
        { type: 'text', text: params.userPrompt },
        {
          type: 'image_url',
          image_url: { url: `data:${params.mimeType || 'image/jpeg'};base64,${cleanImg}` },
        },
      ]
    : params.userPrompt;

  const messages: Array<{ role: string; content: unknown }> = [];
  if (params.systemPrompt) {
    messages.push({ role: 'system', content: params.systemPrompt });
  }
  messages.push({ role: 'user', content: userContent });

  const body: Record<string, unknown> = {
    model: params.model,
    messages,
    temperature: 0.1,
    response_format: { type: 'json_object' },
  };

  const res = await fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
      ...(params.extraHeaders || {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(params.timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(
      `${params.provider} HTTP ${res.status}: ${errText.slice(0, 180)}`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = json.choices?.[0]?.message?.content || '';
  return {
    text: content,
    promptTokens: Number(json.usage?.prompt_tokens || 0),
    outputTokens: Number(json.usage?.completion_tokens || 0),
  };
}

async function callGeminiJsonProvider(params: {
  apiKey: string;
  model: string;
  systemPrompt?: string;
  userPrompt: string;
  imageBase64?: string;
  mimeType?: string;
  geminiSchema?: Schema;
  timeoutMs: number;
}): Promise<{ text: string; promptTokens: number; outputTokens: number }> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const parts: Array<Record<string, unknown>> = [];
  if (params.imageBase64) {
    parts.push({
      inlineData: {
        mimeType: params.mimeType || 'image/jpeg',
        data: cleanBase64Payload(params.imageBase64),
      },
    });
  }
  parts.push({
    text: params.systemPrompt
      ? `${params.systemPrompt}\n\n${params.userPrompt}`
      : params.userPrompt,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const response = await ai.models.generateContent({
      model: params.model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        ...(params.geminiSchema ? { responseSchema: params.geminiSchema } : {}),
        abortSignal: controller.signal,
      },
    });

    return {
      text: response.text || '',
      promptTokens: Number(response.usageMetadata?.promptTokenCount || 0),
      outputTokens: Number(response.usageMetadata?.candidatesTokenCount || 0),
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface FailoverTransportOverrides {
  groq?: (opts: { model: string; hasImage: boolean }) => Promise<{
    text: string;
    promptTokens?: number;
    outputTokens?: number;
  }>;
  openrouter?: (opts: { model: string; hasImage: boolean }) => Promise<{
    text: string;
    promptTokens?: number;
    outputTokens?: number;
  }>;
  gemini?: (opts: { model: string; hasImage: boolean }) => Promise<{
    text: string;
    promptTokens?: number;
    outputTokens?: number;
  }>;
}

export async function executeJsonWithProviderFailover<T>(params: {
  task: AiTaskName;
  systemPrompt?: string;
  userPrompt: string;
  imageBase64?: string;
  mimeType?: string;
  geminiSchema?: Schema;
  validate: (rawParsed: unknown) => { ok: true; data: T } | { ok: false; error: string };
  providerOrderOverride?: AiProviderName[];
  transportOverrides?: FailoverTransportOverrides;
  skipEnvKeyCheck?: boolean;
}): Promise<ProviderJsonExecutionResult<T>> {
  const cfg = AI_MODEL_CONFIGS[params.task];
  const order = resolveConfiguredProviderOrder(params.providerOrderOverride);
  const attempts: ProviderFailoverAttempt[] = [];
  const hasImage = Boolean(params.imageBase64);
  let lastFailureMsg = 'All configured AI providers failed.';

  for (const provider of order) {
    if (isCircuitOpen(provider)) {
      attempts.push({
        provider,
        model: 'circuit_open',
        ok: false,
        latencyMs: 0,
        error: 'Circuit breaker open after repeated failures',
      });
      continue;
    }

    const apiKey =
      provider === 'groq'
        ? process.env.GROQ_API_KEY?.trim() || ''
        : provider === 'openrouter'
          ? process.env.OPENROUTER_API_KEY?.trim() || ''
          : process.env.GEMINI_API_KEY?.trim() || '';

    const hasTransportOverride = Boolean(params.transportOverrides?.[provider]);
    if (!apiKey && !hasTransportOverride && !params.skipEnvKeyCheck) {
      continue;
    }

    const modelsToTry: string[] =
      provider === 'groq'
        ? [
            hasImage
              ? process.env.GROQ_VISION_MODEL?.trim() || AI_PROVIDER_DEFAULTS.groq.visionModel
              : process.env.GROQ_TEXT_MODEL?.trim() || AI_PROVIDER_DEFAULTS.groq.textModel,
          ]
        : provider === 'openrouter'
          ? [
              hasImage
                ? process.env.OPENROUTER_VISION_MODEL?.trim() ||
                  AI_PROVIDER_DEFAULTS.openrouter.visionModel
                : process.env.OPENROUTER_TEXT_MODEL?.trim() ||
                  AI_PROVIDER_DEFAULTS.openrouter.textModel,
            ]
          : [cfg.primaryModel, ...cfg.fallbackModels];

    for (const model of modelsToTry) {
      let attemptCount = 0;
      const maxTries = provider === 'gemini' ? cfg.maxAttemptsPerModel : 2;
      while (attemptCount < maxTries) {
        attemptCount += 1;
        const t0 = Date.now();
        try {
          let rawResult: { text: string; promptTokens: number; outputTokens: number };
          const customFn = params.transportOverrides?.[provider];
          if (customFn) {
            const customRes = await customFn({ model, hasImage });
            rawResult = {
              text: customRes.text,
              promptTokens: customRes.promptTokens ?? 0,
              outputTokens: customRes.outputTokens ?? 0,
            };
          } else if (provider === 'groq') {
            rawResult = await callOpenAiCompatibleProvider({
              provider: 'groq',
              apiKey,
              baseUrl: AI_PROVIDER_DEFAULTS.groq.baseUrl,
              model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              imageBase64: params.imageBase64,
              mimeType: params.mimeType,
              timeoutMs: cfg.timeoutMs,
            });
          } else if (provider === 'openrouter') {
            rawResult = await callOpenAiCompatibleProvider({
              provider: 'openrouter',
              apiKey,
              baseUrl: AI_PROVIDER_DEFAULTS.openrouter.baseUrl,
              model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              imageBase64: params.imageBase64,
              mimeType: params.mimeType,
              timeoutMs: cfg.timeoutMs,
              extraHeaders: {
                'HTTP-Referer': process.env.VITE_PUBLIC_WEB_URL?.trim() || 'https://calothrix.app',
                'X-Title': 'Calothrix Nutrition',
              },
            });
          } else {
            rawResult = await callGeminiJsonProvider({
              apiKey,
              model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              imageBase64: params.imageBase64,
              mimeType: params.mimeType,
              geminiSchema: params.geminiSchema,
              timeoutMs: cfg.timeoutMs,
            });
          }

          const parsed = extractJsonFromModelText(rawResult.text);
          const validated = params.validate(parsed);
          if (!validated.ok) {
            throw new Error(validated.error);
          }

          const latencyMs = Date.now() - t0;
          recordProviderSuccess(provider);
          attempts.push({ provider, model, ok: true, latencyMs });
          return {
            data: validated.data,
            providerUsed: provider,
            modelUsed: model,
            promptTokens: rawResult.promptTokens,
            outputTokens: rawResult.outputTokens,
            latencyMs,
            attempts,
          };
        } catch (err) {
          const latencyMs = Date.now() - t0;
          const msg = err instanceof Error ? err.message : String(err);
          const status = (err as { status?: number })?.status;
          lastFailureMsg = `${provider}/${model}: ${msg}`;
          attempts.push({ provider, model, ok: false, latencyMs, error: msg.slice(0, 180) });

          const transient =
            (typeof status === 'number' && isRetryableHttpStatus(status)) ||
            /timeout|aborted|429|503|502|504|fetch failed|econnreset/i.test(msg);
          if (transient && attemptCount < maxTries) {
            await sleep(Math.min(1200, cfg.baseBackoffMs * attemptCount));
            continue;
          }
          recordProviderFailure(provider, msg);
          break;
        }
      }
    }
  }

  const noProvidersConfigured =
    attempts.length === 0 &&
    !process.env.GROQ_API_KEY?.trim() &&
    !process.env.OPENROUTER_API_KEY?.trim() &&
    !process.env.GEMINI_API_KEY?.trim();

  const err = new Error(
    noProvidersConfigured
      ? 'No AI provider keys are configured on the server (GROQ_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY).'
      : lastFailureMsg
  ) as Error & { statusCode?: number; attempts?: ProviderFailoverAttempt[] };
  err.statusCode = noProvidersConfigured ? 503 : 502;
  err.attempts = attempts;
  throw err;
}

export async function transcribeAudioWithProviderFailover(params: {
  audioBase64: string;
  mimeType: string;
  providerOrderOverride?: AiProviderName[];
}): Promise<ProviderAudioTranscriptionResult> {
  const order = resolveConfiguredProviderOrder(params.providerOrderOverride);
  const attempts: ProviderFailoverAttempt[] = [];
  const cleanB64 = cleanBase64Payload(params.audioBase64);
  let lastErr = 'Audio transcription failed.';

  for (const provider of order) {
    if (isCircuitOpen(provider)) continue;

    if (provider === 'groq') {
      const apiKey = process.env.GROQ_API_KEY?.trim();
      if (!apiKey) continue;
      const model = process.env.GROQ_AUDIO_MODEL?.trim() || AI_PROVIDER_DEFAULTS.groq.audioModel;
      const t0 = Date.now();
      try {
        const audioBuf = Buffer.from(cleanB64, 'base64');
        const ext = params.mimeType.includes('wav')
          ? 'wav'
          : params.mimeType.includes('mp4') || params.mimeType.includes('m4a')
            ? 'm4a'
            : params.mimeType.includes('ogg')
              ? 'ogg'
              : 'webm';
        const form = new FormData();
        form.append('file', new Blob([audioBuf], { type: params.mimeType || 'audio/webm' }), `meal.${ext}`);
        form.append('model', model);
        form.append(
          'prompt',
          'Transcribe the foods and quantities spoken in English or Indian English food terms.'
        );

        const res = await fetch(`${AI_PROVIDER_DEFAULTS.groq.baseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(22_000),
        });
        if (!res.ok) {
          throw new Error(`Groq audio HTTP ${res.status}`);
        }
        const json = (await res.json()) as { text?: string };
        const transcript = String(json.text || '').trim();
        if (!transcript) throw new Error('Empty audio transcript');
        const latencyMs = Date.now() - t0;
        recordProviderSuccess('groq');
        attempts.push({ provider: 'groq', model, ok: true, latencyMs });
        return { transcript, providerUsed: 'groq', modelUsed: model, latencyMs, attempts };
      } catch (err) {
        const latencyMs = Date.now() - t0;
        lastErr = err instanceof Error ? err.message : String(err);
        recordProviderFailure('groq', lastErr);
        attempts.push({ provider: 'groq', model, ok: false, latencyMs, error: lastErr.slice(0, 160) });
      }
    }

    if (provider === 'gemini') {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) continue;
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      for (const model of [AI_PROVIDER_DEFAULTS.gemini.audioModel, AI_PROVIDER_DEFAULTS.gemini.fastModel]) {
        const t0 = Date.now();
        try {
          const res = await ai.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: params.mimeType || 'audio/webm', data: cleanB64 } },
                  {
                    text: 'Transcribe the spoken meal description verbatim as plain text. Keep food names and quantities clear.',
                  },
                ],
              },
            ],
          });
          const transcript = String(res.text || '').trim();
          if (!transcript) throw new Error('Empty Gemini transcript');
          const latencyMs = Date.now() - t0;
          recordProviderSuccess('gemini');
          attempts.push({ provider: 'gemini', model, ok: true, latencyMs });
          return { transcript, providerUsed: 'gemini', modelUsed: model, latencyMs, attempts };
        } catch (err) {
          const latencyMs = Date.now() - t0;
          lastErr = err instanceof Error ? err.message : String(err);
          attempts.push({ provider: 'gemini', model, ok: false, latencyMs, error: lastErr.slice(0, 160) });
        }
      }
      recordProviderFailure('gemini', lastErr);
    }
  }

  throw new Error(lastErr);
}
