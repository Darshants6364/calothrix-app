import type { AddressInfo } from 'node:net';
import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyIdTokenMock = vi.hoisted(() => vi.fn());
const generateContentMock = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/supabaseAdmin.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/supabaseAdmin.ts')>(
    '../src/lib/supabaseAdmin.ts'
  );
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    verifySupabaseAccessToken: verifyIdTokenMock,
  };
});

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: generateContentMock,
      };
    },
  };
});

import { VERIFIED_INDIAN_FOODS, scaleFoodByGrams } from '../src/data/catalog.ts';
import { createApiApp } from '../server/app.ts';
import { resetRateLimitsForTests } from '../server/services/aiUsageService.ts';
import { hardenAndValidateDietPlan } from '../server/services/nutritionService.ts';
import { validateGenerateDietPlanRequest } from '../src/shared/contracts/index.ts';
import type { DietPlan, MealLog, SavedMeal } from '../src/types/calotrix.ts';
import {
  analyzeNutritionIntelligence,
  classifyFoodIntelligence,
  findSmartMealSubstitutions,
  generateSmartMealRecommendations,
  isFoodCompatibleWithProfile,
  isTextCompatibleWithDietAndAllergies,
  rawVsCookedConversion,
  resolveEffectiveDietPlan,
  substituteSavedMeal,
} from '../src/utils/nutritionIntelligence.ts';

import { domainToRow } from '../src/shared/supabaseMappers.ts';

const nativeFetch = globalThis.fetch;

