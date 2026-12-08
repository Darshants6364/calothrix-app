export type AiTaskName =
  | 'meal_photo'
  | 'import_plan'
  | 'weekly_summary'
  | 'workout_plan'
  | 'assistant_chat'
  | 'diet_plan'
  | 'trainer_client_intelligence'
  | 'trainer_copilot'
  | 'weekly_adaptive_coaching';

export interface AiModelConfig {
  primaryModel: string;
  fallbackModels: string[];
  timeoutMs: number;
  maxAttemptsPerModel: number;
  baseBackoffMs: number;
}

export const AI_MODEL_CONFIGS: Record<AiTaskName, AiModelConfig> = {
  meal_photo: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 28_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  import_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 32_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  weekly_summary: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 24_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  workout_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 35_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  assistant_chat: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 35_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  diet_plan: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 34_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  trainer_client_intelligence: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 30_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  trainer_copilot: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 36_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
  weekly_adaptive_coaching: {
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.1-flash-lite'],
    timeoutMs: 30_000,
    maxAttemptsPerModel: 2,
    baseBackoffMs: 650,
  },
};

export const MODEL_TOKEN_RATES_USD_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 0.15, output: 0.6 },
  'gemini-3.1-flash-lite': { input: 0.1, output: 0.4 },
};

export const USD_TO_INR_RATE = 85;
