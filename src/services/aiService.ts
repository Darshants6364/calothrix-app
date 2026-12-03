import { trackEvent } from '../lib/analytics.ts';
import { auth } from '../lib/firebase.ts';
import { AiDetectedFoodItem, AiImportedPlanDraft, MealSlot } from '../types/calotrix.ts';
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
}): Promise<{ mealSummary: string; items: AiDetectedFoodItem[] }> {
  const headers = await getBearerHeader();
  const res = await fetch('/api/ai/analyze-meal-photo', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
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

  const uid = auth.currentUser?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'meal_photo',
      model: payload.usage.model,
      itemCount: payload.items?.length || 0,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'meal_photo', itemCount: payload.items?.length || 0 });

  return payload;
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
