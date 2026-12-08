import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VERIFIED_INDIAN_FOODS } from '../src/data/catalog.ts';
import { EXERCISE_LIBRARY_DATA } from '../src/data/exercises.ts';
import type {
  DailyAdherence,
  DietPlan,
  MealLog,
  TrainerLink,
  WorkoutPlan,
  WorkoutSession,
} from '../src/types/calotrix.ts';
import { calculateNutritionPlan } from '../src/utils/nutritionCalculator.ts';
import {
  findSmartMealSubstitutions,
  generateSmartMealRecommendations,
  resolveEffectiveDietPlan,
} from '../src/utils/nutritionIntelligence.ts';
import { createDefaultOnboardingDraft } from '../src/utils/onboardingStorage.ts';
import {
  buildTrainerAttentionQueue,
  buildTrainerClientIntelligence,
} from '../src/utils/trainerIntelligence.ts';
import {
  collectWeeklyCoachingSnapshot,
  evaluateWeeklyAdaptation,
} from '../src/utils/weeklyAdaptiveEngine.ts';
import {
  analyzeWorkoutProgression,
  EXPERIENCE_PROGRAMMING_PROFILES,
  hardenAndValidateWorkoutPlan,
} from '../src/utils/workoutIntelligence.ts';

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Phase 9 End-to-End User Personas & UX Guardrails', () => {
  it('1. First-time beginner: defaults to beginner experience, clear targets, and approachable volume', () => {
    const draft = createDefaultOnboardingDraft();
    expect(draft.experienceLevel).toBe('beginner');
    expect(draft.units).toBe('metric');

    const beginnerProfile = EXPERIENCE_PROGRAMMING_PROFILES[draft.experienceLevel];
    expect(beginnerProfile.label).toBe('Beginner');
    expect(beginnerProfile.setsPerExerciseRange[1]).toBeLessThanOrEqual(3);
    expect(beginnerProfile.recoveryGuidance.length).toBeGreaterThan(20);

    const plan = calculateNutritionPlan({
      ageYears: draft.ageYears,
      sex: draft.sex,
      heightCm: draft.heightCm,
      weightKg: draft.weightKg,
      activityLevel: draft.activityLevel,
      goal: 'lose_fat',
      progressRate: 'moderate',
      trainingType: 'strength',
    });
    expect(plan.calorieTarget).toBeGreaterThanOrEqual(1200);
    expect(plan.proteinTarget).toBeGreaterThan(70);

    const hardened = hardenAndValidateWorkoutPlan({
      days: [
        {
          dayIndex: 1,
          label: 'Full Body A',
          focus: 'Full body fundamentals',
          durationMin: 45,
          exercises: [
            {
              exerciseId: 'barbell_squat',
              name: 'Barbell Squat',
              muscleGroup: 'Legs',
              sets: 5,
              reps: '5',
              restSec: 90,
            },
            {
              exerciseId: 'push_ups',
              name: 'Push-ups',
              muscleGroup: 'Chest',
              sets: 3,
              reps: '10',
              restSec: 60,
            },
          ],
        },
      ],
      experienceMode: 'beginner',
      equipmentProfile: 'full_gym',
      targetDaysPerWeek: 1,
      targetDurationMin: 45,
      goal: 'lose_fat',
      catalog: EXERCISE_LIBRARY_DATA,
    });

    expect(hardened.days[0].exercises.every((ex) => ex.sets <= 3)).toBe(true);
    expect(hardened.qualityReport.checks.length).toBeGreaterThan(0);
    const beginnerCheck = hardened.qualityReport.checks.find(
      (c) => c.id === 'beginner_suitability'
    );
    expect(beginnerCheck?.status).toBe('pass');
  });

  it('2. Intermediate gym user: structured split, smart meal recs, and dietary-safe substitutions', () => {
    const intermediateProfile = EXPERIENCE_PROGRAMMING_PROFILES.intermediate;
    expect(intermediateProfile.label).toBe('Intermediate');
    expect(intermediateProfile.setsPerExerciseRange[1]).toBeGreaterThanOrEqual(4);

    const targets = calculateNutritionPlan({
      ageYears: 27,
      sex: 'male',
      heightCm: 176,
      weightKg: 76,
      activityLevel: 'moderately_active',
      goal: 'build_muscle',
      progressRate: 'moderate',
      trainingType: 'strength',
    });

    const recs = generateSmartMealRecommendations({
      remainingCalories: 650,
      remainingProtein: 42,
      remainingCarbs: 75,
      remainingFat: 18,
      remainingFiber: 10,
      slot: 'dinner',
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: {
        dietType: 'vegetarian',
        foodAllergies: ['peanuts'],
      },
      limit: 5,
    });

    expect(recs.length).toBeGreaterThan(0);
    for (const rec of recs) {
      expect(rec.name.toLowerCase()).not.toContain('chicken');
      expect(rec.name.toLowerCase()).not.toContain('mutton');
      expect(rec.name.toLowerCase()).not.toContain('peanut');
    }

    const subs = findSmartMealSubstitutions({
      sourceName: 'Paneer Bhurji',
      targetCalories: 350,
      targetProtein: 22,
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: {
        dietType: 'vegetarian',
        foodAllergies: [],
      },
      limit: 4,
    });
    expect(subs.length).toBeGreaterThan(0);
    expect(targets.proteinTarget).toBeGreaterThanOrEqual(110);
  });

  it('3. Advanced athlete: RPE/RIR autoregulation, fatigue/deload checks, and weekly adaptive engine', () => {
    const advProfile = EXPERIENCE_PROGRAMMING_PROFILES.advanced;
    expect(advProfile.label).toBe('Advanced');
    expect(advProfile.rpeRange[1]).toBeGreaterThanOrEqual(9);
    expect(advProfile.progressionStrategy.toLowerCase()).toContain('rpe/rir');

    const sessions: WorkoutSession[] = [1, 2, 3, 4].map((idx) => ({
      id: `ws_${idx}`,
      userId: 'adv_1',
      title: 'Push Intensity',
      sessionDate: `2026-11-2${idx + 1}`,
      durationSec: 3600,
      totalVolumeKg: 5200,
      prsCount: 0,
      exercises: [
        {
          name: 'Barbell Bench Press',
          muscleGroup: 'Chest',
          sets: [
            { setNumber: 1, weightKg: 100, reps: 5, completed: true, rpe: 9.5 },
            { setNumber: 2, weightKg: 100, reps: 5, completed: true, rpe: 9.5 },
            { setNumber: 3, weightKg: 100, reps: 4, completed: true, rpe: 10 },
          ],
        },
      ],
    }));

    const progression = analyzeWorkoutProgression({
      workoutSessions: sessions,
      experienceMode: 'advanced',
      equipmentProfile: 'full_gym',
      recoveryFeedback: {
        readiness: 'fatigued',
        sorenessLevel: 8,
        sleepQuality: 'poor',
      },
    });
    expect(progression.deloadStatus.recommended).toBe(true);
    expect(progression.deloadStatus.urgency).not.toBe('none');

    const snapshot = collectWeeklyCoachingSnapshot({
      userId: 'adv_1',
      profile: {
        uid: 'adv_1',
        sex: 'male',
        birthYear: 1994,
        goal: 'build_muscle',
        calorieTarget: 2900,
        proteinTarget: 175,
        carbsTarget: 360,
        fatTarget: 80,
        fiberTargetG: 35,
        experienceLevel: 'advanced',
        timezone: 'Asia/Kolkata',
      },
      mealLogs: [],
      workoutSessions: sessions,
      progressLogs: [],
      weeklyCheckIns: [
        {
          id: 'ci_adv_1',
          userId: 'adv_1',
          weekNumber: 4,
          weightKg: 81.2,
          energyLevel: 4,
          mood: 'Fatigued',
          frontPhotoId: '',
          sidePhotoId: '',
          backPhotoId: '',
          note: 'High CNS fatigue on heavy bench sets',
          createdAt: '2026-11-30T08:00:00Z',
        },
      ],
      localDateOverride: '2026-12-01',
    });

    const evaluation = evaluateWeeklyAdaptation(snapshot);
    expect(evaluation.workoutAdaptation).toBeDefined();
    expect(evaluation.headline.length).toBeGreaterThan(5);
    expect(evaluation.summary.length).toBeGreaterThan(10);
  });

  it('4. Self-managed user: retains editable own plans and full self-coaching insights', () => {
    const ownPlan: DietPlan = {
      id: 'dp_self_1',
      ownerId: 'self_user',
      title: 'My Cut Plan',
      targetKcal: 1950,
      targetProtein: 145,
      targetCarbs: 195,
      targetFat: 60,
      days: [],
      isTemplate: false,
      status: 'active',
      versionMeta: {
        version: 1,
        source: 'client_custom',
        approvalStatus: 'approved',
      },
    };

    const resolved = resolveEffectiveDietPlan([ownPlan], 'self_user');
    expect(resolved.activePlan?.id).toBe('dp_self_1');
    expect(resolved.isTrainerAssigned).toBe(false);
    expect(resolved.editPermission).toBe('editable');
  });

  it('5. Trainer-managed client: enforces trainer plan precedence and sharing privacy boundaries', () => {
    const clientSelfPlan: DietPlan = {
      id: 'dp_client_own',
      ownerId: 'client_a',
      title: 'Old Self Plan',
      targetKcal: 1800,
      targetProtein: 120,
      targetCarbs: 180,
      targetFat: 60,
      days: [],
      isTemplate: false,
      status: 'active',
      versionMeta: {
        version: 1,
        source: 'client_custom',
        approvalStatus: 'approved',
      },
    };
    const coachAssignedPlan: DietPlan = {
      id: 'dp_coach_1',
      ownerId: 'coach_1',
      trainerId: 'coach_1',
      clientId: 'client_a',
      title: 'Coach Recomp Blueprint',
      targetKcal: 2150,
      targetProtein: 155,
      targetCarbs: 225,
      targetFat: 65,
      days: [],
      isTemplate: false,
      status: 'active',
      trainerPermissions: { clientCanEdit: 'swaps_only' },
      versionMeta: {
        version: 2,
        source: 'trainer',
        approvalStatus: 'approved',
      },
    };

    const resolved = resolveEffectiveDietPlan([clientSelfPlan, coachAssignedPlan], 'client_a');
    expect(resolved.activePlan?.id).toBe('dp_coach_1');
    expect(resolved.isTrainerAssigned).toBe(true);
    expect(resolved.editPermission).toBe('swaps_only');
    expect(resolved.trainerOverrodeIndividualPlans).toBe(true);

    const restrictedLink: TrainerLink = {
      id: 'coach_1_client_a',
      trainerId: 'coach_1',
      trainerName: 'Coach Priya',
      clientId: 'client_a',
      clientName: 'Riya',
      status: 'active',
      shareFood: false,
      shareWorkouts: true,
      shareWeight: false,
      sharePhotos: false,
    };

    const privateMeal: MealLog = {
      id: 'm_private',
      userId: 'client_a',
      logDate: '2026-12-01',
      mealSlot: 'lunch',
      foodName: 'Dal Tadka',
      calories: 380,
      protein: 18,
      carbs: 52,
      fat: 10,
      source: 'manual',
      status: 'logged',
      trainerId: 'coach_1',
      sharedWithTrainer: false,
    };

    const intel = buildTrainerClientIntelligence({
      link: restrictedLink,
      meals: [privateMeal],
      todayIso: '2026-12-02',
    });

    expect(intel.sharedScopes.shareFood).toBe(false);
    expect(intel.sharedScopes.shareWeight).toBe(false);
    expect(intel.sharedScopes.shareWorkouts).toBe(true);
    expect(intel.hiddenScopes.length).toBeGreaterThanOrEqual(2);
  });

  it('6. Trainer managing multiple clients: ranks multi-client attention queue and isolates reports', () => {
    const linkHighRisk: TrainerLink = {
      id: 'coach_1_c1',
      trainerId: 'coach_1',
      trainerName: 'Coach Vikram',
      clientId: 'c1',
      clientName: 'Arjun',
      status: 'active',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: false,
    };
    const linkOnTrack: TrainerLink = {
      id: 'coach_1_c2',
      trainerId: 'coach_1',
      trainerName: 'Coach Vikram',
      clientId: 'c2',
      clientName: 'Neha',
      status: 'active',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: true,
    };

    const onTrackAdherence: DailyAdherence[] = [0, -1, -2, -3, -4].map((offset) => {
      const day = 2 + offset;
      const date = day > 0 ? `2026-12-0${day}` : `2026-11-${30 + day}`;
      return {
        id: `c2_${date}`,
        userId: 'c2',
        date,
        foodLogged: true,
        workoutDone: true,
        calorieHit: true,
        proteinHit: true,
        trainerId: 'coach_1',
        sharedWithTrainer: true,
      };
    });

    const onTrackWorkouts: WorkoutSession[] = [
      {
        id: 'w_c2_1',
        userId: 'c2',
        title: 'Lower Hypertrophy',
        sessionDate: '2026-12-01',
        durationSec: 2700,
        totalVolumeKg: 4200,
        prsCount: 1,
        exercises: [],
        trainerId: 'coach_1',
        sharedWithTrainer: true,
      },
    ];

    const onTrackMeals: MealLog[] = [
      {
        id: 'm_c2_1',
        userId: 'c2',
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Chicken Tikka + Roti',
        calories: 620,
        protein: 48,
        carbs: 55,
        fat: 18,
        source: 'manual',
        status: 'logged',
        trainerId: 'coach_1',
        sharedWithTrainer: true,
      },
    ];

    const activeWorkoutPlanC2: WorkoutPlan = {
      id: 'wp_c2',
      ownerId: 'coach_1',
      trainerId: 'coach_1',
      clientId: 'c2',
      title: 'Neha 4-Day Split',
      goalTag: 'Muscle gain',
      weeksCount: 4,
      days: [],
      isTemplate: false,
      status: 'active',
    };

    const { queue, reportsByClientId } = buildTrainerAttentionQueue({
      links: [linkHighRisk, linkOnTrack],
      adherence: onTrackAdherence,
      workouts: onTrackWorkouts,
      meals: onTrackMeals,
      workoutPlans: [activeWorkoutPlanC2],
      todayIso: '2026-12-02',
    });

    expect(reportsByClientId.size).toBe(2);
    expect(reportsByClientId.get('c1')?.clientName).toBe('Arjun');
    expect(reportsByClientId.get('c2')?.clientName).toBe('Neha');
    expect(queue.some((s) => s.clientId === 'c1')).toBe(true);
    const topClientSignals = queue.filter((s) => s.clientId === 'c1');
    const c2Signals = queue.filter((s) => s.clientId === 'c2');
    const maxC1 = Math.max(...topClientSignals.map((s) => s.priorityScore), 0);
    const maxC2 = Math.max(...c2Signals.map((s) => s.priorityScore), 0);
    expect(maxC1).toBeGreaterThan(maxC2);
  });

  it('7. Phase 9 UX, Accessibility & Performance Guardrails hold across the codebase', () => {
    const css = readWorkspaceFile('src/index.css');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('prefers-reduced-motion');

    const commonUi = readWorkspaceFile('src/components/shared/CommonUI.tsx');
    expect(commonUi).toContain('export const ConfirmDialog');
    expect(commonUi).toContain('export const EmptyState');
    expect(commonUi).toContain('export const PageLoadingSkeleton');

    const appTsx = readWorkspaceFile('src/App.tsx');
    expect(appTsx).toContain('React.lazy');
    expect(appTsx).toContain('<Suspense');
    expect(appTsx).toContain('PageLoadingSkeleton');

    const appCtx = readWorkspaceFile('src/context/AppContext.tsx');
    expect(appCtx).toContain('prefers-color-scheme: dark');
    expect(appCtx).toContain('getDocs(');
    expect(appCtx).toContain('isTrainerActive');
    expect(appCtx).toContain('useMemo(');

    const progressProfile = readWorkspaceFile('src/components/client/ProgressAndProfileViews.tsx');
    expect(progressProfile).toContain('ConfirmDialog');

    const builders = readWorkspaceFile('src/components/trainer/TrainerBuilders.tsx');
    expect(builders).toContain('ConfirmDialog');
    expect(builders).toContain('EmptyState');

    const criticalFiles = [
      'src/components/shared/CommonUI.tsx',
      'src/components/client/NutritionViews.tsx',
      'src/components/client/WorkoutViews.tsx',
      'src/components/client/ProgressAndProfileViews.tsx',
      'src/components/client/AiAssistantView.tsx',
      'src/components/trainer/TrainerDashboardAndClients.tsx',
      'src/components/trainer/TrainerBuilders.tsx',
    ];
    for (const f of criticalFiles) {
      const content = readWorkspaceFile(f);
      expect(content).not.toMatch(/window\.(confirm|alert|open)\(/);
    }
  });
});
