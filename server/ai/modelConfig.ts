export type AiTaskName =
  | 'meal_photo'
  | 'meal_text_voice'
  | 'food_query_resolve'
  | 'label_scan'
  | 'barcode_ocr'
  | 'import_plan'
  | 'weekly_summary'
  | 'workout_plan'
  | 'assistant_chat'
  | 'diet_plan'
  | 'trainer_client_intelligence'
  | 'trainer_copilot'
  | 'weekly_adaptive_coaching';

export type AiProviderName = 'groq' | 'openrouter' | 'gemini';

export interface AiModelConfig {
  primaryModel: string;
  fallbackModels: string[];
  timeoutMs: number;
  maxAttemptsPerModel: number;
  baseBackoffMs: number;
}

export const DEFAULT_AI_PROVIDER_ORDER: AiProviderName[] = [
  'groq',
  'openrouter',
  'gemini',
];

export const AI_PROVIDER_DEFAULTS = {
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    textModel: 'llama-3.3-70b-versatile',
    visionModel: 'llama-3.2-90b-vision-preview',
    audioModel: 'whisper-large-v3-turbo',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    textModel: 'google/gemini-2.0-flash-001',
    visionModel: 'google/gemini-2.0-flash-001',
  },
  gemini: {
    textModel: 'gemini-4-hydrogen',
    visionModel: 'gemini-4-hydrogen',
    fastModel: 'gemini-3.5-flash-lite',
    audioModel: 'gemini-3.5-transcribe',
  },
} as const;

export const AI_MODEL_CONFIGS: Record<AiTaskName, AiModelConfig> = {
  meal_photo: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 28_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  meal_text_voice: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 22_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 500,
  },
  food_query_resolve: {
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen'],
    timeoutMs: 14_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 400,
  },
  label_scan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 24_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 550,
  },
  barcode_ocr: {
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen'],
    timeoutMs: 16_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 450,
  },
  import_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 32_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  weekly_summary: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 24_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  workout_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 35_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  assistant_chat: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 35_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  diet_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 34_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  trainer_client_intelligence: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 30_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  trainer_copilot: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 36_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  weekly_adaptive_coaching: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
    timeoutMs: 30_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
};

export const MODEL_TOKEN_RATES_USD_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 0.15, output: 0.6 },
  'gemini-3.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-3.5-transcribe': { input: 0.1, output: 0.4 },
};

export const USD_TO_INR_RATE = 85;
