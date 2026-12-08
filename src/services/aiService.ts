import { matchFoodInCatalog } from '../data/catalog.ts';
import { trackEvent } from '../lib/analytics.ts';
import { getCurrentAppUser } from '../lib/supabase.ts';
import type {
  AiDetectedFoodItem,
  AiGeneratedDietPlan,
  AiGeneratedWorkoutPlan,
  AiImportedPlanDraft,
  DietGenerationRequestPayload,
  DietPlan,
  EquipmentProfile,
  FoodItem,
  MealSlot,
  RecoveryFeedbackInput,
  TrainerAiClientBrief,
  TrainerClientIntelligenceReport,
  WeeklyAiSummaryResult,
  WeeklySummaryRecord,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutProgressContextPayload,
} from '../types/calotrix.ts';
import type {
  AiAssistantChatRequestContract,
  AiAssistantChatResponseContract,
  TrainerBulkPlanRequestContract,
  TrainerBulkPlanResponseContract,
  TrainerCopilotRequestContract,
  TrainerCopilotResponseContract,
  WeeklyCoachingDecideRequestContract,
  WeeklyCoachingRunRequestContract,
} from '../shared/contracts/index.ts';
import {
  analyzeMealPhotoApi,
  chatWithAssistantApi,
  decideWeeklyCoachingApi,
  generateBulkTrainerPlansApi,
  generateDietPlanApi,
  generateTrainerClientIntelligenceApi,
  generateWeeklySummaryApi,
  generateWorkoutPlanApi,
  importPlanApi,
  runTrainerCopilotApi,
  runWeeklyCoachingApi,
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

  const uid = (await getCurrentAppUser())?.uid;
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
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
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

  const uid = (await getCurrentAppUser())?.uid;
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
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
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

  const uid = (await getCurrentAppUser())?.uid;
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
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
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
}): Promise<AiGeneratedWorkoutPlan> {
  const payload = await generateWorkoutPlanApi(params);

  const uid = (await getCurrentAppUser())?.uid;
  const itemCount = Array.isArray(payload.days) ? payload.days.length : 0;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'workout_plan',
      model: payload.usage.model,
      itemCount,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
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
    ...(payload.intelligenceMeta ? { intelligenceMeta: payload.intelligenceMeta } : {}),
  };
}

export async function chatWithAssistantAI(
  params: AiAssistantChatRequestContract
): Promise<AiAssistantChatResponseContract> {
  const payload = await chatWithAssistantApi(params);

  const uid = (await getCurrentAppUser())?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'assistant_chat',
      model: payload.usage.model,
      itemCount: payload.draft ? 1 : 0,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'assistant_chat', hasDraft: Boolean(payload.draft) });

  return {
    isAiGenerated: true,
    disclaimer: payload.disclaimer || 'AI-generated, not medical advice',
    reply: payload.reply,
    knownFactsUsed: Array.isArray(payload.knownFactsUsed) ? payload.knownFactsUsed : [],
    ...(payload.estimatesNote ? { estimatesNote: payload.estimatesNote } : {}),
    missingInfoQuestions: Array.isArray(payload.missingInfoQuestions) ? payload.missingInfoQuestions : [],
    suggestedFollowUps: Array.isArray(payload.suggestedFollowUps) ? payload.suggestedFollowUps : [],
    draft: payload.draft ?? null,
    contextSummary: payload.contextSummary,
  };
}

export async function generateDietPlanWithAI(
  params: DietGenerationRequestPayload
): Promise<AiGeneratedDietPlan> {
  const payload = await generateDietPlanApi(params);

  const uid = (await getCurrentAppUser())?.uid;
  const itemCount = Array.isArray(payload.days)
    ? payload.days.reduce((sum, d) => sum + (d.meals?.length || 0), 0)
    : 0;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      scanType: 'diet_plan',
      model: payload.usage.model,
      itemCount,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'diet_plan', itemCount });

  return {
    isAiGenerated: true,
    disclaimer: payload.disclaimer || 'AI-generated, not medical advice',
    calorieFloorApplied: payload.calorieFloorApplied,
    isMinor: payload.isMinor,
    title: payload.title,
    targetKcal: payload.targetKcal,
    targetProtein: payload.targetProtein,
    targetCarbs: payload.targetCarbs,
    targetFat: payload.targetFat,
    targetFiberG: payload.targetFiberG,
    isVegetarian: Boolean(payload.isVegetarian),
    days: Array.isArray(payload.days) ? payload.days : [],
    intelligenceMeta: payload.intelligenceMeta,
  };
}

