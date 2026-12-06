import { matchFoodInCatalog } from '../data/catalog.ts';
import { trackEvent } from '../lib/analytics.ts';
import { auth } from '../lib/firebase.ts';
import type {
  AiDetectedFoodItem,
  AiGeneratedWorkoutPlan,
  AiImportedPlanDraft,
  FoodItem,
  MealSlot,
  WeeklyAiSummaryResult,
  WorkoutProgressContextPayload,
} from '../types/calotrix.ts';
import {
  analyzeMealPhotoApi,
  generateWeeklySummaryApi,
  generateWorkoutPlanApi,
  importPlanApi,
} from './api/aiApi.ts';
import { recordAiScanLog } from './firestoreService.ts';

export async function analyzeMealPhotoWithAI(params: {
  imageBase64: string;
  mimeType: string;
  mealSlot: MealSlot;
  scanMode?: 'food' | 'label';
  catalogFoods?: FoodItem[];
}): Promise<{ mealSummary: string; items: AiDetectedFoodItem[] }> {
  const payload = await analyzeMealPhotoApi({
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    mealSlot: params.mealSlot,
    scanMode: params.scanMode,
  });

  const enrichedItems = (payload.items || []).map((item) => {
    if (!params.catalogFoods?.length) {
      return { ...item, isEstimate: item.isEstimate ?? !item.matchedFoodId };
    }
    const match = matchFoodInCatalog(item.name, params.catalogFoods);
    if (match.food && match.confidence >= 0.65) {
      return {
        ...item,
        matchedFoodId: match.food.id,
        matchedFoodName: match.food.name,
        isEstimate: !match.food.verified,
      };
    }
    return {
      ...item,
      ...(match.food ? { matchedFoodId: match.food.id, matchedFoodName: match.food.name } : {}),
      isEstimate: true,
    };
  });

  const unmatchedFoods = enrichedItems
    .filter((it) => !it.matchedFoodId)
    .map((it) => it.name.trim().slice(0, 100))
    .filter(Boolean)
    .slice(0, 20);

  const uid = auth.currentUser?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'meal_photo',
      model: payload.usage.model,
      itemCount: enrichedItems.length,
      ...(unmatchedFoods.length > 0 ? { unmatchedFoods } : {}),
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'meal_photo', itemCount: enrichedItems.length });

  return {
    mealSummary: payload.mealSummary,
    items: enrichedItems,
  };
}

export async function importPlanWithAI(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  planType?: 'auto' | 'diet' | 'workout';
}): Promise<AiImportedPlanDraft> {
  const payload = await importPlanApi(params);

  const uid = auth.currentUser?.uid;
  const itemCount =
    payload.detectedType === 'workout'
      ? payload.workoutDays?.length || 0
      : payload.meals?.length || 0;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'import_plan',
      model: payload.usage.model,
      itemCount,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'import_plan', itemCount });

  return payload;
}

export async function generateWeeklySummaryWithAI(params: {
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
}): Promise<WeeklyAiSummaryResult> {
  const payload = await generateWeeklySummaryApi(params);

  const uid = auth.currentUser?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'weekly_summary',
      model: payload.usage.model,
      itemCount: 1,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'weekly_summary', itemCount: 1 });

  return {
    isAiGenerated: true,
    disclaimer: payload.disclaimer || 'AI-generated, not medical advice',
    calorieFloorApplied: payload.calorieFloorApplied,
    isMinor: payload.isMinor,
    weekStart: payload.weekStart || params.weekStart,
    weekEnd: payload.weekEnd || params.weekEnd,
    summary: payload.summary,
    wins: Array.isArray(payload.wins) ? payload.wins : [],
    focusAreas: Array.isArray(payload.focusAreas) ? payload.focusAreas : [],
    coachTip: payload.coachTip || '',
    generatedAt: payload.generatedAt || new Date().toISOString(),
  };
}

export async function generateWorkoutPlanWithAI(params: {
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
}): Promise<AiGeneratedWorkoutPlan> {
  const payload = await generateWorkoutPlanApi(params);

  const uid = auth.currentUser?.uid;
  const itemCount = Array.isArray(payload.days) ? payload.days.length : 0;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'import_plan',
      model: payload.usage.model,
      itemCount,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'workout_plan', itemCount });

  return {
    isAiGenerated: true,
    disclaimer: payload.disclaimer || 'AI-generated, not medical advice',
    isMinor: payload.isMinor,
    weekNumber: payload.weekNumber || params.progressContext?.weekNumber || 1,
    planAction: payload.planAction === 'continue' ? 'continue' : 'update',
    adaptationNote: payload.adaptationNote,
    title: payload.title,
    goalTag: payload.goalTag,
    level: payload.level,
    weeksCount: payload.weeksCount || 1,
    coachSummary: payload.coachSummary || '',
    days: Array.isArray(payload.days) ? payload.days : [],
  };
}
