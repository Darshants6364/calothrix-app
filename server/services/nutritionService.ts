import { Type } from '@google/genai';
import { VERIFIED_INDIAN_FOODS, matchFoodInCatalog } from '../../src/data/catalog.ts';
import {
  fail,
  isPlainObject,
  ok,
  validateGenerateDietPlanRequest,
  validateImportPlanRequest,
  validateMealPhotoRequest,
} from '../../src/shared/contracts/index.ts';
import {
  SAFETY_CALORIE_FLOORS,
  type ActivityLevel,
  type AiGeneratedDietPlan,
  type BiologicalSex,
  type DietCustomizationLevel,
  type DietMealSlotItem,
  type DietPlanDay,
  type FitnessGoal,
  type MealLog,
  type MealSlot,
  type PreparationState,
  type ProgressRate,
  type TrainingType,
  type UserProfile,
} from '../../src/types/calotrix.ts';
import {
  calculateNutritionPlan,
  FITNESS_GOAL_META,
} from '../../src/utils/nutritionCalculator.ts';
import {
  analyzeNutritionIntelligence,
  classifyFoodIntelligence,
  estimateFoodFiberG,
  findSmartMealSubstitutions,
  inferPreparationState,
  isFoodCompatibleWithProfile,
  isTextCompatibleWithDietAndAllergies,
  normalizeAllergenList,
  normalizeDietaryPreference,
  type UserNutritionPreferences,
} from '../../src/utils/nutritionIntelligence.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import {
  buildDietPlanPrompt,
  buildMealPhotoPrompt,
  buildPlanImportPrompt,
} from '../ai/prompts.ts';
import { isSupabaseConfigured } from '../../src/lib/supabaseAdmin.ts';
import { getTableRowByKey, queryTableRows, upsertTableRow } from '../config/supabaseStore.ts';
import { checkUserRateLimit } from './aiUsageService.ts';

const VALID_MEAL_SLOTS: MealSlot[] = [
  'early_morning',
  'breakfast',
  'mid_morning',
  'lunch',
  'snack',
  'pre_workout',
  'post_workout',
  'dinner',
  'bedtime',
];

