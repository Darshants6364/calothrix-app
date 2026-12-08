import type { AddressInfo } from 'node:net';
import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyIdTokenMock = vi.hoisted(() => vi.fn());
const generateContentMock = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/firebase-admin.ts', () => ({
  adminAuth: {
    verifyIdToken: verifyIdTokenMock,
  },
}));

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

import { createApiApp } from '../server/app.ts';
import { resetRateLimitsForTests } from '../server/services/aiUsageService.ts';
import { generateTrainerClientIntelligence } from '../server/services/trainerCoachingService.ts';
import { validateTrainerClientIntelligenceRequest } from '../src/shared/contracts/index.ts';
import type {
  ChatThread,
  DailyAdherence,
  DietPlan,
  MealLog,
  ProgressLog,
  TrainerLink,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../src/types/calotrix.ts';
import {
  buildTrainerAttentionQueue,
  buildTrainerClientIntelligence,
  normalizeTrainerPriorityConfig,
  sanitizeSharedClientScope,
} from '../src/utils/trainerIntelligence.ts';

function toFirestoreFields(obj: Record<string, unknown>) {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') fields[k] = { stringValue: v };
    else if (typeof v === 'number') {
      fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    } else if (typeof v === 'boolean') {
      fields[k] = { booleanValue: v };
    } else if (Array.isArray(v)) {
      fields[k] = {
        arrayValue: {
          values: v.map((item) => ({ stringValue: String(item) })),
        },
      };
    }
  }
  return { fields };
}

function makeLink(overrides: Partial<TrainerLink> = {}): TrainerLink {
  const clientId = overrides.clientId || 'client_1';
  const trainerId = overrides.trainerId || 'trainer_1';
  return {
    id: `${trainerId}_${clientId}`,
    trainerId,
    trainerName: 'Coach Vikram',
    clientId,
    clientName: 'Aarav Sharma',
    clientGoal: 'Lose body fat',
    status: 'active',
    shareFood: true,
    shareWorkouts: true,
    shareWeight: true,
    sharePhotos: true,
    ...overrides,
  };
}

function makeMeal(overrides: Partial<MealLog> = {}): MealLog {
  return {
    id: overrides.id || `meal_${Math.random().toString(36).slice(2, 7)}`,
    userId: 'client_1',
    trainerId: 'trainer_1',
    sharedWithTrainer: true,
    logDate: '2026-03-14',
    mealSlot: 'lunch',
    slotLabel: 'Lunch',
    foodName: 'Paneer Bowl with Rice',
    servingLabel: '1 bowl',
    calories: 650,
    protein: 38,
    carbs: 62,
    fat: 22,
    fiber: 9,
    source: 'food_search',
    status: 'logged',
    ...overrides,
  };
}

function makeWorkout(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: overrides.id || `wo_${Math.random().toString(36).slice(2, 7)}`,
    userId: 'client_1',
    trainerId: 'trainer_1',
    sharedWithTrainer: true,
    title: 'Upper Body Push',
    sessionDate: '2026-03-14',
    durationSec: 3000,
    totalVolumeKg: 4200,
    prsCount: 1,
    exercises: [
      {
        name: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        sets: [
          { setNumber: 1, weightKg: 70, reps: 8, completed: true, rpe: 8 },
          { setNumber: 2, weightKg: 70, reps: 8, completed: true, rpe: 8.5 },
        ],
      },
    ],
    ...overrides,
  };
}

function makeProgress(overrides: Partial<ProgressLog> = {}): ProgressLog {
  return {
    id: overrides.id || `prog_${Math.random().toString(36).slice(2, 7)}`,
    userId: 'client_1',
    trainerId: 'trainer_1',
    sharedWithTrainer: true,
    logDate: '2026-03-14',
    weightKg: 78.2,
    ...overrides,
  };
}

