import type {
  AiDetectedFoodItem,
  AiGeneratedWorkoutPlan,
  AiImportedPlanDraft,
  MealSlot,
  WeeklyAiSummaryResult,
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
  experienceLevel?: 'Beginner' | 'Intermediate' | 'Advanced';
  progressContext?: WorkoutProgressContextPayload;
}): Promise<AiGeneratedWorkoutPlan & { usage?: AiUsageInfo }> {
  return apiRequest('/api/ai/generate-workout-plan', {
    method: 'POST',
    body: params,
    fallbackError: 'Could not generate AI workout plan.',
  });
}
