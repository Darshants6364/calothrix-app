import { Type } from '@google/genai';
import {
  validateWeeklySummaryRequest,
  validateWeeklySummaryResponse,
} from '../../src/shared/contracts/index.ts';
import { SAFETY_CALORIE_FLOORS } from '../../src/types/calotrix.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildWeeklySummaryPrompt } from '../ai/prompts.ts';

export async function generateWeeklyProgressSummary(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateWeeklySummaryRequest(params.body);
  const input = reqVal.ok
    ? reqVal.data
    : {
        weekStart: '',
        weekEnd: '',
        calorieTarget: 2000,
        proteinTarget: 120,
        avgCalories: 0,
        avgProtein: 0,
        workoutsCompleted: 0,
        foodDaysLogged: 0,
        proteinHitDays: 0,
      };

  let safetyState = {
    calorieFloorApplied: SAFETY_CALORIE_FLOORS.other,
    isMinor: false,
  };

  const result = await executeStructuredAiTask({
    task: 'weekly_summary',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: AI_PROMPT_VERSIONS.weekly_summary,
    rateLimit: {
      bucketPrefix: 'weekly_ai',
      maxRequests: 10,
      windowMs: 60_000,
      limitMessage: (sec) =>
        `Please wait ${sec}s before requesting another weekly summary.`,
    },
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited weekly summaries.`,
    fallbackErrorMessage: 'Failed to generate weekly summary.',
    buildRequest: ({ ai, modelName, callerProfile }) => {
      const currentYear = new Date().getFullYear();
      const age = callerProfile.birthYear ? currentYear - callerProfile.birthYear : null;
      const isMinor = age !== null && age < 18;
      const baseFloor = SAFETY_CALORIE_FLOORS[callerProfile.sex] ?? SAFETY_CALORIE_FLOORS.other;
      const calorieFloorApplied = isMinor ? Math.max(baseFloor, 1600) : baseFloor;
      const requestedCalTarget = Math.round(
        Number(input.calorieTarget) || callerProfile.calorieTarget || 2000
      );
      const safeCalorieTarget = Math.max(calorieFloorApplied, requestedCalTarget);

      safetyState = { calorieFloorApplied, isMinor };

      const prompt = buildWeeklySummaryPrompt({
        weekStart: input.weekStart,
        weekEnd: input.weekEnd,
        isMinor,
        calorieFloorApplied,
        safeCalorieTarget,
        goal: input.goal || 'fitness',
        proteinTarget: input.proteinTarget,
        avgCalories: input.avgCalories,
        avgProtein: input.avgProtein,
        foodDaysLogged: input.foodDaysLogged,
        proteinHitDays: input.proteinHitDays,
        workoutsCompleted: input.workoutsCompleted,
        latestWeightKg: input.latestWeightKg,
        weightDeltaKg: input.weightDeltaKg,
        checkInNotes: input.checkInNotes,
      });

      return ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: prompt.text }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              wins: { type: Type.ARRAY, items: { type: Type.STRING } },
              focusAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
              coachTip: { type: Type.STRING },
            },
            required: ['summary', 'wins', 'focusAreas', 'coachTip'],
          },
        },
      });
    },
    validateAndTransform: (rawParsed) => {
      const validated = validateWeeklySummaryResponse(rawParsed);
      if (!validated.ok) return validated;
      return {
        ok: true as const,
        data: {
          isAiGenerated: true as const,
          disclaimer: 'AI-generated, not medical advice',
          calorieFloorApplied: safetyState.calorieFloorApplied,
          isMinor: safetyState.isMinor,
          weekStart: input.weekStart,
          weekEnd: input.weekEnd,
          ...validated.data,
          generatedAt: new Date().toISOString(),
        },
      };
    },
  });

  return {
    statusCode: 200,
    body: {
      ...result.data,
      usage: result.usage,
      limits: result.limits,
    },
  };
}
