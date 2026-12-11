import type {
  AiAssistantChatRequestContract,
  AiAssistantChatResponseContract,
  TrainerBulkPlanRequestContract,
  TrainerBulkPlanResponseContract,
  TrainerCopilotRequestContract,
  TrainerCopilotResponseContract,
  WeeklyCoachingDecideRequestContract,
  WeeklyCoachingRunRequestContract,
} from '../../shared/contracts/index.ts';
import type {
  AiDetectedFoodItem,
  AiGeneratedDietPlan,
  AiGeneratedWorkoutPlan,
  AiImportedPlanDraft,
  DietGenerationRequestPayload,
  DietPlan,
  EquipmentProfile,
  FoodQueryResolution,
  MealSlot,
  RecoveryFeedbackInput,
  TrainerAiClientBrief,
  TrainerClientIntelligenceReport,
  WeeklyAdaptationJobRecord,
  WeeklyAiSummaryResult,
  WeeklySummaryRecord,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutProgressContextPayload,
} from '../../types/calotrix.ts';
import { apiRequest } from './apiClient.ts';

export interface AiUsageInfo {
  model: string;
  promptVersion?: string;
  promptTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  latencyMs?: number;
  trainerId?: string;
  status?: 'success' | 'failure';
  quotaConsumed?: boolean;
}

export async function analyzeMealPhotoApi(params: {
  imageBase64: string;
  mimeType: string;
  mealSlot: MealSlot;
  scanMode?: 'food' | 'label';
}): Promise<{ mealSummary: string; items: AiDetectedFoodItem[]; usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/analyze-meal-photo', {
    method: 'POST',
    body: {
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      mealSlot: params.mealSlot,
      scanMode: params.scanMode || 'food',
    },
    fallbackError: 'Could not analyze meal photo.',
  });
}

export async function analyzeMealApi(params: {
  mode: 'photo' | 'voice' | 'text';
  mealSlot: MealSlot;
  text?: string;
  audioBase64?: string;
  imageBase64?: string;
  mimeType?: string;
  scanMode?: 'food' | 'label';
}): Promise<{
  mode?: string;
  transcript?: string;
  mealSummary: string;
  items: AiDetectedFoodItem[];
  unmatchedFoods?: string[];
  providerUsed?: string;
  modelUsed?: string;
  usage?: AiUsageInfo;
}> {
  return apiRequest('/api/ai/analyze-meal', {
    method: 'POST',
    body: params,
    timeoutMs: 28_000,
    fallbackError: 'Could not analyze meal.',
  });
}

export async function resolveFoodQueryAiApi(params: {
  query: string;
  mealSlot?: string;
  recentQueries?: string[];
}): Promise<
  FoodQueryResolution & {
    aiInvoked?: boolean;
    providerUsed?: string;
    modelUsed?: string;
    aiError?: string;
  }
> {
  return apiRequest('/api/ai/food-query-resolve', {
    method: 'POST',
    body: params,
    timeoutMs: 16_000,
    fallbackError: 'Could not interpret food query.',
  });
}

export async function importPlanApi(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  planType?: 'auto' | 'diet' | 'workout';
}): Promise<AiImportedPlanDraft & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/import-plan', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not parse the uploaded plan.',
  });
}

export async function generateWeeklySummaryApi(params: {
  weekStart: string;
  weekEnd: string;
  goal?: string;
  calorieTarget: number;
  proteinTarget: number;
  avgCalories: number;
  avgProtein: number;
  workoutsCompleted: number;
  foodDaysLogged: number;
  proteinHitDays: number;
  latestWeightKg?: number;
  weightDeltaKg?: number;
  checkInNotes?: string;
}): Promise<WeeklyAiSummaryResult & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/weekly-summary', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate weekly AI summary.',
  });
}

export async function generateWorkoutPlanApi(params: {
  goal?: string;
  progressRate?: string;
  activityLevel?: string;
  trainingType?: string;
  trainingDaysPerWeek?: number;
  workoutDurationMin?: number;
  weightKg?: number;
  heightCm?: number;
  bodyFatPct?: number;
  trainingPlace?: string;
  injuries?: string;
  experienceLevel?: WorkoutExperienceLevel | 'Beginner' | 'Intermediate' | 'Advanced' | 'Custom';
  equipmentProfile?: EquipmentProfile;
  availableEquipment?: string[];
  preferredStyle?: string;
  availableDays?: string[];
  musclePriorities?: string[];
  preferredExercises?: string[];
  dislikedExercises?: string[];
  recoveryFeedback?: RecoveryFeedbackInput;
  naturalLanguagePrompt?: string;
  progressContext?: WorkoutProgressContextPayload;
}): Promise<AiGeneratedWorkoutPlan & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/generate-workout-plan', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate AI workout plan.',
  });
}

export async function chatWithAssistantApi(
  params: AiAssistantChatRequestContract
): Promise<AiAssistantChatResponseContract & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/assistant', {
    method: 'POST',
    body: params,
    fallbackError: 'AI Fitness Coach could not respond right now.',
  });
}

export async function generateDietPlanApi(
  params: DietGenerationRequestPayload
): Promise<AiGeneratedDietPlan & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/generate-diet-plan', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate AI diet plan.',
  });
}

export async function generateTrainerClientIntelligenceApi(params: {
  clientId: string;
  localDate?: string;
}): Promise<{
  brief: TrainerAiClientBrief;
  report: TrainerClientIntelligenceReport;
  usage?: AiUsageInfo;
}> {
  return apiRequest('/api/ai/trainer-client-intelligence', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate AI client intelligence brief.',
  });
}

export async function runTrainerCopilotApi(
  params: TrainerCopilotRequestContract
): Promise<TrainerCopilotResponseContract & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/trainer-copilot', {
    method: 'POST',
    body: params,
    fallbackError: 'Trainer AI Copilot could not respond right now.',
  });
}

export async function generateBulkTrainerPlansApi(
  params: TrainerBulkPlanRequestContract
): Promise<TrainerBulkPlanResponseContract> {
  return apiRequest('/api/ai/trainer-bulk-plans', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate bulk personalized client plans.',
  });
}

export async function runWeeklyCoachingApi(
  params: WeeklyCoachingRunRequestContract = {}
): Promise<{
  summary: WeeklySummaryRecord;
  draftDietPlan: DietPlan | null;
  draftWorkoutPlan: WorkoutPlan | null;
  idempotentHit: boolean;
}> {
  return apiRequest('/api/weekly-coaching/run', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not run weekly adaptive coaching review.',
  });
}

export async function decideWeeklyCoachingApi(
  params: WeeklyCoachingDecideRequestContract
): Promise<{
  summary: WeeklySummaryRecord;
  activatedDietPlan: DietPlan | null;
  activatedWorkoutPlan: WorkoutPlan | null;
}> {
  return apiRequest('/api/weekly-coaching/decide', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not save your weekly coaching decision.',
  });
}

export async function fetchWeeklyCoachingJobStatusApi(userId?: string): Promise<{
  ok: boolean;
  userId: string;
  jobs: WeeklyAdaptationJobRecord[];
}> {
  const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
  return apiRequest(`/api/jobs/weekly-coaching/status${qs}`, {
    method: 'GET',
    fallbackError: 'Could not load weekly adaptive schedule status.',
  });
}