export async function generateTrainerClientIntelligenceWithAI(params: {
  clientId: string;
  localDate?: string;
}): Promise<{
  brief: TrainerAiClientBrief;
  report: TrainerClientIntelligenceReport;
}> {
  const payload = await generateTrainerClientIntelligenceApi(params);

  const uid = (await getCurrentAppUser())?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      trainerId: payload.usage.trainerId || uid,
      scanType: 'trainer_client_intelligence',
      model: payload.usage.model,
      itemCount: payload.brief?.recommendedCoachingMoves?.length || 1,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'trainer_client_intelligence', itemCount: 1 });

  return {
    brief: payload.brief,
    report: payload.report,
  };
}

export async function runTrainerCopilotWithAI(
  params: TrainerCopilotRequestContract
): Promise<TrainerCopilotResponseContract> {
  const payload = await runTrainerCopilotApi(params);

  const uid = (await getCurrentAppUser())?.uid;
  if (uid && payload.usage) {
    recordAiScanLog({
      userId: uid,
      trainerId: payload.usage.trainerId || uid,
      scanType: 'trainer_copilot',
      model: payload.usage.model,
      itemCount: payload.draft ? 1 : 0,
      promptTokens: payload.usage.promptTokens,
      outputTokens: payload.usage.outputTokens,
      estimatedCostUsd: payload.usage.estimatedCostUsd,
      estimatedCostInr: payload.usage.estimatedCostInr,
      latencyMs: payload.usage.latencyMs,
      status: payload.usage.status || 'success',
      quotaConsumed: payload.usage.quotaConsumed,
    }).catch(() => {});
  }
  trackEvent('ai_scan', { scanType: 'trainer_copilot', intent: payload.intent });

  return {
    isAiGenerated: true,
    advisoryOnly: true,
    privateNotesExcluded: true,
    disclaimer: payload.disclaimer,
    intent: payload.intent,
    reply: payload.reply,
    ...(payload.clientId ? { clientId: payload.clientId } : {}),
    ...(payload.clientName ? { clientName: payload.clientName } : {}),
    knownFactsUsed: Array.isArray(payload.knownFactsUsed) ? payload.knownFactsUsed : [],
    ...(payload.hiddenScopesNotice ? { hiddenScopesNotice: payload.hiddenScopesNotice } : {}),
    suggestedFollowUps: Array.isArray(payload.suggestedFollowUps) ? payload.suggestedFollowUps : [],
    draft: payload.draft ?? null,
  };
}

export async function generateBulkTrainerPlansWithAI(
  params: TrainerBulkPlanRequestContract
): Promise<TrainerBulkPlanResponseContract> {
  const payload = await generateBulkTrainerPlansApi(params);
  trackEvent('ai_scan', {
    scanType: 'trainer_bulk_plans',
    planKind: payload.planKind,
    count: payload.drafts.length,
  });
  return payload;
}

export async function runWeeklyAdaptiveCoachingWithAI(
  params: WeeklyCoachingRunRequestContract = {}
): Promise<{
  summary: WeeklySummaryRecord;
  draftDietPlan: DietPlan | null;
  draftWorkoutPlan: WorkoutPlan | null;
  idempotentHit: boolean;
}> {
  const payload = await runWeeklyCoachingApi(params);
  trackEvent('ai_scan', {
    scanType: 'weekly_adaptive',
    decision: payload.summary.decision,
    idempotentHit: payload.idempotentHit,
  });
  return payload;
}

export async function decideWeeklyAdaptiveCoachingWithAI(
  params: WeeklyCoachingDecideRequestContract
): Promise<{
  summary: WeeklySummaryRecord;
  activatedDietPlan: DietPlan | null;
  activatedWorkoutPlan: WorkoutPlan | null;
}> {
  const payload = await decideWeeklyCoachingApi(params);
  trackEvent('ai_scan', {
    scanType: 'weekly_adaptive_decision',
    action: params.action,
  });
  return payload;
}