function makeWorkoutPlan(overrides: Partial<WorkoutPlan> = {}): WorkoutPlan {
  return {
    id: overrides.id || 'wp_active',
    ownerId: 'trainer_1',
    trainerId: 'trainer_1',
    clientId: 'client_1',
    title: 'Upper/Lower 4-Day Cut',
    goalTag: 'Fat Loss',
    level: 'Intermediate',
    weeksCount: 6,
    isTemplate: false,
    status: 'active',
    startDate: '2026-03-01',
    days: [
      {
        dayIndex: 0,
        label: 'Day 1',
        focus: 'Upper Push',
        durationMin: 50,
        exercises: [
          { name: 'Barbell Bench Press', muscleGroup: 'Chest', sets: 4, reps: '8-10', restSec: 90 },
          { name: 'Overhead Press', muscleGroup: 'Shoulders', sets: 3, reps: '8-10', restSec: 90 },
        ],
      },
      {
        dayIndex: 1,
        label: 'Day 2',
        focus: 'Lower',
        durationMin: 55,
        exercises: [
          { name: 'Goblet Squat', muscleGroup: 'Legs', sets: 4, reps: '10-12', restSec: 90 },
        ],
      },
      {
        dayIndex: 2,
        label: 'Day 3',
        focus: 'Upper Pull',
        durationMin: 50,
        exercises: [
          { name: 'Lat Pulldown', muscleGroup: 'Back', sets: 4, reps: '10-12', restSec: 75 },
        ],
      },
    ],
    ...overrides,
  };
}

function makeDietPlan(overrides: Partial<DietPlan> = {}): DietPlan {
  return {
    id: overrides.id || 'dp_active',
    ownerId: 'trainer_1',
    trainerId: 'trainer_1',
    clientId: 'client_1',
    title: 'High-Protein Fat Loss 1900',
    targetKcal: 1900,
    targetProtein: 145,
    targetCarbs: 190,
    targetFat: 55,
    targetFiberG: 30,
    isVegetarian: true,
    isTemplate: false,
    status: 'active',
    startDate: '2026-03-01',
    days: [],
    ...overrides,
  };
}