const DEFAULT_SLOTS_BY_COUNT: Record<number, { slot: MealSlot; slotLabel: string; timeLabel: string }[]> = {
  2: [
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:00 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:00 pm' },
  ],
  3: [
    { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am' },
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:00 pm' },
  ],
  4: [
    { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am' },
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm' },
    { slot: 'snack', slotLabel: 'Evening Snack', timeLabel: '5:00 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:30 pm' },
  ],
  5: [
    { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:00 am' },
    { slot: 'mid_morning', slotLabel: 'Mid-Morning', timeLabel: '11:00 am' },
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm' },
    { slot: 'snack', slotLabel: 'Evening Snack', timeLabel: '5:00 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:30 pm' },
  ],
  6: [
    { slot: 'early_morning', slotLabel: 'Early Morning', timeLabel: '7:00 am' },
    { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am' },
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm' },
    { slot: 'pre_workout', slotLabel: 'Pre-Workout', timeLabel: '4:45 pm' },
    { slot: 'post_workout', slotLabel: 'Post-Workout', timeLabel: '6:30 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:45 pm' },
  ],
  7: [
    { slot: 'early_morning', slotLabel: 'Early Morning', timeLabel: '6:45 am' },
    { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am' },
    { slot: 'mid_morning', slotLabel: 'Mid-Morning', timeLabel: '11:15 am' },
    { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm' },
    { slot: 'pre_workout', slotLabel: 'Pre-Workout', timeLabel: '4:45 pm' },
    { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:00 pm' },
    { slot: 'bedtime', slotLabel: 'Bedtime', timeLabel: '10:00 pm' },
  ],
};

function normalizePrepState(raw: unknown, foodName: string): PreparationState {
  if (raw === 'raw' || raw === 'cooked' || raw === 'dry' || raw === 'ready') {
    return raw;
  }
  return inferPreparationState(foodName);
}

function normalizeSlot(raw: unknown, fallbackSlot: MealSlot): MealSlot {
  if (typeof raw === 'string') {
    const clean = raw.toLowerCase().trim() as MealSlot;
    if (VALID_MEAL_SLOTS.includes(clean)) return clean;
  }
  return fallbackSlot;
}

export function hardenAndValidateDietPlan(params: {
  rawParsed: Record<string, unknown>;
  goal: string;
  customizationLevel: DietCustomizationLevel;
  dietType: string;
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  calorieFloorApplied: number;
  isMinor: boolean;
  mealsPerDay: number;
  preferences: UserNutritionPreferences;
  titleFallback?: string;
}): AiGeneratedDietPlan {
  const safeTargetKcal = Math.max(params.calorieFloorApplied, Math.round(params.targetKcal || 2000));
  const safeProtein = Math.max(40, Math.round(params.targetProtein || 120));
  const safeCarbs = Math.max(50, Math.round(params.targetCarbs || 220));
  const safeFat = Math.max(25, Math.round(params.targetFat || 65));
  const safeFiber = Math.max(15, Math.round(params.targetFiberG || 28));
  const mealsCount = Math.max(2, Math.min(7, Math.round(params.mealsPerDay || 4)));
  const slotTemplates = DEFAULT_SLOTS_BY_COUNT[mealsCount] || DEFAULT_SLOTS_BY_COUNT[4];

  const normalizedDiet = normalizeDietaryPreference(params.dietType);
  const qualityWarnings: string[] = [];
  let totalItems = 0;
  let verifiedItems = 0;

  const rawDaysInput = Array.isArray(params.rawParsed.days) ? params.rawParsed.days.slice(0, 7) : [];
  const rawDays =
    rawDaysInput.length > 0
      ? rawDaysInput
      : [
          {
            dayIndex: 0,
            label: 'Day 1 · Balanced Indian Menu',
            meals: [],
          },
        ];

  const days: DietPlanDay[] = rawDays.map((dayRaw, dIdx) => {
    const dayObj = isPlainObject(dayRaw) ? dayRaw : {};
    const rawMeals = Array.isArray(dayObj.meals) ? dayObj.meals.slice(0, mealsCount) : [];

    // Pad with safe catalog defaults if LLM returned fewer meals than mealsPerDay
    const paddedSourceMeals: Array<Record<string, unknown>> = [];
    for (let mIdx = 0; mIdx < mealsCount; mIdx += 1) {
      const candidate = rawMeals[mIdx];
      if (isPlainObject(candidate)) {
        paddedSourceMeals.push(candidate);
      } else {
        const tpl = slotTemplates[mIdx] || slotTemplates[slotTemplates.length - 1];
        const share = Number((1 / mealsCount).toFixed(2));
        const fallbackFood = findSmartMealSubstitutions({
          sourceName: `fallback-${dIdx}-${mIdx}`,
          targetCalories: Math.round(safeTargetKcal * share),
          targetProtein: Math.round(safeProtein * share),
          targetCarbs: Math.round(safeCarbs * share),
          targetFat: Math.round(safeFat * share),
          targetFiber: Math.round(safeFiber * share),
          slot: tpl.slot,
          catalogFoods: VERIFIED_INDIAN_FOODS,
          preferences: params.preferences,
          limit: 1,
        })[0];
        paddedSourceMeals.push({
          slot: tpl.slot,
          slotLabel: tpl.slotLabel,
          timeLabel: tpl.timeLabel,
          summary: fallbackFood ? `${fallbackFood.name} (${fallbackFood.servingLabel})` : 'Balanced home meal',
          calories: fallbackFood?.calories ?? Math.round(safeTargetKcal * share),
          protein: fallbackFood?.protein ?? Math.round(safeProtein * share),
          carbs: fallbackFood?.carbs ?? Math.round(safeCarbs * share),
          fat: fallbackFood?.fat ?? Math.round(safeFat * share),
          fiber: fallbackFood?.fiber ?? Math.round(safeFiber * share),
          preparationState: fallbackFood?.preparationState || 'cooked',
        });
      }
    }

    let meals: DietMealSlotItem[] = paddedSourceMeals.map((mRaw, mIdx) => {
      const tpl = slotTemplates[mIdx] || slotTemplates[slotTemplates.length - 1];
      const slot = normalizeSlot(mRaw.slot, tpl.slot);
      const slotLabel = String(mRaw.slotLabel || tpl.slotLabel).slice(0, 50);
      const timeLabel = String(mRaw.timeLabel || tpl.timeLabel).slice(0, 20);
      let summary = String(mRaw.summary || 'Balanced meal').trim().slice(0, 280);
      let calories = Math.max(80, Math.round(Number(mRaw.calories) || Math.round(safeTargetKcal / mealsCount)));
      let protein = Math.max(0, Math.round(Number(mRaw.protein) || 15));
      let carbs = Math.max(0, Math.round(Number(mRaw.carbs) || 35));
      let fat = Math.max(0, Math.round(Number(mRaw.fat) || 10));
      let fiber =
        typeof mRaw.fiber === 'number' && Number.isFinite(mRaw.fiber)
          ? Number(Math.max(0, mRaw.fiber).toFixed(1))
          : estimateFoodFiberG({
              name: summary,
              servingLabel: '1 serving',
              calories,
              protein,
              carbs,
              fat,
            });
      let prepState = normalizePrepState(mRaw.preparationState, summary);
      let matchedFoodId: string | undefined;
      let reliabilityLabel: DietMealSlotItem['reliabilityLabel'] = 'ai_estimate';
      let isEstimate = true;

      // 1. Check compatibility with strict dietary rules, allergies, & dislikes
      const compat = isTextCompatibleWithDietAndAllergies(summary, undefined, params.preferences);
      if (!compat.compatible) {
        const sub = findSmartMealSubstitutions({
          sourceName: summary,
          targetCalories: calories,
          targetProtein: protein,
          targetCarbs: carbs,
          targetFat: fat,
          targetFiber: fiber,
          slot,
          catalogFoods: VERIFIED_INDIAN_FOODS,
          preferences: params.preferences,
          limit: 1,
        })[0];

        if (sub) {
          qualityWarnings.push(
            `Replaced "${summary.slice(0, 48)}" (${compat.reasons[0] || 'restricted'}) with safe option "${sub.name}".`
          );
          summary = `${sub.name} (${sub.servingLabel})`;
          calories = sub.calories;
          protein = sub.protein;
          carbs = sub.carbs;
          fat = sub.fat;
          fiber = sub.fiber;
          prepState = sub.preparationState;
          matchedFoodId = sub.foodId;
          reliabilityLabel = sub.reliabilityLabel;
          isEstimate = sub.isEstimate;
        }
      } else {
        const match = matchFoodInCatalog(summary, VERIFIED_INDIAN_FOODS);
        if (match.food && match.confidence >= 0.68) {
          matchedFoodId = match.food.id;
          reliabilityLabel = match.food.verified ? 'verified_catalog' : 'deterministic_estimate';
          isEstimate = !match.food.verified;
          if (!(typeof mRaw.fiber === 'number' && Number.isFinite(mRaw.fiber) && mRaw.fiber > 0)) {
            fiber = estimateFoodFiberG(match.food);
          }
        }
      }

      totalItems += 1;
      if (reliabilityLabel === 'verified_catalog') verifiedItems += 1;

      // 2. Filter alternatives strictly by diet & allergies too
      const rawAlts = Array.isArray(mRaw.alternatives)
        ? mRaw.alternatives.map((a) => String(a || '').trim()).filter(Boolean)
        : [];
      const safeAlts = rawAlts
        .filter((alt) => isTextCompatibleWithDietAndAllergies(alt, undefined, params.preferences).compatible)
        .slice(0, 2);

      if (safeAlts.length === 0) {
        const autoAlts = findSmartMealSubstitutions({
          sourceName: summary,
          targetCalories: calories,
          targetProtein: protein,
          targetCarbs: carbs,
          targetFat: fat,
          targetFiber: fiber,
          slot,
          catalogFoods: VERIFIED_INDIAN_FOODS,
          preferences: params.preferences,
          limit: 2,
        });
        for (const a of autoAlts) {
          safeAlts.push(`${a.name} (${a.servingLabel})`);
        }
      }

      return {
        slot,
        slotLabel,
        timeLabel,
        summary,
        calories,
        protein,
        carbs,
        fat,
        fiber,
        ...(matchedFoodId ? { matchedFoodId } : {}),
        preparationState: prepState,
        reliabilityLabel,
        isEstimate,
        ...(safeAlts.length > 0 ? { alternatives: safeAlts.slice(0, 3) } : {}),
        ...(typeof mRaw.coachNote === 'string' && mRaw.coachNote.trim()
          ? { coachNote: String(mRaw.coachNote).trim().slice(0, 220) }
          : {}),
      };
    });

    // 3. Enforce calorie safety floor per day (never allow daily total below calorieFloorApplied)
    const daySumKcal = meals.reduce((s, m) => s + m.calories, 0);
    if (daySumKcal > 0 && daySumKcal < params.calorieFloorApplied) {
      const scaleUp = params.calorieFloorApplied / daySumKcal;
      meals = meals.map((m) => ({
        ...m,
        calories: Math.round(m.calories * scaleUp),
        protein: Math.round(m.protein * scaleUp),
        carbs: Math.round(m.carbs * scaleUp),
        fat: Math.round(m.fat * scaleUp),
        fiber: Number(((m.fiber || 0) * scaleUp).toFixed(1)),
      }));
      qualityWarnings.push(
        `Day ${dIdx + 1} scaled up to meet the ${params.calorieFloorApplied.toLocaleString()} kcal safety floor.`
      );
    }

    return {
      dayIndex: dIdx,
      label: String(dayObj.label || `Day ${dIdx + 1}`).slice(0, 60),
      meals,
    };
  });

  const verifiedItemRatioPct =
    totalItems > 0 ? Math.round((verifiedItems / totalItems) * 100) : 0;

  const isVegetarian =
    normalizedDiet === 'vegetarian' || normalizedDiet === 'vegan' || normalizedDiet === 'jain';

  const rawTitle = String(params.rawParsed.title || params.titleFallback || '').trim();
  const title = rawTitle
    ? rawTitle.slice(0, 140)
    : `${params.customizationLevel === 'advanced' ? 'Precision' : 'Everyday'} ${params.dietType} Plan (${safeTargetKcal} kcal)`;

  const uniqueWarnings = Array.from(new Set(qualityWarnings)).slice(0, 6);

  return {
    isAiGenerated: true,
    disclaimer: 'AI-generated, not medical advice',
    calorieFloorApplied: params.calorieFloorApplied,
    ...(params.isMinor ? { isMinor: true } : {}),
    title,
    targetKcal: safeTargetKcal,
    targetProtein: safeProtein,
    targetCarbs: safeCarbs,
    targetFat: safeFat,
    targetFiberG: safeFiber,
    isVegetarian,
    days,
    intelligenceMeta: {
      customizationLevel: params.customizationLevel,
      dietType: params.dietType,
      goal: params.goal,
      targetFiberG: safeFiber,
      ...(params.preferences.budgetPreference
        ? { budgetPreference: params.preferences.budgetPreference }
        : {}),
      ...(params.preferences.dailyFoodBudgetInr
        ? { dailyFoodBudgetInr: params.preferences.dailyFoodBudgetInr }
        : {}),
      ...(params.preferences.foodAllergies?.length
        ? { foodAllergies: params.preferences.foodAllergies }
        : {}),
      ...(params.preferences.availableIngredients?.length
        ? { availableIngredients: params.preferences.availableIngredients }
        : {}),
      coachSummary: String(
        params.rawParsed.coachSummary ||
          `Tailored for ${params.dietType} nutrition (~${safeTargetKcal} kcal, ${safeProtein}g protein, ${safeFiber}g fiber).`
      ).slice(0, 500),
      rawVsCookedNote: String(
        params.rawParsed.rawVsCookedNote ||
          'Rice, dal, oats, and meats specify cooked vs dry/raw weights explicitly to prevent macro drift.'
      ).slice(0, 300),
      ...(uniqueWarnings.length > 0 ? { qualityWarnings: uniqueWarnings } : {}),
      verifiedItemRatioPct,
    },
  };
}

export async function generateAiDietPlan(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateGenerateDietPlanRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }
  const input = reqVal.data;

  // Fetch caller's own profile & recent food logs in parallel
  const [userDoc, recentLogs] = await Promise.all([
    getTableRowByKey<UserProfile>('users', params.uid).catch(() => null),
    queryTableRows<MealLog>(
      'meal_logs',
      [{ col: 'user_id', op: 'eq', val: params.uid }],
      40
    ).catch(() => [] as MealLog[]),
  ]);

  const userProfileRec: Partial<UserProfile> = userDoc || {};

  let computedContext: {
    goal: string;
    customizationLevel: DietCustomizationLevel;
    dietType: string;
    targetKcal: number;
    targetProtein: number;
    targetCarbs: number;
    targetFat: number;
    targetFiberG: number;
    calorieFloorApplied: number;
    isMinor: boolean;
    mealsPerDay: number;
    preferences: UserNutritionPreferences;
  } | null = null;

  const result = await executeStructuredAiTask({
    task: 'diet_plan',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: 'diet_plan@2026.12.1',
    rateLimit: {
      bucketPrefix: 'diet_ai',
      maxRequests: 8,
      windowMs: 60_000,
      limitMessage: (sec) => `Please wait ${sec}s before generating another diet plan.`,
    },
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited AI diet plans.`,
    fallbackErrorMessage: 'Failed to generate personalized diet plan.',
    buildRequest: ({ ai, modelName, callerProfile }) => {
      const sex: BiologicalSex = callerProfile.sex === 'male' || callerProfile.sex === 'female' ? callerProfile.sex : 'other';
      const ageYears = callerProfile.birthYear
        ? Math.max(13, Math.min(100, new Date().getFullYear() - callerProfile.birthYear))
        : 28;
      const isMinor = ageYears < 18;

      const requestedGoal = (input.goal || callerProfile.goal || 'maintain') as FitnessGoal;
      const effectiveGoal: FitnessGoal =
        isMinor && (requestedGoal === 'lose_fat' || requestedGoal === 'build_muscle')
          ? 'maintain'
          : requestedGoal;
      const goalLabel = FITNESS_GOAL_META[effectiveGoal]?.label || effectiveGoal;

      const calc = calculateNutritionPlan({
        ageYears,
        sex,
        heightCm: callerProfile.heightCm || 170,
        weightKg: callerProfile.weightKg || 70,
        bodyFatPct: callerProfile.bodyFatPct ?? undefined,
        goal: effectiveGoal,
        progressRate: (callerProfile.progressRate || 'moderate') as ProgressRate,
        activityLevel: (callerProfile.activityLevel || 'moderately_active') as ActivityLevel,
        trainingType: (callerProfile.trainingType || 'strength') as TrainingType,
        workoutDurationMin: callerProfile.workoutDurationMin || 45,
        dailyStepsAvg: userProfileRec.dailyStepsAvg,
      });

      const baseFloor = SAFETY_CALORIE_FLOORS[sex] ?? SAFETY_CALORIE_FLOORS.other;
      const calorieFloorApplied = isMinor
        ? Math.max(baseFloor, 1600, calc.calorieFloorApplied)
        : calc.calorieFloorApplied;

      const targetKcal = Math.max(
        calorieFloorApplied,
        Math.round(
          (isMinor ? calc.calorieTarget : input.calorieTarget) ??
            callerProfile.calorieTarget ??
            calc.calorieTarget
        )
      );
      const targetProtein = Math.max(
        45,
        Math.round(input.proteinTarget ?? userProfileRec.proteinTarget ?? calc.proteinTarget)
      );
      const targetCarbs = Math.max(
        50,
        Math.round(input.carbsTarget ?? userProfileRec.carbsTarget ?? calc.carbsTarget)
      );
      const targetFat = Math.max(
        25,
        Math.round(input.fatTarget ?? userProfileRec.fatTarget ?? calc.fatTarget)
      );
      const targetFiberG = Math.max(
        18,
        Math.round(input.fiberTargetG ?? userProfileRec.fiberTargetG ?? calc.fiberTargetG)
      );

      const dietType =
        input.dietType ||
        userProfileRec.dietType ||
        'Mixed';
      const foodAllergies = normalizeAllergenList(
        input.foodAllergies ?? userProfileRec.foodAllergies ?? []
      );
      const dislikedFoods = input.dislikedFoods ?? userProfileRec.dislikedFoods ?? [];
      const availableIngredients =
        input.availableIngredients ?? userProfileRec.availableIngredients ?? [];
      const budgetPreference =
        input.budgetPreference ?? userProfileRec.budgetPreference ?? 'balanced';
      const dailyFoodBudgetInr =
        input.dailyFoodBudgetInr ?? userProfileRec.dailyFoodBudgetInr;
      const mealsPerDay = input.mealsPerDay ?? userProfileRec.mealsPerDayPreference ?? 4;
      const customizationLevel: DietCustomizationLevel = input.customizationLevel || 'beginner';

      const preferences: UserNutritionPreferences = {
        dietType,
        foodAllergies,
        dislikedFoods,
        availableIngredients,
        budgetPreference,
        dailyFoodBudgetInr,
      };

      computedContext = {
        goal: effectiveGoal,
        customizationLevel,
        dietType,
        targetKcal,
        targetProtein,
        targetCarbs,
        targetFat,
        targetFiberG,
        calorieFloorApplied,
        isMinor,
        mealsPerDay,
        preferences,
      };

      const pantryTokens = availableIngredients.map((s) => s.toLowerCase());
      const eligibleFoods = VERIFIED_INDIAN_FOODS.filter(
        (f) => isFoodCompatibleWithProfile(f, preferences).compatible
      ).sort((a, b) => {
        const aPantry = pantryTokens.some((t) => a.name.toLowerCase().includes(t)) ? 1 : 0;
        const bPantry = pantryTokens.some((t) => b.name.toLowerCase().includes(t)) ? 1 : 0;
        if (aPantry !== bPantry) return bPantry - aPantry;
        if (budgetPreference === 'budget_friendly') {
          const tierScore = { budget: 2, moderate: 1, premium: 0 };
          return (
            tierScore[classifyFoodIntelligence(b).affordabilityTier] -
            tierScore[classifyFoodIntelligence(a).affordabilityTier]
          );
        }
        return (b.verified ? 1 : 0) - (a.verified ? 1 : 0) || b.protein - a.protein;
      });

      const eligibleFoodsIndex = eligibleFoods
        .slice(0, 60)
        .map((f) => {
          const meta = classifyFoodIntelligence(f);
          return `${f.name}|${f.servingLabel}|${f.calories}kcal|P${f.protein}g|C${f.carbs}g|F${f.fat}g|Fib${estimateFoodFiberG(f)}g|${meta.preparationState}|₹${meta.estimatedCostInrPerServing}`;
        })
        .join('\n');

      const intel = analyzeNutritionIntelligence({
        mealLogs: recentLogs,
        profile: {
          ...userProfileRec,
          calorieTarget: targetKcal,
          proteinTarget: targetProtein,
          fiberTargetG: targetFiberG,
        },
      });
      const loggingContextSummary =
        intel.wellLoggedDays > 0
          ? `${intel.wellLoggedDays} full days avg ${intel.avgCaloriesCompleteDays} kcal, ${intel.avgProteinCompleteDays}g P, ${intel.avgFiberCompleteDays}g fiber. ${intel.insights.map((i) => i.title).slice(0, 2).join('; ')}`
          : intel.insights[0]?.title || undefined;

      const prompt = buildDietPlanPrompt({
        goalLabel,
        customizationLevel,
        dietType,
        targetKcal,
        targetProtein,
        targetCarbs,
        targetFat,
        targetFiberG,
        calorieFloorApplied,
        isMinor,
        mealsPerDay,
        foodAllergies,
        dislikedFoods,
        availableIngredients,
        budgetPreference,
        dailyFoodBudgetInr,
        preferredStyle: input.preferredStyle,
        customNotes: input.customNotes,
        loggingContextSummary,
        eligibleFoodsIndex,
      });

      return ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: prompt.text }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              coachSummary: { type: Type.STRING },
              rawVsCookedNote: { type: Type.STRING },
              days: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayIndex: { type: Type.NUMBER },
                    label: { type: Type.STRING },
                    meals: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          slot: { type: Type.STRING },
                          slotLabel: { type: Type.STRING },
                          timeLabel: { type: Type.STRING },
                          summary: { type: Type.STRING },
                          calories: { type: Type.NUMBER },
                          protein: { type: Type.NUMBER },
                          carbs: { type: Type.NUMBER },
                          fat: { type: Type.NUMBER },
                          fiber: { type: Type.NUMBER },
                          preparationState: {
                            type: Type.STRING,
                            enum: ['raw', 'cooked', 'dry', 'ready'],
                          },
                          alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
                          coachNote: { type: Type.STRING },
                        },
                        required: [
                          'slot',
                          'slotLabel',
                          'timeLabel',
                          'summary',
                          'calories',
                          'protein',
                          'carbs',
                          'fat',
                          'fiber',
                          'preparationState',
                        ],
                      },
                    },
                  },
                  required: ['dayIndex', 'label', 'meals'],
                },
              },
            },
            required: ['title', 'coachSummary', 'rawVsCookedNote', 'days'],
          },
        },
      });
    },
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed) || !Array.isArray(rawParsed.days) || rawParsed.days.length === 0) {
        return fail('AI did not return meal plan days. Please try again.');
      }
      const ctx = computedContext!;
      const hardened = hardenAndValidateDietPlan({
        rawParsed,
        ...ctx,
      });
      return ok(hardened);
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

export function normalizeBarcodeCandidates(rawCode: string): string[] {
  const cleanCode = String(rawCode || '').trim().replace(/[^0-9]/g, '');
  if (!/^[0-9]{6,14}$/.test(cleanCode)) return [];
  const candidates = new Set<string>([cleanCode]);
  // UPC-A (12 digits) -> EAN-13 (13 digits with leading 0)
  if (cleanCode.length === 12) {
    candidates.add(`0${cleanCode}`);
  }
  // EAN-13 with leading 0 -> UPC-A (12 digits)
  if (cleanCode.length === 13 && cleanCode.startsWith('0')) {
    candidates.add(cleanCode.slice(1));
  }
  return Array.from(candidates);
}

export async function lookupBarcodeProduct(params: { uid: string; rawCode: string }) {
  const rate = checkUserRateLimit(`barcode:${params.uid}`, 25, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: {
        found: false,
        error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      },
    };
  }

  const cleanCode = String(params.rawCode || '').trim().replace(/[^0-9]/g, '');
  const candidates = normalizeBarcodeCandidates(cleanCode);
  if (candidates.length === 0) {
    return {
      statusCode: 400,
      body: { found: false, error: 'Enter a valid 6–14 digit barcode.' },
    };
  }

  // 1. Local verified catalog match by barcode
  for (const codeCandidate of candidates) {
    const localFood = VERIFIED_INDIAN_FOODS.find((f) => f.barcode === codeCandidate);
    if (localFood) {
      return {
        statusCode: 200,
        body: {
          found: true,
          cacheHit: 'canonical',
          product: {
            barcode: localFood.barcode || codeCandidate,
            verified: Boolean(localFood.verified),
            reliabilityLabel: 'verified_catalog' as const,
            preparationState: localFood.preparationState || ('ready' as const),
            name: localFood.name,
            brand: localFood.brand || 'Calothrix Catalog',
            servingLabel: localFood.servingLabel || '100 g',
            servingGrams: localFood.servingGrams || 100,
            calories: localFood.calories,
            protein: localFood.protein,
            carbs: localFood.carbs,
            fat: localFood.fat,
            fiber: localFood.fiber ?? 0,
            per100g: localFood.per100g || {
              calories: localFood.calories,
              protein: localFood.protein,
              carbs: localFood.carbs,
              fat: localFood.fat,
              fiber: localFood.fiber ?? 0,
            },
            householdMeasures: localFood.householdMeasures || [
              { label: localFood.servingLabel || '100 g', grams: localFood.servingGrams || 100 },
            ],
          },
        },
      };
    }
  }

  // 2. Supabase barcode_products cache lookup
  if (isSupabaseConfigured()) {
    for (const codeCandidate of candidates) {
      try {
        const cached = await getTableRowByKey<Record<string, unknown>>(
          'barcode_products',
          codeCandidate
        );
        if (cached && typeof cached.name === 'string' && cached.name.trim()) {
          const sg = Math.max(1, Number(cached.servingGrams) || 100);
          return {
            statusCode: 200,
            body: {
              found: true,
              cacheHit: 'supabase',
              product: {
                barcode: String(cached.barcode || codeCandidate),
                verified: cached.qualityStatus === 'verified',
                reliabilityLabel: 'deterministic_estimate' as const,
                preparationState: 'ready' as const,
                name: String(cached.name),
                brand: String(cached.brand || 'Packaged Food'),
                servingLabel: String(cached.servingLabel || `${sg} g`),
                servingGrams: sg,
                calories: Math.round(Number(cached.calories) || 0),
                protein: Math.round(Number(cached.protein) || 0),
                carbs: Math.round(Number(cached.carbs) || 0),
                fat: Math.round(Number(cached.fat) || 0),
                fiber: Number((Number(cached.fiber) || 0).toFixed(1)),
                per100g: (cached.per100g as Record<string, number>) || {
                  calories: Math.round(Number(cached.calories) || 0),
                  protein: Number(cached.protein) || 0,
                  carbs: Number(cached.carbs) || 0,
                  fat: Number(cached.fat) || 0,
                  fiber: Number(cached.fiber) || 0,
                },
                householdMeasures:
                  sg !== 100
                    ? [
                        { label: String(cached.servingLabel || `${sg} g`), grams: sg },
                        { label: '100 g', grams: 100 },
                      ]
                    : [{ label: '100 g', grams: 100 }],
              },
            },
          };
        }
      } catch {
        // Proceed to Open Food Facts on cache miss/error
      }
    }
  }

  // 3. Open Food Facts v2 API + cache write-back
  try {
    let matchedPayload: {
      code: string;
      p: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        nutriments?: Record<string, unknown>;
      };
    } | null = null;

    for (const codeCandidate of candidates) {
      const url = `https://world.openfoodfacts.org/api/v2/product/${codeCandidate}.json?fields=product_name,product_name_en,brands,serving_size,serving_quantity,nutriments,categories_tags_en`;
      const offRes = await fetch(url, {
        headers: { 'User-Agent': 'CalothrixNutritionApp/1.0 (https://calothrix.app)' },
        signal: AbortSignal.timeout(7000),
      });
      if (!offRes.ok) continue;

      const payload = (await offRes.json()) as {
        status?: number;
        product?: {
          product_name?: string;
          product_name_en?: string;
          brands?: string;
          serving_size?: string;
          serving_quantity?: number | string;
          nutriments?: Record<string, unknown>;
        };
      };
      const rawName = (payload.product?.product_name_en || payload.product?.product_name || '').trim();
      if (payload.status === 1 && payload.product && rawName) {
        matchedPayload = { code: codeCandidate, p: payload.product };
        break;
      }
    }

    if (!matchedPayload) {
      return { statusCode: 200, body: { found: false, barcode: cleanCode } };
    }

    const { p, code: resolvedCode } = matchedPayload;
    const rawName = (p.product_name_en || p.product_name || '').trim();
    const nut = p.nutriments || {};
    const num = (k: string): number => {
      const v = Number(nut[k]);
      return Number.isFinite(v) && v >= 0 ? v : 0;
    };

    const kcal100 = Math.round(num('energy-kcal_100g') || num('energy-kcal_value'));
    const p100 = Number(num('proteins_100g').toFixed(1));
    const c100 = Number(num('carbohydrates_100g').toFixed(1));
    const f100 = Number(num('fat_100g').toFixed(1));
    const fib100 = Number(num('fiber_100g').toFixed(1));

    const parsedServingG = Number(p.serving_quantity);
    const servingGrams =
      Number.isFinite(parsedServingG) && parsedServingG > 0 ? Math.round(parsedServingG) : 100;
    const servingLabel = (p.serving_size || `${servingGrams} g`).trim().slice(0, 60);

    const scale = servingGrams / 100;
    const calories = Math.round(
      num('energy-kcal_serving') > 0 ? num('energy-kcal_serving') : kcal100 * scale
    );
    const protein = Math.round(
      num('proteins_serving') > 0 ? num('proteins_serving') : p100 * scale
    );
    const carbs = Math.round(
      num('carbohydrates_serving') > 0 ? num('carbohydrates_serving') : c100 * scale
    );
    const fat = Math.round(num('fat_serving') > 0 ? num('fat_serving') : f100 * scale);
    const fiber = Number(
      (num('fiber_serving') > 0 ? num('fiber_serving') : fib100 * scale).toFixed(1)
    );

    const product = {
      barcode: resolvedCode,
      verified: false,
      reliabilityLabel: 'deterministic_estimate' as const,
      preparationState: 'ready' as const,
      name: rawName.slice(0, 120),
      brand: (p.brands || 'Packaged Food').split(',')[0].trim().slice(0, 100),
      servingLabel,
      servingGrams,
      calories,
      protein,
      carbs,
      fat,
      fiber,
      per100g: { calories: kcal100, protein: p100, carbs: c100, fat: f100, fiber: fib100 },
      householdMeasures:
        servingGrams !== 100
          ? [
              { label: servingLabel, grams: servingGrams },
              { label: '100 g', grams: 100 },
            ]
          : [{ label: '100 g', grams: 100 }],
    };

    if (isSupabaseConfigured()) {
      void upsertTableRow(
        'barcode_products',
        {
          barcode: resolvedCode,
          name: product.name,
          brand: product.brand,
          servingLabel: product.servingLabel,
          servingGrams: product.servingGrams,
          calories: product.calories,
          protein: product.protein,
          carbs: product.carbs,
          fat: product.fat,
          fiber: product.fiber,
          per100g: product.per100g,
          source: 'open_food_facts',
          qualityStatus: 'needs_review',
          fetchedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        resolvedCode
      ).catch(() => {});
    }

    return {
      statusCode: 200,
      body: {
        found: true,
        cacheHit: 'open_food_facts',
        product,
      },
    };
  } catch (err) {
    console.warn('Open Food Facts lookup error:', err);
    return { statusCode: 200, body: { found: false, barcode: cleanCode } };
  }
}

export async function analyzeMealPhoto(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateMealPhotoRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }

  const prompt = buildMealPhotoPrompt({
    scanMode: reqVal.data.scanMode,
    mealSlot: reqVal.data.mealSlot,
  });

  const result = await executeStructuredAiTask({
    task: 'meal_photo',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: prompt.promptVersion,
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited scans.`,
    fallbackErrorMessage: 'Failed to analyze meal photo.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: reqVal.data.mimeType,
                  data: reqVal.data.imageBase64,
                },
              },
              { text: prompt.text },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              mealSummary: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    servingLabel: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    calories: { type: Type.NUMBER },
                    protein: { type: Type.NUMBER },
                    carbs: { type: Type.NUMBER },
                    fat: { type: Type.NUMBER },
                    fiber: { type: Type.NUMBER },
                    xPercent: { type: Type.NUMBER },
                    yPercent: { type: Type.NUMBER },
                  },
                  required: [
                    'name',
                    'servingLabel',
                    'quantity',
                    'calories',
                    'protein',
                    'carbs',
                    'fat',
                    'xPercent',
                    'yPercent',
                  ],
                },
              },
            },
            required: ['mealSummary', 'items'],
          },
        },
      }),
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed) || !Array.isArray(rawParsed.items)) {
        return fail('AI returned an unexpected format. Please try another photo.');
      }
      const mappedItems = rawParsed.items.slice(0, 12).map((rawItem, idx) => {
        const item = isPlainObject(rawItem) ? rawItem : {};
        const rawName = String(item.name || `Food ${idx + 1}`).slice(0, 120);
        const match = matchFoodInCatalog(rawName, VERIFIED_INDIAN_FOODS);
        const isMatched = Boolean(match.food && match.confidence >= 0.7 && match.food.verified);
        const calories = Math.max(0, Math.round(Number(item.calories) || 0));
        const protein = Math.max(0, Math.round(Number(item.protein) || 0));
        const carbs = Math.max(0, Math.round(Number(item.carbs) || 0));
        const fat = Math.max(0, Math.round(Number(item.fat) || 0));
        const fiber =
          isMatched && match.food
            ? estimateFoodFiberG(match.food)
            : typeof item.fiber === 'number' && Number.isFinite(item.fiber) && item.fiber > 0
              ? Number(item.fiber.toFixed(1))
              : estimateFoodFiberG({
                  name: rawName,
                  servingLabel: String(item.servingLabel || '1 serving'),
                  calories,
                  protein,
                  carbs,
                  fat,
                });
        const preparationState = inferPreparationState(
          match.food?.name || rawName,
          match.food?.category
        );
        const reliabilityLabel = isMatched ? ('verified_catalog' as const) : ('ai_estimate' as const);

        return {
          id: `ai-${Date.now()}-${idx}`,
          name: rawName,
          servingLabel: String(item.servingLabel || '1 serving').slice(0, 60),
          quantity: Math.max(1, Math.min(10, Math.round(Number(item.quantity) || 1))),
          calories,
          protein,
          carbs,
          fat,
          fiber,
          preparationState,
          reliabilityLabel,
          xPercent: Math.max(12, Math.min(88, Math.round(Number(item.xPercent) || 25 + idx * 15))),
          yPercent: Math.max(
            12,
            Math.min(88, Math.round(Number(item.yPercent) || 30 + (idx % 2) * 28))
          ),
          ...(match.food ? { matchedFoodId: match.food.id, matchedFoodName: match.food.name } : {}),
          isEstimate: !isMatched,
        };
      });

      const unmatchedFoods = mappedItems
        .filter((it) => !it.matchedFoodId)
        .map((it) => it.name)
        .slice(0, 20);

      return ok({
        mealSummary: String(rawParsed.mealSummary || 'Analyzed meal'),
        items: mappedItems,
        unmatchedFoods,
      });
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

export async function importCoachPlan(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateImportPlanRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }

  const parts: Array<Record<string, unknown>> = [];
  if (reqVal.data.fileBase64) {
    const base64Data = reqVal.data.fileBase64.includes(',')
      ? reqVal.data.fileBase64.split(',')[1]
      : reqVal.data.fileBase64;
    const cleanMime = reqVal.data.mimeType || 'application/pdf';
    parts.push({
      inlineData: {
        mimeType: cleanMime,
        data: base64Data,
      },
    });
  }

  const prompt = buildPlanImportPrompt({
    planType: reqVal.data.planType,
    rawText: reqVal.data.rawText,
  });
  parts.push({ text: prompt.text });

  const result = await executeStructuredAiTask({
    task: 'import_plan',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: prompt.promptVersion,
    enforceWeeklyQuota: false,
    fallbackErrorMessage: 'Failed to parse plan.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedType: { type: Type.STRING },
              title: { type: Type.STRING },
              targetKcal: { type: Type.NUMBER },
              meals: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    slot: { type: Type.STRING },
                    timeLabel: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    calories: { type: Type.NUMBER },
                    protein: { type: Type.NUMBER },
                    carbs: { type: Type.NUMBER },
                    fat: { type: Type.NUMBER },
                    isUncertain: { type: Type.BOOLEAN },
                    uncertainReason: { type: Type.STRING },
                  },
                  required: [
                    'slot',
                    'timeLabel',
                    'summary',
                    'calories',
                    'protein',
                    'carbs',
                    'fat',
                    'isUncertain',
                  ],
                },
              },
              workoutDays: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayLabel: { type: Type.STRING },
                    focus: { type: Type.STRING },
                    durationMin: { type: Type.NUMBER },
                    exercises: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          sets: { type: Type.NUMBER },
                          reps: { type: Type.STRING },
                          restSec: { type: Type.NUMBER },
                          isUncertain: { type: Type.BOOLEAN },
                          uncertainReason: { type: Type.STRING },
                        },
                        required: ['name', 'sets', 'reps', 'restSec', 'isUncertain'],
                      },
                    },
                  },
                  required: ['dayLabel', 'focus', 'durationMin', 'exercises'],
                },
              },
            },
            required: ['detectedType', 'title', 'meals', 'workoutDays'],
          },
        },
      }),
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed)) {
        return fail('AI returned an invalid plan draft.');
      }
      return ok({
        detectedType: rawParsed.detectedType === 'workout' ? ('workout' as const) : ('diet' as const),
        title: String(rawParsed.title || 'Imported Coach Plan').slice(0, 140),
        targetKcal: Math.max(1200, Math.round(Number(rawParsed.targetKcal) || 2000)),
        meals: Array.isArray(rawParsed.meals) ? rawParsed.meals : [],
        workoutDays: Array.isArray(rawParsed.workoutDays) ? rawParsed.workoutDays : [],
      });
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
