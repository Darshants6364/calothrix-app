import { trackEvent } from '../lib/analytics.ts';
import { matchFoodInCatalog } from '../data/catalog.ts';
import { auth } from '../lib/firebase.ts';
import {
  AiDetectedFoodItem,
  AiImportedPlanDraft,
  FoodItem,
  MealSlot,
  WeeklyAiSummaryResult,
} from '../types/calotrix.ts';
import { recordAiScanLog } from './firestoreService.ts';

interface AiUsageInfo {
  model: string;
  promptTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use AI features.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

export async function analyzeMealPhotoWithAI(params: {
  imageBase64: string;
  mimeType: string;
  mealSlot: MealSlot;
  scanMode?: 'food' | 'label';
  catalogFoods?: FoodItem[];
}): Promise<{ mealSummary: string; items: AiDetectedFoodItem[] }> {
  const headers = await getBearerHeader();
  const res = await fetch('/api/ai/analyze-meal-photo', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      mealSlot: params.mealSlot,
      scanMode: params.scanMode || 'food',
    }),
  });

  const payload = (await res.json()) as {
    mealSummary: string;
    items: AiDetectedFoodItem[];
    usage?: AiUsageInfo;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || 'Could not analyze meal photo.');
  }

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
  const headers = await getBearerHeader();
  const res = await fetch('/api/ai/import-plan', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  const payload = (await res.json()) as AiImportedPlanDraft & {
    usage?: AiUsageInfo;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || 'Could not parse the uploaded plan.');
  }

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
  const headers = await getBearerHeader();
  const res = await fetch('/api/ai/weekly-summary', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  const payload = (await res.json()) as WeeklyAiSummaryResult & {
    usage?: AiUsageInfo;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || 'Could not generate weekly AI summary.');
  }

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