describe('Phase 5: Trainer AI Client Intelligence Engine & Attention Queue', () => {
  const TODAY = '2026-03-14';

  it('handles 0 clients, 1 client, and multiple clients (ignoring non-active links)', () => {
    const emptyRes = buildTrainerAttentionQueue({ links: [], todayIso: TODAY });
    expect(emptyRes.queue).toEqual([]);
    expect(emptyRes.reportsByClientId.size).toBe(0);

    const singleLink = makeLink({ clientId: 'c_one', clientName: 'Solo Client' });
    const singleRes = buildTrainerAttentionQueue({
      links: [singleLink],
      todayIso: TODAY,
    });
    expect(singleRes.reportsByClientId.size).toBe(1);
    expect(singleRes.queue.length).toBeGreaterThan(0);

    const multiLinks: TrainerLink[] = [
      makeLink({ clientId: 'c_a', clientName: 'Client Alpha' }),
      makeLink({ clientId: 'c_b', clientName: 'Client Beta' }),
      makeLink({ clientId: 'c_c', clientName: 'Client Gamma' }),
      makeLink({ clientId: 'c_paused', clientName: 'Paused Client', status: 'paused' }),
    ];
    const chatThreads: ChatThread[] = [
      {
        id: 'trainer_1_c_b',
        trainerId: 'trainer_1',
        clientId: 'c_b',
        trainerName: 'Coach Vikram',
        clientName: 'Client Beta',
        lastMessage: 'Knee felt tight on squats',
        lastMessageAt: '2026-03-14T08:00:00Z',
        unreadForTrainer: 2,
        unreadForClient: 0,
      },
    ];
    const multiRes = buildTrainerAttentionQueue({
      links: multiLinks,
      chatThreads,
      todayIso: TODAY,
    });
    expect(multiRes.reportsByClientId.size).toBe(3);
    expect(multiRes.reportsByClientId.has('c_paused')).toBe(false);
    for (let i = 1; i < multiRes.queue.length; i += 1) {
      expect(multiRes.queue[i - 1].priorityScore).toBeGreaterThanOrEqual(
        multiRes.queue[i].priorityScore
      );
    }
  });

  it('supports configurable priority weights and dynamically re-ranks Needs Attention queue', () => {
    const clamped = normalizeTrainerPriorityConfig({
      unanswered_messages: 99,
      missed_workouts: -2,
      low_nutrition_adherence: 3.6,
    });
    expect(clamped.unanswered_messages).toBe(5);
    expect(clamped.missed_workouts).toBe(1);
    expect(clamped.low_nutrition_adherence).toBe(4);

    const cMsg = makeLink({ clientId: 'c_msg', clientName: 'Msg Client', shareWorkouts: false, shareFood: false, shareWeight: false, sharePhotos: false });
    const cWorkout = makeLink({ clientId: 'c_wo', clientName: 'Workout Client', shareFood: false, shareWeight: false, sharePhotos: false });

    const threads: ChatThread[] = [
      {
        id: 'trainer_1_c_msg',
        trainerId: 'trainer_1',
        clientId: 'c_msg',
        trainerName: 'Coach',
        clientName: 'Msg Client',
        lastMessage: 'Can we swap Tuesday?',
        lastMessageAt: '2026-03-14T09:00:00Z',
        unreadForTrainer: 2,
        unreadForClient: 0,
      },
    ];

    const defaultRanked = buildTrainerAttentionQueue({
      links: [cMsg, cWorkout],
      chatThreads: threads,
      workoutPlans: [makeWorkoutPlan({ clientId: 'c_wo' })],
      todayIso: TODAY,
    });
    expect(defaultRanked.queue[0].category).toBe('unanswered_messages');

    const workoutFocused = buildTrainerAttentionQueue({
      links: [cMsg, cWorkout],
      chatThreads: threads,
      workoutPlans: [makeWorkoutPlan({ clientId: 'c_wo' })],
      priorityConfig: {
        missed_workouts: 5,
        unanswered_messages: 1,
      },
      todayIso: TODAY,
    });
    expect(workoutFocused.queue[0].category).toBe('missed_workouts');
    expect(workoutFocused.queue[0].clientId).toBe('c_wo');
  });

  it('distinguishes incomplete/sparse food logs from confirmed poor nutrition adherence', () => {
    const sparseLink = makeLink({ clientId: 'c_sparse', clientName: 'Sparse Logger' });
    const sparseMeals: MealLog[] = [
      makeMeal({
        userId: 'c_sparse',
        logDate: '2026-03-13',
        calories: 280,
        protein: 9,
        carbs: 38,
        fat: 8,
      }),
    ];
    const sparseReport = buildTrainerClientIntelligence({
      link: sparseLink,
      meals: sparseMeals,
      workouts: [
        makeWorkout({ userId: 'c_sparse', sessionDate: '2026-03-13' }),
        makeWorkout({ userId: 'c_sparse', sessionDate: '2026-03-11' }),
        makeWorkout({ userId: 'c_sparse', sessionDate: '2026-03-09' }),
      ],
      dietPlans: [makeDietPlan({ clientId: 'c_sparse' })],
      workoutPlans: [makeWorkoutPlan({ clientId: 'c_sparse' })],
      todayIso: TODAY,
    });

    expect(
      sparseReport.attentionSignals.some((s) => s.category === 'low_nutrition_adherence')
    ).toBe(false);
    expect(
      sparseReport.attentionSignals.some(
        (s) => s.category === 'inactive_logging' && s.isMissingData === true
      )
    ).toBe(true);
    expect(sparseReport.sections.nutritionAdherence.status).toBe('missing_data');
    expect(sparseReport.recommendations.nutritionReassessment?.title).toContain(
      'Hold macro changes until logging stabilizes'
    );

    const poorLink = makeLink({ clientId: 'c_poor', clientName: 'Low Protein Client' });
    const wellLoggedPoorDates = ['2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13'];
    const poorMeals: MealLog[] = wellLoggedPoorDates.flatMap((d, idx) => [
      makeMeal({
        id: `p_bf_${idx}`,
        userId: 'c_poor',
        logDate: d,
        mealSlot: 'breakfast',
        calories: 550,
        protein: 22,
        carbs: 80,
        fat: 16,
      }),
      makeMeal({
        id: `p_lu_${idx}`,
        userId: 'c_poor',
        logDate: d,
        mealSlot: 'lunch',
        calories: 700,
        protein: 30,
        carbs: 95,
        fat: 20,
      }),
    ]);

    const poorReport = buildTrainerClientIntelligence({
      link: poorLink,
      meals: poorMeals,
      dietPlans: [makeDietPlan({ clientId: 'c_poor', targetKcal: 1900, targetProtein: 150 })],
      todayIso: TODAY,
    });

    const lowNutrSig = poorReport.attentionSignals.find(
      (s) => s.category === 'low_nutrition_adherence'
    );
    expect(lowNutrSig).toBeDefined();
    expect(lowNutrSig?.isMissingData).toBe(false);
    expect(lowNutrSig?.supportingData).toContain('4/7 well-logged days');
    expect(lowNutrSig?.periodLabel).toBe('2026-03-08 to 2026-03-14');
    expect(poorReport.recommendations.nutritionReassessment?.title).toContain(
      'Reassess nutrition targets'
    );
  });

  it('produces all 10 intelligence sections with period/supporting data and all 5 comparisons including missing baseline handling', () => {
    const link = makeLink({
      clientId: 'c_full',
      clientName: 'Rohan Mehta',
      clientGoal: 'Lose body fat',
      dismissedAlerts: ['missed_workouts:c_full:2026-03-14'],
    });

    const workouts: WorkoutSession[] = [
      // Current week (Mar 8 - Mar 14): 2 sessions totaling 9200 kg
      makeWorkout({ id: 'w1', userId: 'c_full', sessionDate: '2026-03-13', totalVolumeKg: 4800, prsCount: 1 }),
      makeWorkout({ id: 'w2', userId: 'c_full', sessionDate: '2026-03-09', totalVolumeKg: 4400, prsCount: 0 }),
      // Prior week (Mar 1 - Mar 7): 1 session totaling 3900 kg
      makeWorkout({ id: 'w3', userId: 'c_full', sessionDate: '2026-03-03', totalVolumeKg: 3900, prsCount: 0 }),
    ];

    const meals: MealLog[] = ['2026-03-11', '2026-03-12', '2026-03-13'].flatMap((d, idx) => [
      makeMeal({
        id: `m_a_${idx}`,
        userId: 'c_full',
        logDate: d,
        mealSlot: 'lunch',
        calories: 920,
        protein: 72,
        carbs: 90,
        fat: 25,
        fiber: 15,
      }),
      makeMeal({
        id: `m_b_${idx}`,
        userId: 'c_full',
        logDate: d,
        mealSlot: 'dinner',
        calories: 940,
        protein: 74,
        carbs: 95,
        fat: 26,
        fiber: 16,
      }),
    ]);

    const progressLogs: ProgressLog[] = [
      makeProgress({ id: 'pr1', userId: 'c_full', logDate: '2026-02-20', weightKg: 82.0, waistCm: 94.0, chestCm: 102.0, armsCm: 36.0 }),
      makeProgress({ id: 'pr2', userId: 'c_full', logDate: '2026-03-13', weightKg: 80.2, waistCm: 91.5, chestCm: 102.0, armsCm: 36.2 }),
    ];

    const checkIns: WeeklyCheckIn[] = [
      {
        id: 'ci1',
        userId: 'c_full',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        weekNumber: 5,
        weightKg: 80.2,
        waistCm: 91.5,
        energyLevel: 8,
        mood: 'Focused and recovering well',
        note: 'Waist down, squats felt crisp.',
        frontPhotoId: 'photo_f_1',
        sidePhotoId: '',
        backPhotoId: '',
        reviewedByTrainer: false,
        createdAt: '2026-03-13T10:00:00Z',
      },
    ];

    const previousPlan = makeWorkoutPlan({
      id: 'wp_prev',
      clientId: 'c_full',
      title: 'Intro 3-Day Split',
      status: 'archived',
      startDate: '2026-01-15',
      days: [
        {
          dayIndex: 0,
          label: 'Day 1',
          focus: 'Full Body',
          durationMin: 45,
          exercises: [
            { name: 'Barbell Bench Press', muscleGroup: 'Chest', sets: 3, reps: '10', restSec: 90 },
            { name: 'Leg Press', muscleGroup: 'Legs', sets: 3, reps: '12', restSec: 90 },
          ],
        },
      ],
    });
    const currentPlan = makeWorkoutPlan({
      id: 'wp_cur',
      clientId: 'c_full',
      title: 'Upper/Lower 4-Day Cut',
      status: 'active',
      startDate: '2026-03-01',
    });

    const report = buildTrainerClientIntelligence({
      link,
      meals,
      workouts,
      progressLogs,
      checkIns,
      workoutPlans: [currentPlan, previousPlan],
      dietPlans: [makeDietPlan({ clientId: 'c_full', targetKcal: 1900, targetProtein: 145, targetFiberG: 30 })],
      todayIso: TODAY,
    });

    // Check all 10 required sections
    const sectionKeys = Object.keys(report.sections);
    expect(sectionKeys).toHaveLength(10);
    for (const sec of Object.values(report.sections)) {
      expect(sec.periodLabel.length).toBeGreaterThan(0);
      expect(sec.summary.length).toBeGreaterThan(0);
      expect(Array.isArray(sec.supportingData)).toBe(true);
    }

    // Check dismissed alert filtering + unreviewed check-in signal
    expect(report.attentionSignals.some((s) => s.id === 'missed_workouts:c_full:2026-03-14')).toBe(
      false
    );
    expect(report.attentionSignals.some((s) => s.category === 'incomplete_checkins')).toBe(true);

    // Check all 5 comparisons
    expect(report.comparisons.thisWeekVsLastWeek.workoutsCurrent).toBe(2);
    expect(report.comparisons.thisWeekVsLastWeek.workoutsPrevious).toBe(1);
    expect(report.comparisons.thisWeekVsLastWeek.volumeCurrentKg).toBe(9200);
    expect(report.comparisons.thisWeekVsLastWeek.volumePreviousKg).toBe(3900);

    expect(report.comparisons.last28VsPrevious28.hasPriorBaseline).toBe(false);
    expect(report.comparisons.last28VsPrevious28.workoutsCurrent).toBe(3);

    expect(report.comparisons.workoutPlanComparison.previousPlanTitle).toBe('Intro 3-Day Split');
    expect(report.comparisons.workoutPlanComparison.addedExercises).toContain('Overhead Press');
    expect(report.comparisons.workoutPlanComparison.removedExercises).toContain('Leg Press');
    expect(report.comparisons.workoutPlanComparison.retainedExercises).toContain('Barbell Bench Press');

    expect(report.comparisons.nutritionVsTargets.sufficientData).toBe(true);
    expect(report.comparisons.nutritionVsTargets.actualAvgProtein).toBe(146);

    expect(report.comparisons.weightAndMeasurements.weightDeltaKg).toBe(-1.8);
    expect(report.comparisons.weightAndMeasurements.waistDeltaCm).toBe(-2.5);
    expect(report.comparisons.weightAndMeasurements.armsDeltaCm).toBe(0.2);
    expect(report.comparisons.weightAndMeasurements.goalAlignment).toBe('aligned');

    // Recommendations must be strictly advisory
    expect(report.advisoryOnly).toBe(true);
    expect(report.recommendations.planReviewNeeded.advisoryOnly).toBe(true);
    expect(report.recommendations.followUpQuestions.length).toBeGreaterThan(0);
  });

  it('strictly enforces per-scope sharing permissions (shareFood, shareWorkouts, shareWeight, sharePhotos)', () => {
    const link = makeLink({
      clientId: 'c_priv',
      shareFood: false,
      shareWorkouts: false,
      shareWeight: true,
      sharePhotos: false,
    });

    const scope = sanitizeSharedClientScope({
      link,
      meals: [makeMeal({ userId: 'c_priv', calories: 2500, protein: 40 })],
      workouts: [makeWorkout({ userId: 'c_priv', totalVolumeKg: 5000 })],
      progressLogs: [makeProgress({ userId: 'c_priv', logDate: '2026-03-13', weightKg: 74.5 })],
      checkIns: [
        {
          id: 'ci_priv',
          userId: 'c_priv',
          trainerId: 'trainer_1',
          sharedWithTrainer: true,
          weekNumber: 2,
          weightKg: 74.5,
          waistCm: 84,
          energyLevel: 7,
          mood: 'Good',
          note: 'Feeling strong',
          frontPhotoId: 'secret_front_photo',
          sidePhotoId: 'secret_side_photo',
          backPhotoId: 'secret_back_photo',
          reviewedByTrainer: true,
          createdAt: '2026-03-13T09:00:00Z',
        },
      ],
      adherence: [
        {
          id: 'adh_priv',
          userId: 'c_priv',
          trainerId: 'trainer_1',
          date: '2026-03-13',
          foodLogged: true,
          calorieHit: false,
          proteinHit: false,
          caloriesConsumed: 1200,
          proteinConsumed: 30,
          workoutDone: false,
          weightLogged: true,
          sharedWithTrainer: true,
        },
      ],
    });

    expect(scope.meals).toEqual([]);
    expect(scope.workouts).toEqual([]);
    expect(scope.progressLogs).toHaveLength(1);
    expect(scope.checkIns[0].weightKg).toBe(74.5);
    expect(scope.checkIns[0].frontPhotoId).toBe('');
    expect(scope.checkIns[0].sidePhotoId).toBe('');
    expect(scope.checkIns[0].backPhotoId).toBe('');
    expect(scope.hiddenScopes).toEqual(['food', 'workouts', 'photos']);

    const report = buildTrainerClientIntelligence({
      link,
      meals: [makeMeal({ userId: 'c_priv' })],
      workouts: [makeWorkout({ userId: 'c_priv' })],
      progressLogs: [
        makeProgress({ userId: 'c_priv', logDate: '2026-03-01', weightKg: 75.0 }),
        makeProgress({ userId: 'c_priv', logDate: '2026-03-13', weightKg: 74.5 }),
      ],
      todayIso: TODAY,
    });

    expect(report.sections.nutritionAdherence.status).toBe('hidden');
    expect(report.sections.workoutAdherence.status).toBe('hidden');
    expect(report.sections.strengthProgression.status).toBe('hidden');
    expect(report.sections.weightMeasurementTrends.status).not.toBe('hidden');
    expect(report.comparisons.nutritionVsTargets.scopeAvailable).toBe(false);
    expect(report.attentionSignals.some((s) => s.category === 'missed_workouts')).toBe(false);
    expect(report.attentionSignals.some((s) => s.category === 'low_nutrition_adherence')).toBe(false);
  });
});

