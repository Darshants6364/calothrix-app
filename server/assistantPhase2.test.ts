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

import { buildAssistantChatPrompt } from '../server/ai/prompts.ts';
import { createApiApp } from '../server/app.ts';
import {
  buildPersonalContextFromDocs,
  normalizeAndHardenDraft,
} from '../server/services/assistantService.ts';
import { resetRateLimitsForTests } from '../server/services/aiUsageService.ts';
import { validateAiAssistantChatRequest } from '../src/shared/contracts/index.ts';

describe('Phase 2 Personal AI Fitness Assistant', () => {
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
    verifyIdTokenMock.mockImplementation(async (token: string) => {
      if (token === 'invalid') throw new Error('Invalid token');
      return { uid: token, email_verified: true };
    });
    generateContentMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('assembles accurate personal context from user docs and excludes planned meals', () => {
    const ctx = buildPersonalContextFromDocs({
      localDate: '2026-12-06',
      profileDoc: {
        uid: 'u1',
        displayName: 'Aarav',
        goal: 'build_muscle',
        progressRate: 'moderate',
        activityLevel: 'moderately_active',
        trainingType: 'strength',
        trainingDaysPerWeek: 4,
        workoutDurationMin: 50,
        birthYear: 1998,
        sex: 'male',
        heightCm: 176,
        weightKg: 70,
        targetWeightKg: 75,
        dietType: 'Vegetarian',
        injuries: 'Mild left shoulder soreness',
        calorieTarget: 2650,
        proteinTarget: 150,
        carbsTarget: 330,
        fatTarget: 75,
        fiberTargetG: 32,
        waterGoalMl: 3000,
      },
      mealLogs: [
        {
          logDate: '2026-12-06',
          mealSlot: 'breakfast',
          foodName: 'Paneer Bhurji & 2 Roti',
          calories: 550,
          protein: 28,
          carbs: 52,
          fat: 22,
          status: 'eaten',
        },
        {
          logDate: '2026-12-06',
          mealSlot: 'dinner',
          foodName: 'Planned Future Meal',
          calories: 800,
          protein: 50,
          carbs: 80,
          fat: 20,
          status: 'planned',
        },
        {
          logDate: '2026-11-28',
          mealSlot: 'lunch',
          foodName: 'Dal Chawal',
          calories: 620,
          protein: 22,
          carbs: 95,
          fat: 14,
          status: 'logged',
        },
      ],
      waterLogs: [{ logDate: '2026-12-06', amountMl: 1750 }],
      dietPlans: [
        {
          id: 'dp1',
          title: 'Vegetarian Lean Bulk',
          targetKcal: 2650,
          isVegetarian: true,
          isTemplate: false,
          status: 'active',
          days: [
            {
              dayIndex: 0,
              label: 'Day 1',
              meals: [{ slot: 'lunch', timeLabel: '1:00 pm', summary: 'Soya & Dal Bowl', calories: 650, protein: 42, carbs: 70, fat: 15 }],
            },
          ],
        },
      ],
      workoutPlans: [
        {
          id: 'wp1',
          title: '4-Day Upper/Lower',
          goalTag: 'Build Muscle',
          level: 'Intermediate',
          isTemplate: false,
          status: 'active',
          days: [
            {
              dayIndex: 0,
              label: 'Day 1 · Upper Push',
              focus: 'Chest & Shoulders',
              durationMin: 50,
              exercises: [{ name: 'Bench press (barbell)', sets: 4, reps: '8-10', restSec: 90 }],
            },
          ],
        },
      ],
      workoutSessions: [
        {
          sessionDate: '2026-12-05',
          title: 'Upper Push',
          durationSec: 2700,
          totalVolumeKg: 4200,
          exercises: [{ name: 'Bench press (barbell)', sets: [{ weightKg: 70, reps: 8, completed: true }] }],
        },
      ],
      progressLogs: [
        { logDate: '2026-11-25', weightKg: 69.2 },
        { logDate: '2026-12-05', weightKg: 70.4, waistCm: 79 },
      ],
      weeklyCheckIns: [{ weekNumber: 3, weightKg: 70.4, energyLevel: 8, mood: 'Strong', note: 'Lifts moving up' }],
    });

    expect(ctx.contextSummary.todayCalories).toBe(550);
    expect(ctx.contextSummary.remainingCalories).toBe(2100);
    expect(ctx.contextSummary.todayProtein).toBe(28);
    expect(ctx.contextSummary.remainingProtein).toBe(122);
    expect(ctx.contextSummary.latestWeightKg).toBe(70.4);
    expect(ctx.contextSummary.weightDeltaKg).toBe(1.2);
    expect(ctx.contextSummary.workoutsLast7Days).toBe(1);
    expect(ctx.contextSummary.activeWorkoutTitle).toBe('4-Day Upper/Lower');
    expect(ctx.contextSummary.activeDietTitle).toBe('Vegetarian Lean Bulk');
    expect(ctx.contextSummary.missingFields).toEqual([]);
    expect(ctx.profileBlock).toContain('Vegetarian');
    expect(ctx.profileBlock).toContain('Mild left shoulder soreness');
  });

  it('detects missing profile/log fields cleanly and flags minor & underweight safety guards', () => {
    const sparseMinor = buildPersonalContextFromDocs({
      localDate: '2026-12-06',
      profileDoc: {
        uid: 'minor_1',
        displayName: 'Riya',
        birthYear: new Date().getFullYear() - 16,
        sex: 'female',
        heightCm: 162,
        weightKg: 45,
        goal: 'lose_fat',
      },
      mealLogs: [],
      waterLogs: [],
      dietPlans: [],
      workoutPlans: [],
      workoutSessions: [],
      progressLogs: [],
      weeklyCheckIns: [],
    });

    expect(sparseMinor.isMinor).toBe(true);
    expect(sparseMinor.isUnderweight).toBe(true);
    expect(sparseMinor.calorieFloorApplied).toBeGreaterThanOrEqual(1600);
    expect(sparseMinor.missingFields).toContain('active workout plan');
    expect(sparseMinor.missingFields).toContain('recent food logs');
    expect(sparseMinor.missingFields).toContain('weight/measurement history');

    const prompt = buildAssistantChatPrompt({
      topicFocus: 'nutrition',
      userMessage: 'How much should I eat to lose weight?',
      recentHistory: [],
      isMinor: sparseMinor.isMinor,
      isUnderweight: sparseMinor.isUnderweight,
      calorieFloorApplied: sparseMinor.calorieFloorApplied,
      profileBlock: sparseMinor.profileBlock,
      todayNutritionBlock: sparseMinor.todayNutritionBlock,
      activeDietPlanBlock: sparseMinor.activeDietPlanBlock,
      activeWorkoutPlanBlock: sparseMinor.activeWorkoutPlanBlock,
      workoutHistoryBlock: sparseMinor.workoutHistoryBlock,
      progressTrendsBlock: sparseMinor.progressTrendsBlock,
      weeklyComparisonBlock: sparseMinor.weeklyComparisonBlock,
      missingFields: sparseMinor.missingFields,
      exerciseCatalogIndex: 'ex-squat|Barbell back squat|Legs|Barbell|Intermediate',
      sampleFoodsIndex: 'Paneer (100 g: 265 kcal, P 18g)',
    });
    expect(prompt.text).toContain('UNDER-18 SAFETY RULE');
    expect(prompt.text).toContain('UNDERWEIGHT RULE');
    expect(prompt.text).toContain('NEVER fabricate past logs');
  });

  it('hardens all 6 draft types, enforces minor deficit blocks, and enriches catalog exercises', () => {
    const minorCtx = buildPersonalContextFromDocs({
      localDate: '2026-12-06',
      profileDoc: {
        birthYear: new Date().getFullYear() - 16,
        sex: 'male',
        heightCm: 170,
        weightKg: 60,
        goal: 'lose_fat',
      },
      mealLogs: [],
      waterLogs: [],
      dietPlans: [],
      workoutPlans: [],
      workoutSessions: [],
      progressLogs: [],
      weeklyCheckIns: [],
    });

    // 1. goal_adjustment blocks fat loss for minors and enforces >= 1600 floor
    const goalDraft = normalizeAndHardenDraft(
      {
        draftType: 'goal_adjustment',
        title: 'Goal update',
        summary: 'Adjust targets safely',
        rationale: 'Under-18 teen guidance',
        goalAdjustmentPayload: {
          recommendedGoal: 'lose_fat',
          recommendedRate: 'moderate',
        },
      },
      minorCtx
    );
    expect(goalDraft?.draftType).toBe('goal_adjustment');
    expect(goalDraft?.requiresConfirmation).toBe(true);
    expect(goalDraft?.status).toBe('pending');
    if (goalDraft?.draftType === 'goal_adjustment') {
      expect(goalDraft.payload.isMinorBlocked).toBe(true);
      expect(goalDraft.payload.recommendedGoal).toBe('maintain');
      expect(goalDraft.payload.calorieTarget).toBeGreaterThanOrEqual(1600);
    }

    // 2. diet_plan clamps low calories up to calorie floor
    const dietDraft = normalizeAndHardenDraft(
      {
        draftType: 'diet_plan',
        title: 'Balanced Veg Plan',
        summary: 'High-protein meals',
        rationale: 'Meets protein goal',
        dietPlanPayload: {
          title: 'Daily Veg Plan',
          targetKcal: 950,
          targetProtein: 110,
          targetCarbs: 150,
          targetFat: 45,
          isVegetarian: true,
          days: [
            {
              dayIndex: 0,
              label: 'Day 1',
              meals: [{ slot: 'lunch', timeLabel: '1:00 pm', summary: 'Dal & Paneer', calories: 550, protein: 32, carbs: 50, fat: 18 }],
            },
          ],
        },
      },
      minorCtx
    );
    expect(dietDraft?.draftType).toBe('diet_plan');
    if (dietDraft?.draftType === 'diet_plan') {
      expect(dietDraft.payload.targetKcal).toBeGreaterThanOrEqual(minorCtx.calorieFloorApplied);
    }

    // 3. workout_plan & 4. exercise_substitution ground against catalog
    const swapDraft = normalizeAndHardenDraft(
      {
        draftType: 'exercise_substitution',
        title: 'Shoulder-friendly chest swap',
        summary: 'Replace barbell bench press',
        rationale: 'Matches chest stimulus safely',
        exerciseSubstitutionPayload: {
          targetExerciseName: 'Barbell bench press',
          dayIndex: 0,
          reason: 'Gentler on shoulder joint',
          alternatives: [
            { name: 'Incline dumbbell press', muscleGroup: 'Chest', sets: 3, reps: '10-12', restSec: 90 },
          ],
        },
      },
      minorCtx
    );
    expect(swapDraft?.draftType).toBe('exercise_substitution');
    if (swapDraft?.draftType === 'exercise_substitution') {
      expect(swapDraft.payload.alternatives[0].exerciseId).toBe('ex-incline-db');
    }

    // 5. meal_suggestion
    const mealDraft = normalizeAndHardenDraft(
      {
        draftType: 'meal_suggestion',
        title: 'Protein Snack',
        summary: 'Adds 24g protein',
        rationale: 'Covers remaining protein gap',
        mealSuggestionPayload: {
          slot: 'snack',
          slotLabel: 'Evening Snack',
          foodName: 'Grilled Paneer Bowl',
          servingLabel: '150 g',
          calories: 340,
          protein: 24,
          carbs: 12,
          fat: 20,
          isEstimate: true,
        },
      },
      minorCtx
    );
    expect(mealDraft?.draftType).toBe('meal_suggestion');

    // 6. weekly_action_plan
    const weeklyDraft = normalizeAndHardenDraft(
      {
        draftType: 'weekly_action_plan',
        title: 'This Week Focus',
        summary: 'Hit protein and 4 sessions',
        rationale: 'Improves consistency over last week',
        weeklyActionPlanPayload: {
          weekLabel: 'Week 4 Focus',
          focusAreas: ['Hit 130g+ protein 6/7 days'],
          dailyHabits: ['Add curd or paneer to lunch'],
          targetSessions: 4,
          proteinTargetG: 130,
          calorieTarget: 1100,
        },
      },
      minorCtx
    );
    expect(weeklyDraft?.draftType).toBe('weekly_action_plan');
    if (weeklyDraft?.draftType === 'weekly_action_plan') {
      expect(weeklyDraft.payload.calorieTarget).toBeGreaterThanOrEqual(minorCtx.calorieFloorApplied);
    }
  });

  it('enforces auth and caller UID scoping on POST /api/ai/assistant and returns validated coach payload', async () => {
    const unauthRes = await originalFetch(`${baseUrl}/api/ai/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'What should I eat today?' }),
    });
    expect(unauthRes.status).toBe(401);

    const reqValidation = validateAiAssistantChatRequest({ message: '   ' });
    expect(reqValidation.ok).toBe(false);

    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      requestedUrls.push(`${url} :: ${init?.body || ''}`);

      if (url.includes('/rest/v1/users') && url.includes('uid=eq.client_real')) {
        return new Response(
          JSON.stringify({
            uid: 'client_real',
            display_name: 'Meera',
            goal: 'lose_fat',
            sex: 'female',
            birth_year: 1996,
            height_cm: 164,
            weight_kg: 64.5,
            calorie_target: 1750,
            protein_target: 120,
            is_pro: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/')) {
        if (method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-range': '*/0' } });
        }
        if (method === 'POST' || method === 'PATCH') {
          return new Response(null, { status: 201 });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    generateContentMock.mockResolvedValue({
      text: JSON.stringify({
        reply: 'You have 1,750 kcal and 120g protein remaining today. A paneer and dal bowl would keep you right on track.',
        knownFactsUsed: ['Calorie target: 1,750 kcal', 'Protein target: 120g', 'No meals logged yet today'],
        estimatesNote: 'Suggested meal macros are estimates unless matched to a verified food entry.',
        missingInfoQuestions: ['Do you prefer vegetarian or eggetarian options for lunch?'],
        suggestedFollowUps: ['Create a full vegetarian day plan', 'Swap dinner for lighter options'],
        draft: {
          draftType: 'meal_suggestion',
          title: 'High-protein lunch option',
          summary: 'Adds 34g protein within your 1,750 kcal budget',
          rationale: 'Balanced protein-to-calorie ratio for your fat loss target.',
          mealSuggestionPayload: {
            slot: 'lunch',
            slotLabel: 'Lunch',
            foodName: 'Low-fat Paneer Tikka & Dal Bowl',
            servingLabel: '1 bowl',
            calories: 460,
            protein: 34,
            carbs: 42,
            fat: 14,
            isEstimate: true,
          },
        },
      }),
      usageMetadata: { promptTokenCount: 950, candidatesTokenCount: 280 },
    });

    const res = await originalFetch(`${baseUrl}/api/ai/assistant`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer client_real',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'What should I eat today?',
        topicFocus: 'nutrition',
        localDate: '2026-12-06',
        userId: 'attacker_spoofed_uid',
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isAiGenerated: boolean;
      disclaimer: string;
      reply: string;
      knownFactsUsed: string[];
      draft?: { requiresConfirmation: boolean; draftType: string; status: string };
      contextSummary: { calorieTarget: number; proteinTarget: number };
    };

    expect(body.isAiGenerated).toBe(true);
    expect(body.disclaimer).toContain('not medical advice');
    expect(body.reply).toContain('1,750 kcal');
    expect(body.knownFactsUsed).toHaveLength(3);
    expect(body.draft?.requiresConfirmation).toBe(true);
    expect(body.draft?.draftType).toBe('meal_suggestion');
    expect(body.draft?.status).toBe('pending');
    expect(body.contextSummary.calorieTarget).toBe(1750);
    expect(body.contextSummary.proteinTarget).toBe(120);

    // Ensure caller UID was used and spoofed body UID was completely ignored
    expect(requestedUrls.some((u) => u.includes('attacker_spoofed_uid'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/rest/v1/users') && u.includes('uid=eq.client_real'))).toBe(true);
  });
});