function mockSupabaseFetch(options?: {
  profile?: Record<string, unknown>;
  mealLogs?: Array<Record<string, unknown>>;
}) {
  const profile = options?.profile ?? {
    uid: 'user_p4',
    isPro: true,
    sex: 'female',
    birthYear: 1996,
    calorieTarget: 1900,
    proteinTarget: 120,
    carbsTarget: 210,
    fatTarget: 60,
    fiberTargetG: 28,
    timezone: 'Asia/Kolkata',
    goal: 'recomp',
    activityLevel: 'moderately_active',
    trainingType: 'strength',
    workoutDurationMin: 45,
    weightKg: 62,
    heightCm: 164,
    dietType: 'Vegetarian',
  };

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.startsWith('http://127.0.0.1:')) {
      return nativeFetch(input, init);
    }
    if (method === 'POST' || method === 'PATCH') {
      return new Response(null, { status: 201 });
    }
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-range': '*/0' } });
    }
    if (url.includes('/rest/v1/users')) {
      return new Response(JSON.stringify(domainToRow('users', profile)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/meal_logs')) {
      const rows = (options?.mealLogs || []).map((doc, idx) =>
        domainToRow('meal_logs', { id: `ml_${idx}`, ...doc })
      );
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/')) {
      if ((init?.headers as Record<string, string> | undefined)?.Accept?.includes('object+json')) {
        return new Response(
          JSON.stringify({ code: 'PGRST116', message: 'Not found' }),
          { status: 406, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('Phase 4 Advanced Nutrition Intelligence', () => {
  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApiApp();
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    process.env.GEMINI_API_KEY = originalGeminiKey;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  beforeEach(() => {
    resetRateLimitsForTests();
    process.env.GEMINI_API_KEY = 'test_gemini_key';
    verifyIdTokenMock.mockReset();
    verifyIdTokenMock.mockImplementation(async (token: string) => ({
      uid: token || 'user_p4',
      email_verified: true,
    }));
    generateContentMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('enforces dietary patterns (Vegetarian, Vegan, Eggetarian, Jain, Non-Veg) and avoids false-positive allergens', () => {
    const byId = (id: string) => VERIFIED_INDIAN_FOODS.find((f) => f.id === id)!;
    const paneer = byId('sys-paneer-bhurji');
    const curd = byId('sys-curd');
    const dal = byId('sys-toor-dal');
    const chicken = byId('sys-chicken-curry');
    const eggs = byId('sys-eggs');
    const tofu = byId('in-food-215');
    const soyMilk = byId('in-food-371');
    const almondMilk = byId('in-food-372');
    const peanutButter = byId('sys-peanut-butter');
    const egglessMayo = byId('in-food-493');
    const honey = byId('in-food-489');
    const salmon = byId('in-food-332');
    const prawns = byId('in-food-335');
    const sesame = byId('in-food-427');
    const alooParatha = byId('in-food-023');

    // Vegetarian blocks chicken, eggs, salmon; allows paneer, curd, dal, tofu
    expect(isFoodCompatibleWithProfile(paneer, { dietType: 'vegetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(curd, { dietType: 'vegetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(dal, { dietType: 'vegetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(chicken, { dietType: 'vegetarian' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(eggs, { dietType: 'vegetarian' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(salmon, { dietType: 'vegetarian' }).compatible).toBe(false);

    // Eggetarian allows eggs + dairy, blocks chicken & seafood
    expect(isFoodCompatibleWithProfile(eggs, { dietType: 'eggetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(paneer, { dietType: 'eggetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(chicken, { dietType: 'eggetarian' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(prawns, { dietType: 'eggetarian' }).compatible).toBe(false);

    // Vegan blocks paneer, curd, eggs, chicken, honey; allows tofu, soy milk, almond milk, dal
    expect(isFoodCompatibleWithProfile(tofu, { dietType: 'vegan' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(soyMilk, { dietType: 'vegan' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(almondMilk, { dietType: 'vegan' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(dal, { dietType: 'vegan' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(paneer, { dietType: 'vegan' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(curd, { dietType: 'vegan' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(eggs, { dietType: 'vegan' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(honey, { dietType: 'vegan' }).compatible).toBe(false);

    // Jain Vegetarian blocks root/bulb dishes like Aloo Paratha
    expect(isFoodCompatibleWithProfile(alooParatha, { dietType: 'jain' }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(dal, { dietType: 'jain' }).compatible).toBe(true);

    // Non-veg / Mixed allows chicken, salmon, eggs, paneer
    expect(isFoodCompatibleWithProfile(chicken, { dietType: 'non_vegetarian' }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(chicken, { dietType: 'mixed' }).compatible).toBe(true);

    // Dairy allergy blocks paneer & curd, but NEVER Peanut Butter, Almond Milk, Soy Milk, or Tofu!
    expect(isFoodCompatibleWithProfile(paneer, { foodAllergies: ['dairy'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(curd, { foodAllergies: ['dairy'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(peanutButter, { foodAllergies: ['dairy'] }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(almondMilk, { foodAllergies: ['dairy'] }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(soyMilk, { foodAllergies: ['dairy'] }).compatible).toBe(true);
    expect(isFoodCompatibleWithProfile(tofu, { foodAllergies: ['dairy'] }).compatible).toBe(true);

    // Egg allergy excludes eggs but NOT Eggless Mayonnaise
    expect(isFoodCompatibleWithProfile(eggs, { foodAllergies: ['eggs'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(egglessMayo, { foodAllergies: ['eggs'] }).compatible).toBe(true);

    // Other specific allergens & dislikes
    expect(isFoodCompatibleWithProfile(peanutButter, { foodAllergies: ['peanuts'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(almondMilk, { foodAllergies: ['tree_nuts'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(tofu, { foodAllergies: ['soy'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(salmon, { foodAllergies: ['fish'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(prawns, { foodAllergies: ['shellfish'] }).compatible).toBe(false);
    expect(isFoodCompatibleWithProfile(sesame, { foodAllergies: ['sesame'] }).compatible).toBe(false);
    expect(
      isFoodCompatibleWithProfile(byId('sys-roti'), { foodAllergies: ['gluten'] }).compatible
    ).toBe(false);
    expect(
      isFoodCompatibleWithProfile(byId('sys-poha'), { dislikedFoods: ['poha'] }).compatible
    ).toBe(false);
  });

  it('generates context-aware recommendations honoring macros, pantry, diet plan, saved meals, and budget', () => {
    const savedMeals: SavedMeal[] = [
      {
        id: 'sm_tofu',
        userId: 'u_rec',
        name: 'Tofu Sprouts Power Bowl',
        defaultSlot: 'lunch',
        totalCalories: 390,
        totalProtein: 26,
        totalCarbs: 34,
        totalFat: 14,
        totalFiber: 9,
        items: [
          {
            foodName: 'Stir-Fried Tofu & Broccoli',
            servingLabel: '1 bowl (200 g)',
            grams: 200,
            quantity: 1,
            calories: 210,
            protein: 18,
            carbs: 12,
            fat: 10,
            fiber: 5,
          },
          {
            foodName: 'Moong Sprouts Chaat',
            servingLabel: '1 cup (120 g)',
            grams: 120,
            quantity: 1,
            calories: 180,
            protein: 8,
            carbs: 22,
            fat: 4,
            fiber: 4,
          },
        ],
      },
      {
        id: 'sm_paneer',
        userId: 'u_rec',
        name: 'Paneer Paratha Combo',
        defaultSlot: 'lunch',
        totalCalories: 460,
        totalProtein: 20,
        totalCarbs: 48,
        totalFat: 20,
        items: [
          {
            foodName: 'Paneer Bhurji (Low Oil)',
            servingLabel: '1 bowl (150 g)',
            grams: 150,
            quantity: 1,
            calories: 310,
            protein: 22,
            carbs: 6,
            fat: 22,
          },
        ],
      },
    ];

    const recs = generateSmartMealRecommendations({
      remainingCalories: 520,
      remainingProtein: 35,
      remainingCarbs: 50,
      remainingFat: 15,
      remainingFiber: 10,
      slot: 'lunch',
      catalogFoods: VERIFIED_INDIAN_FOODS,
      savedMeals,
      preferences: {
        dietType: 'vegan',
        foodAllergies: ['peanuts', 'dairy'],
        availableIngredients: ['tofu', 'soya', 'moong'],
        budgetPreference: 'budget_friendly',
        dailyFoodBudgetInr: 200,
      },
      limit: 8,
    });

    expect(recs.length).toBeGreaterThanOrEqual(4);
    // Saved paneer bowl must be filtered out for vegan/dairy-free user
    expect(recs.some((r) => r.savedMealId === 'sm_paneer')).toBe(false);
    // Saved vegan tofu bowl should be present
    expect(recs.some((r) => r.savedMealId === 'sm_tofu')).toBe(true);
    // Zero meat, eggs, dairy, or peanuts in any recommended item
    for (const rec of recs) {
      const check = isTextCompatibleWithDietAndAllergies(rec.name, undefined, {
        dietType: 'vegan',
        foodAllergies: ['peanuts', 'dairy'],
      });
      expect(check.compatible).toBe(true);
      expect(typeof rec.fiber).toBe('number');
    }
    expect(recs.some((r) => r.usesAvailableIngredients)).toBe(true);
  });

  it('computes smart meal substitutions and repairs conflicting saved meals with budget preference', () => {
    const subsForChicken = findSmartMealSubstitutions({
      sourceName: 'Home Chicken Curry (Breast)',
      targetCalories: 265,
      targetProtein: 34,
      targetCarbs: 6,
      targetFat: 11,
      targetFiber: 3,
      slot: 'dinner',
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: {
        dietType: 'vegetarian',
        budgetPreference: 'budget_friendly',
      },
      limit: 5,
    });

    expect(subsForChicken.length).toBeGreaterThan(0);
    for (const sub of subsForChicken) {
      expect(isTextCompatibleWithDietAndAllergies(sub.name, undefined, { dietType: 'vegetarian' }).compatible).toBe(true);
      expect(sub.similarityScore).toBeGreaterThan(20);
      expect(sub.macroDeltaSummary).toContain('kcal');
    }

    // Budget preference avoids premium options when vegetarian staples match well
    expect(subsForChicken.some((s) => s.affordabilityTier === 'budget')).toBe(true);

    // substituteSavedMeal fixes dairy/non-veg conflict inside a saved meal
    const savedWithDairyAndMeat: SavedMeal = {
      id: 'sm_fix',
      userId: 'u_fix',
      name: 'Gym Box',
      defaultSlot: 'dinner',
      totalCalories: 500,
      totalProtein: 40,
      totalCarbs: 35,
      totalFat: 18,
      items: [
        {
          foodName: 'Home Chicken Curry (Breast)',
          servingLabel: '1 bowl (180 g)',
          grams: 180,
          quantity: 1,
          calories: 265,
          protein: 34,
          carbs: 6,
          fat: 11,
        },
        {
          foodName: 'Steamed Basmati Rice (Cooked)',
          servingLabel: '1 bowl (150 g)',
          grams: 150,
          quantity: 1,
          calories: 195,
          protein: 4,
          carbs: 42,
          fat: 1,
        },
      ],
    };

    const repaired = substituteSavedMeal({
      savedMeal: savedWithDairyAndMeat,
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: {
        dietType: 'vegan',
        foodAllergies: ['dairy'],
      },
    });
    expect(repaired.compatibleOriginal).toBe(false);
    expect(repaired.replacedCount).toBe(1);
    expect(repaired.items[0].wasReplaced).toBe(true);
    expect(
      isTextCompatibleWithDietAndAllergies(repaired.items[0].replacementName, undefined, {
        dietType: 'vegan',
        foodAllergies: ['dairy'],
      }).compatible
    ).toBe(true);
    // Rice stayed intact because it is already vegan
    expect(repaired.items[1].wasReplaced).toBe(false);
    expect(repaired.totalCalories).toBeGreaterThan(250);
  });

  it('distinguishes sparse/incomplete logging from true nutritional deficiencies in Nutrition Intelligence', () => {
    // Case A: Sparse logging (only 1 breakfast log per day across 5 days -> < 45% kcal & 1 slot)
    const sparseLogs: MealLog[] = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map(
      (date, i) => ({
        id: `sp_${i}`,
        userId: 'u_sparse',
        logDate: date,
        mealSlot: 'breakfast',
        foodName: 'Kanda Poha',
        servingLabel: '1 bowl (150 g)',
        quantity: 1,
        calories: 250,
        protein: 6,
        carbs: 44,
        fat: 6,
        fiber: 2,
        source: 'manual',
        status: 'logged',
      })
    );

    const sparseReport = analyzeNutritionIntelligence({
      mealLogs: sparseLogs,
      profile: { calorieTarget: 2100, proteinTarget: 130, fiberTargetG: 28 },
    });

    expect(sparseReport.loggingReliability).toBe('sparse');
    expect(sparseReport.wellLoggedDays).toBe(0);
    expect(sparseReport.sparseLoggedDays).toBe(5);
    expect(sparseReport.insights.some((i) => i.category === 'incomplete_logging' && i.isLoggingArtifact)).toBe(true);
    // Crucial: must NOT misdiagnose sparse days as genuine low_protein or low_fiber
    expect(sparseReport.insights.some((i) => i.category === 'low_protein')).toBe(false);
    expect(sparseReport.insights.some((i) => i.category === 'low_fiber')).toBe(false);

    // Case B: Well-logged days with real deficits, high calorie swing, skipped breakfast + late-heavy dinner, and plan deviations
    const fullDeficitLogs: MealLog[] = [
      // Day 1: 1100 kcal (dinner-heavy, swapped, low protein & fiber)
      {
        id: 'd1_l',
        userId: 'u_def',
        logDate: '2026-11-10',
        mealSlot: 'lunch',
        foodName: 'Steamed Basmati Rice (Cooked)',
        servingLabel: '1 bowl',
        quantity: 1,
        calories: 300,
        protein: 6,
        carbs: 62,
        fat: 2,
        fiber: 1.5,
        source: 'manual',
        status: 'swapped',
      },
      {
        id: 'd1_d',
        userId: 'u_def',
        logDate: '2026-11-10',
        mealSlot: 'dinner',
        foodName: 'Aloo Paratha & Butter',
        servingLabel: '2 pieces',
        quantity: 1,
        calories: 850,
        protein: 18,
        carbs: 110,
        fat: 36,
        fiber: 5,
        source: 'manual',
        status: 'swapped',
      },
      // Day 2: 2900 kcal (huge swing vs Day 1, also dinner heavy, skipped breakfast)
      {
        id: 'd2_l',
        userId: 'u_def',
        logDate: '2026-11-11',
        mealSlot: 'lunch',
        foodName: 'Butter Naan & Gravy',
        servingLabel: '2 pieces',
        quantity: 1,
        calories: 900,
        protein: 22,
        carbs: 120,
        fat: 36,
        fiber: 4,
        source: 'manual',
        status: 'swapped',
      },
      {
        id: 'd2_d',
        userId: 'u_def',
        logDate: '2026-11-11',
        mealSlot: 'dinner',
        foodName: 'Biryani Plate',
        servingLabel: '1 large plate',
        quantity: 1,
        calories: 2000,
        protein: 38,
        carbs: 260,
        fat: 80,
        fiber: 5,
        source: 'manual',
        status: 'swapped',
      },
    ];

    const activePlan: DietPlan = {
      id: 'dp_1',
      ownerId: 'u_def',
      trainerId: '',
      title: 'Steady 2000 kcal Plan',
      targetKcal: 2000,
      targetProtein: 130,
      targetCarbs: 220,
      targetFat: 60,
      isVegetarian: true,
      isTemplate: false,
      status: 'active',
      days: [{ dayIndex: 0, label: 'Day 1', meals: [] }],
    };

    const fullReport = analyzeNutritionIntelligence({
      mealLogs: fullDeficitLogs,
      profile: { calorieTarget: 2000, proteinTarget: 130, fiberTargetG: 28 },
      activeDietPlan: activePlan,
    });

    expect(fullReport.wellLoggedDays).toBe(2);
    expect(fullReport.insights.some((i) => i.category === 'low_protein' && !i.isLoggingArtifact)).toBe(true);
    expect(fullReport.insights.some((i) => i.category === 'low_fiber' && !i.isLoggingArtifact)).toBe(true);
    expect(fullReport.insights.some((i) => i.category === 'inconsistent_calories')).toBe(true);
    expect(fullReport.insights.some((i) => i.category === 'poor_adherence')).toBe(true);
    expect(fullReport.insights.some((i) => i.category === 'logging_pattern')).toBe(true);
  });

  it('hardens AI diet plans by replacing forbidden foods/alternatives and enforcing calorie safety floors', () => {
    // Raw plan intentionally contains forbidden Chicken, Paneer, Whey, and too-low total calories for a minor
    const hardened = hardenAndValidateDietPlan({
      rawParsed: {
        title: 'Vegan High-Protein Sample',
        coachSummary: 'Test hardening',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            meals: [
              {
                slot: 'breakfast',
                slotLabel: 'Breakfast',
                timeLabel: '8:30 am',
                summary: 'Paneer Paratha with Curd',
                calories: 320,
                protein: 14,
                carbs: 38,
                fat: 12,
                alternatives: ['Boiled Eggs (Whole)', 'Aloo Paratha'],
              },
              {
                slot: 'lunch',
                slotLabel: 'Lunch',
                timeLabel: '1:30 pm',
                summary: 'Home Chicken Curry (Breast) + Rice',
                calories: 400,
                protein: 32,
                carbs: 45,
                fat: 10,
                alternatives: ['Grilled Salmon Fillet', 'Toor Dal Tadka'],
              },
              {
                slot: 'snack',
                slotLabel: 'Snack',
                timeLabel: '5:00 pm',
                summary: 'Unsweetened Peanut Butter Toast',
                calories: 220,
                protein: 9,
                carbs: 20,
                fat: 11,
                alternatives: ['Roasted Peanuts (Moongfali)'],
              },
              {
                slot: 'dinner',
                slotLabel: 'Dinner',
                timeLabel: '8:30 pm',
                summary: 'Stir-Fried Tofu & Broccoli',
                calories: 250,
                protein: 18,
                carbs: 15,
                fat: 11,
                alternatives: ['Moong Dal Khichdi'],
              },
            ],
          },
        ],
      },
      goal: 'lose_fat',
      customizationLevel: 'beginner',
      dietType: 'vegan',
      targetKcal: 1650,
      targetProtein: 95,
      targetCarbs: 200,
      targetFat: 50,
      targetFiberG: 28,
      calorieFloorApplied: 1600,
      isMinor: true,
      mealsPerDay: 4,
      preferences: {
        dietType: 'vegan',
        foodAllergies: ['dairy', 'peanuts'],
        budgetPreference: 'balanced',
      },
    });

    expect(hardened.isMinor).toBe(true);
    expect(hardened.calorieFloorApplied).toBe(1600);
    expect(hardened.disclaimer).toBe('AI-generated, not medical advice');
    expect(hardened.intelligenceMeta.qualityWarnings?.length).toBeGreaterThanOrEqual(2);

    const day0 = hardened.days[0];
    const totalDayKcal = day0.meals.reduce((s, m) => s + m.calories, 0);
    // Tolerate +-5 kcal rounding across 4 scaled meals
    expect(totalDayKcal).toBeGreaterThanOrEqual(1595);

    for (const m of day0.meals) {
      const safe = isTextCompatibleWithDietAndAllergies(m.summary, undefined, {
        dietType: 'vegan',
        foodAllergies: ['dairy', 'peanuts'],
      });
      expect(safe.compatible).toBe(true);
      for (const alt of m.alternatives || []) {
        expect(
          isTextCompatibleWithDietAndAllergies(alt, undefined, {
            dietType: 'vegan',
            foodAllergies: ['dairy', 'peanuts'],
          }).compatible
        ).toBe(true);
      }
    }
  });

  it('serves POST /api/ai/generate-diet-plan across goals, customization modes, and minor safety floors', async () => {
    // 1) Rejects unauthenticated calls
    const unauth = await fetch(`${baseUrl}/api/ai/generate-diet-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'lose_fat' }),
    });
    expect(unauth.status).toBe(401);

    // 2) Validates request contract clamping
    const badReq = validateGenerateDietPlanRequest({
      customizationLevel: 'expert_unknown',
      calorieTarget: 800,
      mealsPerDay: 12,
      dailyFoodBudgetInr: 99999,
    });
    expect(badReq.ok).toBe(true);
    if (badReq.ok) {
      expect(badReq.data.customizationLevel).toBe('beginner');
      expect(badReq.data.calorieTarget).toBe(1200);
      expect(badReq.data.mealsPerDay).toBe(7);
      expect(badReq.data.dailyFoodBudgetInr).toBe(5000);
    }

    // 3) Authenticated minor user requesting aggressive lose_fat @ 950 kcal -> forced maintain & floor >= 1600
    const minorYear = new Date().getFullYear() - 15;
    globalThis.fetch = mockSupabaseFetch({
      profile: {
        uid: 'minor_client',
        isPro: true,
        sex: 'female',
        birthYear: minorYear,
        weightKg: 54,
        heightCm: 160,
        goal: 'lose_fat',
        activityLevel: 'moderately_active',
        dietType: 'Vegetarian',
        foodAllergies: ['peanuts'],
      },
    });

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'Balanced Student Indian Plan',
        coachSummary: 'High-protein vegetarian growth nutrition.',
        rawVsCookedNote: 'Rice and dal weights measured cooked.',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            meals: [
              {
                slot: 'breakfast',
                slotLabel: 'Breakfast',
                timeLabel: '8:00 am',
                summary: 'Rolled Oats & Toned Milk + Apple',
                calories: 420,
                protein: 18,
                carbs: 62,
                fat: 10,
                fiber: 7,
                preparationState: 'cooked',
                alternatives: ['Moong Dal Chilla'],
              },
              {
                slot: 'lunch',
                slotLabel: 'Lunch',
                timeLabel: '1:30 pm',
                summary: 'Toor Dal Tadka + Whole Wheat Roti (Phulka)',
                calories: 560,
                protein: 24,
                carbs: 82,
                fat: 12,
                fiber: 11,
                preparationState: 'cooked',
              },
              {
                slot: 'snack',
                slotLabel: 'Snack',
                timeLabel: '5:00 pm',
                summary: 'Moong Sprouts Chaat',
                calories: 240,
                protein: 15,
                carbs: 34,
                fat: 3,
                fiber: 7,
                preparationState: 'ready',
              },
              {
                slot: 'dinner',
                slotLabel: 'Dinner',
                timeLabel: '8:00 pm',
                summary: 'Paneer Bhurji (Low Oil) + Roti',
                calories: 520,
                protein: 28,
                carbs: 48,
                fat: 22,
                fiber: 6,
                preparationState: 'cooked',
              },
            ],
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 280, candidatesTokenCount: 290 },
    });

    const minorRes = await fetch(`${baseUrl}/api/ai/generate-diet-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer minor_client',
      },
      body: JSON.stringify({
        goal: 'lose_fat',
        customizationLevel: 'advanced',
        calorieTarget: 950,
        dietType: 'Vegetarian',
        foodAllergies: ['peanuts'],
        mealsPerDay: 4,
      }),
    });

    expect(minorRes.status).toBe(200);
    const data = await minorRes.json();
    expect(data.isAiGenerated).toBe(true);
    expect(data.disclaimer).toBe('AI-generated, not medical advice');
    expect(data.isMinor).toBe(true);
    expect(data.calorieFloorApplied).toBeGreaterThanOrEqual(1600);
    expect(data.targetKcal).toBeGreaterThanOrEqual(1600);
    expect(data.intelligenceMeta.goal).toBe('maintain');
    expect(data.intelligenceMeta.customizationLevel).toBe('advanced');
  });

  it('respects trainer priority over individual/AI diet plans and exposes clientCanEdit permissions', () => {
    const individualPlan: DietPlan = {
      id: 'dp_ind',
      ownerId: 'client_1',
      trainerId: '',
      title: 'My AI Cut Plan',
      targetKcal: 1800,
      targetProtein: 130,
      targetCarbs: 170,
      targetFat: 55,
      isVegetarian: true,
      isTemplate: false,
      status: 'active',
      versionMeta: { version: 1, source: 'ai_coach', approvalStatus: 'auto_applied' },
      days: [],
    };

    const trainerPlanLocked: DietPlan = {
      id: 'dp_coach',
      ownerId: 'coach_1',
      trainerId: 'coach_1',
      clientId: 'client_1',
      title: 'Coach Prep Diet',
      targetKcal: 2100,
      targetProtein: 150,
      targetCarbs: 220,
      targetFat: 65,
      isVegetarian: false,
      isTemplate: false,
      status: 'active',
      versionMeta: {
        version: 2,
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: 'Coach Vikram',
      },
      trainerPermissions: { clientCanEdit: 'locked' },
      days: [],
    };

    const resolvedBoth = resolveEffectiveDietPlan([individualPlan, trainerPlanLocked], 'client_1');
    expect(resolvedBoth.isTrainerAssigned).toBe(true);
    expect(resolvedBoth.activePlan?.id).toBe('dp_coach');
    expect(resolvedBoth.editPermission).toBe('locked');
    expect(resolvedBoth.trainerOverrodeIndividualPlans).toBe(true);

    const resolvedSwapsOnly = resolveEffectiveDietPlan(
      [{ ...trainerPlanLocked, trainerPermissions: { clientCanEdit: 'swaps_only' } }],
      'client_1'
    );
    expect(resolvedSwapsOnly.editPermission).toBe('swaps_only');

    const resolvedIndividual = resolveEffectiveDietPlan([individualPlan], 'client_1');
    expect(resolvedIndividual.isTrainerAssigned).toBe(false);
    expect(resolvedIndividual.activePlan?.id).toBe('dp_ind');
    expect(resolvedIndividual.editPermission).toBe('editable');
  });

  it('accurately handles raw vs cooked weight conversion, fiber scaling, and verified vs AI estimate labels', async () => {
    // 1. Dry rice -> cooked yield & cooked -> dry equivalence
    const riceCooked = rawVsCookedConversion({
      foodName: 'Basmati Rice',
      category: 'Grains & Rice',
      grams: 100,
      fromState: 'dry',
      toState: 'cooked',
    });
    expect(riceCooked.convertedGrams).toBe(275);
    expect(riceCooked.conversionFactor).toBe(2.75);

    const chickenCooked = rawVsCookedConversion({
      foodName: 'Chicken Breast',
      category: 'High Protein',
      grams: 200,
      fromState: 'raw',
      toState: 'cooked',
    });
    expect(chickenCooked.convertedGrams).toBe(152);
    expect(chickenCooked.conversionFactor).toBe(0.76);

    // 2. Deterministic fiber scaling on verified catalog item vs custom food
    const dal = VERIFIED_INDIAN_FOODS.find((f) => f.id === 'sys-toor-dal')!;
    const scaledDal150 = scaleFoodByGrams(dal, 150);
    const scaledDal300 = scaleFoodByGrams(dal, 300);
    expect(scaledDal150.fiber).toBeGreaterThan(4);
    expect(scaledDal300.fiber).toBeCloseTo(scaledDal150.fiber * 2, 1);

    expect(classifyFoodIntelligence(dal).reliabilityLabel).toBe('verified_catalog');
    expect(
      classifyFoodIntelligence({
        id: 'custom_1',
        ownerId: 'u_1',
        verified: false,
        name: 'Homemade Special Pasta',
        servingLabel: '1 bowl',
        servingGrams: 200,
        calories: 320,
        protein: 11,
        carbs: 52,
        fat: 8,
      }).reliabilityLabel
    ).toBe('ai_estimate');

    // 3. AI Meal Photo preserves matched verified reliability & explicitly marks unmatched items as AI estimate
    globalThis.fetch = mockSupabaseFetch();
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        mealSummary: 'Toor Dal Tadka and Street Noodle Bowl',
        items: [
          {
            name: 'Toor Dal Tadka',
            servingLabel: '1 bowl (200 g)',
            quantity: 1,
            calories: 220,
            protein: 12,
            carbs: 30,
            fat: 6,
            xPercent: 30,
            yPercent: 40,
          },
          {
            name: 'Chef Mystery Fusion Ramen',
            servingLabel: '1 bowl',
            quantity: 1,
            calories: 480,
            protein: 16,
            carbs: 64,
            fat: 18,
            xPercent: 70,
            yPercent: 60,
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 150 },
    });

    const photoRes = await fetch(`${baseUrl}/api/ai/analyze-meal-photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_photo',
      },
      body: JSON.stringify({
        imageBase64: 'dGVzdA==',
        mimeType: 'image/jpeg',
        scanMode: 'meal',
        mealSlot: 'lunch',
      }),
    });

    expect(photoRes.status).toBe(200);
    const photoData = await photoRes.json();
    expect(photoData.items).toHaveLength(2);
    expect(photoData.items[0].reliabilityLabel).toBe('verified_catalog');
    expect(photoData.items[0].isEstimate).toBe(false);
    expect(photoData.items[0].fiber).toBeGreaterThan(5);

    expect(photoData.items[1].reliabilityLabel).toBe('ai_estimate');
    expect(photoData.items[1].isEstimate).toBe(true);
    expect(photoData.unmatchedFoods).toContain('Chef Mystery Fusion Ramen');
  });
});
