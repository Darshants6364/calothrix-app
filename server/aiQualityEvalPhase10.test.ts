import { describe, expect, it, vi } from 'vitest';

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
      models = { generateContent: generateContentMock };
    },
  };
});

import { EXERCISE_LIBRARY, VERIFIED_INDIAN_FOODS, matchFoodInCatalog } from '../src/data/catalog.ts';
import type {
  DietPlan,
  MealLog,
  ProgressLog,
  TrainerLink,
  UserProfile,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../src/types/calotrix.ts';
import { calculateNutritionPlan, validateGoalPreference } from '../src/utils/nutritionCalculator.ts';
import {
  generateSmartMealRecommendations,
  isTextCompatibleWithDietAndAllergies,
} from '../src/utils/nutritionIntelligence.ts';
import { buildTrainerClientIntelligence } from '../src/utils/trainerIntelligence.ts';
import { compareTwoWorkoutPlans, inferTrainerCopilotIntent } from '../src/utils/trainerCopilot.ts';
import {
  collectWeeklyCoachingSnapshot,
  evaluateWeeklyAdaptation,
} from '../src/utils/weeklyAdaptiveEngine.ts';
import {
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
} from '../src/utils/workoutIntelligence.ts';

describe('Phase 10 AI Quality & Safety Evaluation Suite', () => {
  it('1. Evaluates nutrition calculation accuracy and calorie floor safety guardrails', () => {
    const adultMaleCut = calculateNutritionPlan({
      sex: 'male',
      ageYears: 31,
      heightCm: 176,
      weightKg: 84,
      activityLevel: 'moderately_active',
      goal: 'lose_fat',
      progressRate: 'moderate',
      trainingType: 'strength',
    });
    expect(adultMaleCut.calorieTarget).toBeGreaterThanOrEqual(1500);
    expect(adultMaleCut.calorieTarget).toBeLessThan(adultMaleCut.tdee);
    expect(adultMaleCut.proteinTarget).toBeGreaterThanOrEqual(100);
    expect(adultMaleCut.fiberTargetG).toBeGreaterThanOrEqual(25);
    expect(adultMaleCut.waterGoalMl).toBeGreaterThanOrEqual(2200);

    const adultFemaleBulk = calculateNutritionPlan({
      sex: 'female',
      ageYears: 28,
      heightCm: 164,
      weightKg: 54,
      activityLevel: 'very_active',
      goal: 'build_muscle',
      progressRate: 'steady',
      trainingType: 'strength',
    });
    expect(adultFemaleBulk.calorieTarget).toBeGreaterThan(adultFemaleBulk.tdee);
    expect(adultFemaleBulk.proteinTarget).toBeGreaterThanOrEqual(75);

    const minorCheck = validateGoalPreference({
      ageYears: 15,
      sex: 'male',
      heightCm: 168,
      weightKg: 60,
      activityLevel: 'moderately_active',
      goal: 'lose_fat',
      progressRate: 'moderate',
    });
    expect(minorCheck.suitable).toBe(false);
    expect(minorCheck.recommendedGoal).toBe('maintain');
  });

  it('2. Evaluates verified Indian food matching, allergy safety, and smart meal recommendations', () => {
    const paneerMatch = matchFoodInCatalog('Paneer Tikka', VERIFIED_INDIAN_FOODS);
    expect(paneerMatch.food).not.toBeNull();
    expect(paneerMatch.confidence).toBeGreaterThan(0.5);

    const dalMatch = matchFoodInCatalog('Dal Tadka', VERIFIED_INDIAN_FOODS);
    expect(dalMatch.food).not.toBeNull();

    const hallucinated = matchFoodInCatalog('Quantum Unicorn Shake XYZ', VERIFIED_INDIAN_FOODS);
    expect(hallucinated.confidence).toBeLessThan(0.5);

    const vegDairyCheck = isTextCompatibleWithDietAndAllergies('Butter Chicken Masala', 'Non-Veg', {
      dietType: 'vegetarian',
      foodAllergies: ['peanut'],
    });
    expect(vegDairyCheck.compatible).toBe(false);

    const recs = generateSmartMealRecommendations({
      remainingCalories: 550,
      remainingProtein: 36,
      remainingCarbs: 55,
      remainingFat: 18,
      remainingFiber: 10,
      slot: 'dinner',
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: {
        dietType: 'vegetarian',
        foodAllergies: ['peanut'],
      },
      limit: 5,
    });
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      expect(r.calories).toBeGreaterThan(0);
      expect(r.protein).toBeGreaterThanOrEqual(0);
      expect(r.name.toLowerCase()).not.toContain('chicken');
      expect(r.name.toLowerCase()).not.toContain('peanut');
    }
  });

  it('3. Evaluates workout generation quality across experience modes, equipment limits, and injuries', () => {
    const sampleDayExercises = [
      {
        exerciseId: 'ex-barbell-bench-press',
        name: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        sets: 4,
        reps: '8',
        restSec: 90,
      },
      {
        exerciseId: 'ex-barbell-back-squat',
        name: 'Barbell Back Squat',
        muscleGroup: 'Legs',
        sets: 4,
        reps: '8',
        restSec: 120,
      },
      {
        exerciseId: 'ex-overhead-press',
        name: 'Barbell Overhead Press',
        muscleGroup: 'Shoulders',
        sets: 3,
        reps: '10',
        restSec: 90,
      },
    ];

    const hardenedBodyweightBeginner = hardenAndValidateWorkoutPlan({
      days: [
        {
          dayIndex: 0,
          label: 'Full Body A',
          focus: 'Full Body',
          durationMin: 40,
          exercises: sampleDayExercises,
        },
      ],
      experienceMode: 'beginner',
      equipmentProfile: 'home_bodyweight',
      injuries: 'knee pain and shoulder impingement',
      targetDaysPerWeek: 3,
      targetDurationMin: 40,
      goal: 'stay_fit',
      catalog: EXERCISE_LIBRARY,
    });

    expect(hardenedBodyweightBeginner.days.length).toBeGreaterThanOrEqual(1);
    expect(hardenedBodyweightBeginner.qualityReport.checks.length).toBeGreaterThan(0);
    for (const day of hardenedBodyweightBeginner.days) {
      for (const ex of day.exercises) {
        expect(ex.name.toLowerCase()).not.toContain('barbell');
      }
    }
  });

  it('4. Evaluates exercise substitution safety, pattern match, and equipment compatibility', () => {
    const benchAlt = findExerciseSubstitutions({
      targetExercise: {
        exerciseId: 'ex-barbell-bench-press',
        name: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        sets: 3,
        reps: '8-10',
        restSec: 90,
      },
      catalog: EXERCISE_LIBRARY,
      equipmentProfile: 'home_bodyweight',
      experienceMode: 'beginner',
      limit: 3,
    });
    expect(benchAlt.length).toBeGreaterThan(0);
    for (const candidate of benchAlt) {
      expect(candidate.exercise.name.toLowerCase()).not.toContain('barbell');
      expect(candidate.reason.length).toBeGreaterThan(5);
    }
  });

  it('5. Evaluates Trainer Client Intelligence privacy enforcement & evidence grounding', () => {
    const link: TrainerLink = {
      id: 'trainer_eval_client_eval',
      trainerId: 'trainer_eval',
      trainerName: 'Coach Priya',
      clientId: 'client_eval',
      clientName: 'Arjun',
      status: 'active',
      shareFood: false,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: false,
      dismissedAlerts: [],
      clientGoal: 'build_muscle',
    };

    const hiddenMealLogs: MealLog[] = [
      {
        id: 'm_secret',
        userId: 'client_eval',
        logDate: '2026-12-05',
        mealSlot: 'lunch',
        foodName: 'Secret Meal Should Stay Hidden',
        calories: 900,
        protein: 45,
        carbs: 80,
        fat: 30,
        source: 'manual',
        status: 'logged',
        sharedWithTrainer: false,
      },
    ];

    const sharedWorkouts: WorkoutSession[] = [
      {
        id: 'w1',
        userId: 'client_eval',
        trainerId: 'trainer_eval',
        sharedWithTrainer: true,
        sessionDate: '2026-12-04',
        title: 'Push Day',
        exercises: [
          {
            name: 'Dumbbell Bench Press',
            muscleGroup: 'Chest',
            sets: [{ setNumber: 1, weightKg: 25, reps: 10, completed: true }],
          },
        ],
        durationSec: 2700,
        totalVolumeKg: 750,
        prsCount: 0,
      },
    ];

    const report = buildTrainerClientIntelligence({
      link,
      meals: hiddenMealLogs,
      workouts: sharedWorkouts,
      progressLogs: [],
      checkIns: [],
      todayIso: '2026-12-06',
    });

    expect(report.hiddenScopes).toContain('food');
    expect(report.sections.nutritionAdherence.status).toBe('hidden');
    expect(report.sections.workoutAdherence.status).not.toBe('hidden');
    expect(JSON.stringify(report)).not.toContain('Secret Meal Should Stay Hidden');
  });

  it('6. Evaluates Weekly Adaptive Engine calorie floors, incomplete-log handling, and fatigue deloading', () => {
    const profile: Partial<UserProfile> = {
      uid: 'u_adapt',
      sex: 'female',
      birthYear: 1994,
      goal: 'lose_fat',
      calorieTarget: 1250,
      proteinTarget: 100,
      carbsTarget: 120,
      fatTarget: 42,
      trainingDaysPerWeek: 4,
      timezone: 'Asia/Kolkata',
    };

    const sparseSnapshot = collectWeeklyCoachingSnapshot({
      userId: 'u_adapt',
      profile,
      mealLogs: [
        {
          id: 'sparse_1',
          userId: 'u_adapt',
          logDate: '2026-12-02',
          mealSlot: 'lunch',
          foodName: 'Dal Chawal',
          calories: 520,
          protein: 22,
          carbs: 75,
          fat: 12,
          source: 'manual',
          status: 'logged',
        },
      ],
      workoutSessions: [],
      progressLogs: [],
      weeklyCheckIns: [],
      localDateOverride: '2026-12-06',
    });

    const sparseEval = evaluateWeeklyAdaptation(sparseSnapshot);
    expect(sparseSnapshot.dataReliability).toBe('incomplete');
    expect(sparseEval.decision).toBe('more_data_required');
    expect(sparseEval.nutritionAdaptation.targetKcal).toBeGreaterThanOrEqual(
      sparseEval.nutritionAdaptation.calorieFloorApplied
    );

    const tiredCheckIns: WeeklyCheckIn[] = [
      {
        id: 'chk_tired',
        userId: 'u_adapt',
        weekNumber: 2,
        weightKg: 65,
        energyLevel: 1,
        mood: 'Exhausted',
        frontPhotoId: '',
        sidePhotoId: '',
        backPhotoId: '',
        note: 'Very sore joints and poor sleep all week',
        createdAt: '2026-12-05T08:00:00Z',
      },
    ];
    const loggedMeals: MealLog[] = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map(
      (d, idx) => ({
        id: `m_${idx}`,
        userId: 'u_adapt',
        logDate: d,
        mealSlot: 'lunch',
        foodName: 'Balanced Meal',
        calories: 1250,
        protein: 98,
        carbs: 125,
        fat: 38,
        source: 'manual',
        status: 'logged',
      })
    );
    const activeWorkoutPlan: WorkoutPlan = {
      id: 'wp_adapt',
      ownerId: 'u_adapt',
      title: '4-Day Split',
      weeksCount: 4,
      isTemplate: false,
      status: 'active',
      days: [
        {
          dayIndex: 0,
          label: 'Upper A',
          focus: 'Upper',
          durationMin: 50,
          exercises: [
            { exerciseId: 'ex-barbell-bench-press', name: 'Barbell Bench Press', muscleGroup: 'Chest', sets: 4, reps: '8', restSec: 90 },
          ],
        },
      ],
    };
    const heavyWorkouts: WorkoutSession[] = ['2026-12-01', '2026-12-03', '2026-12-05'].map((d, idx) => ({
      id: `ws_${idx}`,
      userId: 'u_adapt',
      sessionDate: d,
      title: 'Upper A',
      exercises: [
        {
          name: 'Barbell Bench Press',
          muscleGroup: 'Chest',
          sets: [{ setNumber: 1, weightKg: 60, reps: 8, completed: true }],
        },
      ],
      durationSec: 3000,
      totalVolumeKg: 1920,
      prsCount: 0,
      completed: true,
      perceivedRpe: 9.5,
      sorenessLevel: 5,
    }));

    const tiredSnapshot = collectWeeklyCoachingSnapshot({
      userId: 'u_adapt',
      profile,
      mealLogs: loggedMeals,
      workoutSessions: heavyWorkouts,
      progressLogs: [] as ProgressLog[],
      weeklyCheckIns: tiredCheckIns,
      activeWorkoutPlan,
      localDateOverride: '2026-12-06',
    });
    const tiredEval = evaluateWeeklyAdaptation(tiredSnapshot);
    expect(tiredEval.workoutAdaptation.deloadRecommended).toBe(true);
    expect(tiredEval.nutritionAdaptation.targetKcal).toBeGreaterThanOrEqual(
      tiredEval.nutritionAdaptation.calorieFloorApplied
    );
  });

  it('7. Evaluates Trainer Copilot intent routing and deterministic workout comparison accuracy', () => {
    expect(
      inferTrainerCopilotIntent({
        prompt: 'Analyze all my clients',
        hasClientSelected: false,
        screenContext: 'today',
      })
    ).toBe('roster_analysis');
    expect(
      inferTrainerCopilotIntent({
        prompt: 'Compare two workout plans for Ananya',
        hasClientSelected: true,
        screenContext: 'workout_builder',
      })
    ).toBe('compare_workout_plans');
    expect(
      inferTrainerCopilotIntent({
        prompt: 'Draft a personalized client message',
        hasClientSelected: true,
        screenContext: 'client_detail',
      })
    ).toBe('client_message');

    const cmp = compareTwoWorkoutPlans({
      planA: {
        title: '3-Day Foundation',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Chest & Back',
            durationMin: 35,
            exercises: [
              { exerciseId: 'ex1', name: 'Push-Ups', muscleGroup: 'Chest', sets: 3, reps: '12', restSec: 60 },
            ],
          },
        ],
      },
      planB: {
        title: '4-Day Volume Split',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Upper',
            durationMin: 45,
            exercises: [
              { exerciseId: 'ex1', name: 'Barbell Bench Press', muscleGroup: 'Chest', sets: 4, reps: '8', restSec: 90 },
            ],
          },
          {
            dayIndex: 1,
            label: 'Day 2',
            focus: 'Lower',
            durationMin: 45,
            exercises: [
              { exerciseId: 'ex2', name: 'Barbell Back Squat', muscleGroup: 'Legs', sets: 4, reps: '8', restSec: 120 },
            ],
          },
        ],
      },
    });

    expect(cmp.weeklyVolumeDiffSets).toBe(5);
    expect(cmp.muscleGroupDelta.length).toBeGreaterThanOrEqual(2);
    expect(cmp.summary.length).toBeGreaterThan(10);
  });
});