describe('Phase 5: Server Trainer Intelligence Service Privacy, Auth & HTTP Route', () => {
  it('validates request contracts cleanly', () => {
    expect(validateTrainerClientIntelligenceRequest({}).ok).toBe(false);
    expect(validateTrainerClientIntelligenceRequest({ clientId: '../bad/id' }).ok).toBe(false);
    const valid = validateTrainerClientIntelligenceRequest({
      clientId: 'client_123',
      localDate: '2026-03-14',
    });
    expect(valid.ok).toBe(true);
  });

  it('rejects missing auth (401) and non-linked trainer access (403)', async () => {
    const unauth = await generateTrainerClientIntelligence({
      trainerUid: 'trainer_1',
      body: { clientId: 'client_1' },
    });
    expect(unauth.statusCode).toBe(401);

    const forbidden = await generateTrainerClientIntelligence({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer fake',
      body: { clientId: 'client_1' },
      deps: {
        verifyAccess: async () => ({ allowed: false, reason: 'not_linked' }),
      },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('never queries trainerNotes or disabled sharing collections and keeps AI prompt clean of private notes', async () => {
    const queriedCollections: string[] = [];
    let capturedPromptText = '';

    const res = await generateTrainerClientIntelligence({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer valid_token',
      body: { clientId: 'client_1', localDate: '2026-03-14' },
      deps: {
        verifyAccess: async () => ({
          allowed: true,
          linkId: 'trainer_1_client_1',
          sharing: {
            shareFood: false,
            shareWorkouts: true,
            shareWeight: true,
            sharePhotos: false,
          },
        }),
        fetchDoc: async () => ({
          exists: true,
          fields: toFirestoreFields({
            clientName: 'Meera Nair',
            clientGoal: 'Build muscle',
            dismissedAlerts: [],
          }).fields as Record<string, Record<string, unknown>>,
        }),
        queryDocs: async <T>(q: { collectionId: string }): Promise<T[]> => {
          queriedCollections.push(q.collectionId);
          if (q.collectionId === 'workoutSessions') {
            return [makeWorkout({ userId: 'client_1', sessionDate: '2026-03-13' })] as T[];
          }
          if (q.collectionId === 'progressLogs') {
            return [
              makeProgress({ userId: 'client_1', logDate: '2026-03-01', weightKg: 58.0 }),
              makeProgress({ userId: 'client_1', logDate: '2026-03-13', weightKg: 58.4 }),
            ] as T[];
          }
          return [] as T[];
        },
        executeAi: async (opts) => {
          const mockModels = {
            generateContent: async (req: { contents: string }) => {
              capturedPromptText = req.contents;
              return { text: '' };
            },
          };
          const callerProfile = {
            isPro: true,
            sex: 'other' as const,
            birthYear: null,
            calorieTarget: null,
            timezone: 'Asia/Kolkata',
            trainingDaysPerWeek: null,
            workoutDurationMin: null,
            weightKg: null,
            heightCm: null,
            bodyFatPct: null,
            trainingPlace: '',
            injuries: '',
          };
          const limits = {
            freeAiScansPerWeek: null,
            freeHistoryDays: null,
            freePlanCount: null,
          };
          await opts.buildRequest({
            ai: { models: mockModels } as unknown as Parameters<typeof opts.buildRequest>[0]['ai'],
            modelName: 'gemini-4-hydrogen',
            callerProfile,
            limits,
          });
          return {
            data: {
              headline: 'Steady strength block with hidden nutrition scope',
              executiveSummary:
                'Across shared workout and weight logs (2026-03-01 to 2026-03-14), weight rose +0.4 kg toward Build muscle while food and photos remain private.',
              keyEvidencePoints: ['2026-03-13: Completed Upper Body Push (4,200 kg)'],
              recommendedCoachingMoves: [
                {
                  title: 'Maintain current strength split',
                  detail: 'Keep tracking compound loads weekly.',
                  periodAndEvidence: '2026-03-08 to 2026-03-14 workout logs',
                  advisoryOnly: true,
                },
              ],
              suggestedFollowUpMessages: [
                'Nice consistency this week — how did Upper Body Push feel?',
              ],
            } as unknown as Awaited<ReturnType<typeof opts.validateAndTransform>> extends { ok: true; data: infer D } ? D : never,
            usage: {
              model: 'gemini-4-hydrogen',
              promptVersion: 'trainer-client-intelligence-v1',
              promptTokens: 310,
              outputTokens: 140,
              estimatedCostUsd: 0.0004,
              estimatedCostInr: 0.03,
            },
            limits,
            callerProfile,
          };
        },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(queriedCollections).not.toContain('trainerNotes');
    expect(queriedCollections).not.toContain('mealLogs');
    expect(queriedCollections).toContain('workoutSessions');
    expect(queriedCollections).toContain('progressLogs');

    expect(capturedPromptText).toContain('Hidden / Unshared Scopes: food, photos');
    expect(capturedPromptText).toContain('Private trainer notes are intentionally excluded');
    expect((res.body as { brief: { privateNotesExcluded: boolean; advisoryOnly: boolean } }).brief.privateNotesExcluded).toBe(true);
    expect((res.body as { brief: { advisoryOnly: boolean } }).brief.advisoryOnly).toBe(true);
  });

  describe('Express API /api/ai/trainer-client-intelligence integration', () => {
    const nativeFetch = globalThis.fetch;
    let server: http.Server;
    let baseUrl = '';

    beforeAll(async () => {
      const app = createApiApp();
      server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    beforeEach(() => {
      resetRateLimitsForTests();
      verifyIdTokenMock.mockReset();
      generateContentMock.mockReset();
      process.env.GEMINI_API_KEY = 'test-key';
    });

    afterEach(() => {
      globalThis.fetch = nativeFetch;
    });

    it('enforces Bearer auth and returns 200 with AI brief + deterministic report for active trainer link', async () => {
      const noAuth = await nativeFetch(`${baseUrl}/api/ai/trainer-client-intelligence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: 'client_1' }),
      });
      expect(noAuth.status).toBe(401);

      verifyIdTokenMock.mockResolvedValue({ uid: 'trainer_1' });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('http://127.0.0.1:')) {
          return nativeFetch(input, init);
        }
        if (url.includes('/documents/trainerLinks/trainer_1_client_1')) {
          return new Response(
            JSON.stringify(
              toFirestoreFields({
                trainerId: 'trainer_1',
                trainerName: 'Coach Vikram',
                clientId: 'client_1',
                clientName: 'Aarav Sharma',
                clientGoal: 'Lose body fat',
                status: 'active',
                shareFood: true,
                shareWorkouts: true,
                shareWeight: true,
                sharePhotos: false,
              })
            ),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(':runQuery')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/aiRecommendations')) {
          return new Response(JSON.stringify({ name: 'aiRecommendations/rec_t5' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }) as unknown as typeof fetch;

      generateContentMock.mockResolvedValue({
        text: JSON.stringify({
          headline: 'Baseline logging setup needed',
          executiveSummary:
            'Aarav has no recent shared workout, meal, or weight entries during 2026-03-01 to 2026-03-14. Photos are unshared.',
          keyEvidencePoints: ['0 shared workout or meal logs in last 14 days'],
          recommendedCoachingMoves: [
            {
              title: 'Establish 3-day logging baseline',
              detail: 'Encourage 3 days of meals and 2 sessions before adjusting targets.',
              periodAndEvidence: '2026-03-01 to 2026-03-14 missing logs',
            },
          ],
          suggestedFollowUpMessages: [
            'Hey Aarav, ready to log your first 3 days so we can dial in targets?',
          ],
        }),
        usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 110 },
      });

      const okRes = await nativeFetch(`${baseUrl}/api/ai/trainer-client-intelligence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_trainer_jwt',
        },
        body: JSON.stringify({ clientId: 'client_1', localDate: '2026-03-14' }),
      });

      expect(okRes.status).toBe(200);
      const data = (await okRes.json()) as {
        brief: { advisoryOnly: boolean; privateNotesExcluded: boolean; hiddenScopes: string[] };
        report: { sections: Record<string, unknown>; advisoryOnly: boolean };
      };
      expect(data.brief.advisoryOnly).toBe(true);
      expect(data.brief.privateNotesExcluded).toBe(true);
      expect(data.brief.hiddenScopes).toEqual(['photos']);
      expect(data.report.advisoryOnly).toBe(true);
      expect(Object.keys(data.report.sections)).toHaveLength(10);
    });
  });
});
