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

import { EXERCISE_LIBRARY_DATA } from '../src/data/exercises.ts';
import { createApiApp } from '../server/app.ts';
import { resetRateLimitsForTests } from '../server/services/aiUsageService.ts';
import {
  validateGenerateWorkoutPlanRequest,
  validateWorkoutPlan,
} from '../src/shared/contracts/index.ts';
import type { WorkoutPlanDay, WorkoutSession } from '../src/types/calotrix.ts';
import {
  analyzeWorkoutProgression,
  buildDeloadAdjustedDays,
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
  isExerciseCompatibleWithEquipment,
  validateWorkoutPlanQuality,
} from '../src/utils/workoutIntelligence.ts';

import { domainToRow } from '../src/shared/supabaseMappers.ts';

const nativeFetch = globalThis.fetch;

function mockSupabaseFetch(options?: {
  profile?: Record<string, unknown>;
  workoutSessions?: Array<Record<string, unknown>>;
}) {
  const profile = options?.profile ?? {
    uid: 'user_p3',
    isPro: true,
    sex: 'male',
    birthYear: 1995,
    calorieTarget: 2500,
    timezone: 'Asia/Kolkata',
    goal: 'build_muscle',
    activityLevel: 'moderately_active',
    trainingType: 'strength',
    trainingDaysPerWeek: 4,
    workoutDurationMin: 50,
    weightKg: 75,
    heightCm: 178,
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
    if (url.includes('/rest/v1/workout_sessions')) {
      const rows = (options?.workoutSessions || []).map((doc, idx) =>
        domainToRow('workout_sessions', { id: `ws_${idx}`, ...doc })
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

describe('Phase 3 Workout Intelligence Engine', () => {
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
      uid: token || 'user_p3',
      email_verified: true,
    }));
    generateContentMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('enforces Beginner bodyweight rules and blocks Advanced or gym-only lifts on generation', async () => {
    globalThis.fetch = mockSupabaseFetch();

    // Intentionally return Advanced / barbell / high-set exercises from mocked LLM
    generateContentMock.mockResolvedValue({
      text: JSON.stringify({
        title: 'Full Body Starter',
        goalTag: 'Stay Fit',
        level: 'Beginner',
        weeksCount: 1,
        coachSummary: 'Introductory bodyweight progression.',
        periodizationModel: 'Linear technique progression',
        recoveryGuidance: '48h between sessions.',
        deloadRecommended: false,
        planAction: 'update',
        adaptationNote: 'Built for beginner bodyweight.',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Full Body A',
            durationMin: 40,
            exercises: [
              {
                exerciseId: 'chest-dips',
                name: 'Weighted Chest Dips',
                muscleGroup: 'Chest',
                sets: 5,
                reps: '10-12',
                restSec: 90,
              },
              {
                exerciseId: 'barbell-row',
                name: 'Bent-Over Barbell Row',
                muscleGroup: 'Back',
                sets: 4,
                reps: '10-12',
                restSec: 90,
              },
              {
                exerciseId: 'barbell-back-squat',
                name: 'Barbell Back Squat',
                muscleGroup: 'Legs',
                sets: 5,
                reps: '10-12',
                restSec: 90,
              },
            ],
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 250 },
    });

    const res = await fetch(`${baseUrl}/api/ai/generate-workout-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_beginner',
      },
      body: JSON.stringify({
        experienceLevel: 'beginner',
        equipmentProfile: 'home_bodyweight',
        trainingDaysPerWeek: 3,
        workoutDurationMin: 40,
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.level).toBe('Beginner');
    expect(data.intelligenceMeta.experienceMode).toBe('beginner');
    expect(data.intelligenceMeta.equipmentProfile).toBe('home_bodyweight');

    const day0Exercises = data.days[0].exercises;
    expect(day0Exercises.length).toBeGreaterThanOrEqual(3);
    for (const ex of day0Exercises) {
      // Beginner sets clamped to [2, 3]
      expect(ex.sets).toBeLessThanOrEqual(3);
      expect(ex.sets).toBeGreaterThanOrEqual(2);
      expect(ex.rpeTarget).toBe(7);
      const matched = EXERCISE_LIBRARY_DATA.find((c) => c.id === ex.exerciseId);
      expect(matched).toBeDefined();
      expect(matched!.difficulty).not.toBe('Advanced');
      expect(isExerciseCompatibleWithEquipment(matched!, 'home_bodyweight')).toBe(true);
    }
  });

  it('supports Intermediate (Home Dumbbells), Advanced (Full Gym), and Custom (Mixed Equipment)', async () => {
    globalThis.fetch = mockSupabaseFetch();

    // 1) Intermediate + Home Dumbbells
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'Dumbbell Hypertrophy',
        goalTag: 'Build Muscle',
        level: 'Intermediate',
        weeksCount: 1,
        coachSummary: 'Upper/Lower dumbbell progression.',
        planAction: 'update',
        adaptationNote: 'Double progression enabled.',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Upper',
            durationMin: 45,
            exercises: [
              {
                exerciseId: 'bench-press-barbell',
                name: 'Barbell Bench Press',
                muscleGroup: 'Chest',
                sets: 4,
                reps: '8-12',
                restSec: 90,
              },
              {
                exerciseId: 'dumbbell-row',
                name: 'One-Arm Dumbbell Row',
                muscleGroup: 'Back',
                sets: 3,
                reps: '8-12',
                restSec: 90,
              },
            ],
          },
          {
            dayIndex: 1,
            label: 'Day 2',
            focus: 'Lower',
            durationMin: 45,
            exercises: [
              {
                exerciseId: 'goblet-squat',
                name: 'Goblet Squat',
                muscleGroup: 'Legs',
                sets: 4,
                reps: '10-12',
                restSec: 90,
              },
            ],
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 200 },
    });

    const intRes = await fetch(`${baseUrl}/api/ai/generate-workout-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_int',
      },
      body: JSON.stringify({
        experienceLevel: 'intermediate',
        equipmentProfile: 'home_dumbbells',
        trainingDaysPerWeek: 2,
      }),
    });
    expect(intRes.status).toBe(200);
    const intData = await intRes.json();
    expect(intData.level).toBe('Intermediate');
    expect(intData.intelligenceMeta.equipmentProfile).toBe('home_dumbbells');
    // Barbell Bench Press should have been swapped to a Dumbbell/Bodyweight horizontal push
    const chestEx = intData.days[0].exercises[0];
    const chestCatalog = EXERCISE_LIBRARY_DATA.find((c) => c.id === chestEx.exerciseId)!;
    expect(isExerciseCompatibleWithEquipment(chestCatalog, 'home_dumbbells')).toBe(true);

    // 2) Advanced + Full Gym
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'Undulating Strength & Hypertrophy',
        goalTag: 'Build Muscle',
        level: 'Advanced',
        weeksCount: 1,
        coachSummary: 'Wave-loaded RPE programming.',
        periodizationModel: 'Undulating wave mesocycle',
        recoveryGuidance: '48-72h between heavy axial lifts.',
        deloadRecommended: false,
        planAction: 'update',
        adaptationNote: 'High-specificity full gym cycle.',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Push Heavy',
            durationMin: 60,
            sessionRpeTarget: 8.5,
            exercises: [
              {
                exerciseId: 'bench-press-barbell',
                name: 'Barbell Bench Press',
                muscleGroup: 'Chest',
                sets: 4,
                reps: '6-8',
                restSec: 150,
                rpeTarget: 8.5,
                rirTarget: 1,
              },
              {
                exerciseId: 'overhead-press',
                name: 'Barbell Overhead Press',
                muscleGroup: 'Shoulders',
                sets: 4,
                reps: '6-8',
                restSec: 120,
                rpeTarget: 8.5,
              },
            ],
          },
          {
            dayIndex: 1,
            label: 'Day 2',
            focus: 'Pull & Legs',
            durationMin: 60,
            exercises: [
              {
                exerciseId: 'barbell-row',
                name: 'Bent-Over Barbell Row',
                muscleGroup: 'Back',
                sets: 4,
                reps: '8-10',
                restSec: 120,
              },
              {
                exerciseId: 'barbell-back-squat',
                name: 'Barbell Back Squat',
                muscleGroup: 'Legs',
                sets: 4,
                reps: '5-8',
                restSec: 150,
              },
            ],
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 220 },
    });

    const advRes = await fetch(`${baseUrl}/api/ai/generate-workout-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_adv',
      },
      body: JSON.stringify({
        experienceLevel: 'advanced',
        equipmentProfile: 'full_gym',
        trainingDaysPerWeek: 2,
        workoutDurationMin: 60,
      }),
    });
    expect(advRes.status).toBe(200);
    const advData = await advRes.json();
    expect(advData.level).toBe('Advanced');
    expect(advData.days[0].sessionRpeTarget).toBe(8.5);
    expect(advData.days[0].exercises[0].rpeTarget).toBe(8.5);
    expect(advData.intelligenceMeta.periodizationModel).toContain('Undulating');

    // 3) Custom + Mixed Equipment with weekday mapping & muscle priorities
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'Custom Mixed Split',
        goalTag: 'Body Recomposition',
        level: 'Custom',
        weeksCount: 1,
        coachSummary: 'Custom Chest & Back focus.',
        planAction: 'update',
        adaptationNote: 'Configured per user.',
        days: [
          {
            dayIndex: 0,
            label: 'Upper Mix',
            focus: 'Chest & Back Priority',
            durationMin: 50,
            exercises: [
              {
                exerciseId: 'pec-deck',
                name: 'Pec Deck Machine Fly',
                muscleGroup: 'Chest',
                sets: 5,
                reps: '8-12',
                restSec: 90,
              },
              {
                exerciseId: 'pull-ups',
                name: 'Pull-Ups',
                muscleGroup: 'Back',
                sets: 5,
                reps: '6-10',
                restSec: 120,
              },
            ],
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 190 },
    });

    const customRes = await fetch(`${baseUrl}/api/ai/generate-workout-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_custom',
      },
      body: JSON.stringify({
        experienceLevel: 'custom',
        equipmentProfile: 'mixed_equipment',
        availableDays: ['Mon', 'Wed', 'Fri'],
        musclePriorities: ['Chest', 'Back'],
        trainingDaysPerWeek: 1,
      }),
    });
    expect(customRes.status).toBe(200);
    const customData = await customRes.json();
    expect(customData.level).toBe('Custom');
    expect(customData.days[0].label.startsWith('Mon')).toBe(true);
    // Custom preserves 5 sets
    expect(customData.days[0].exercises[0].sets).toBe(5);
    // Machine exercise replaced with mixed-equipment compatible chest lift
    const customChestCat = EXERCISE_LIBRARY_DATA.find(
      (c) => c.id === customData.days[0].exercises[0].exerciseId
    )!;
    expect(isExerciseCompatibleWithEquipment(customChestCat, 'mixed_equipment')).toBe(true);
  });

  it('parses natural-language workout requests and replaces disliked exercises deterministically', async () => {
    globalThis.fetch = mockSupabaseFetch();

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        title: '5-Day Chest/Back + 2x Legs Hypertrophy',
        goalTag: 'Build Muscle',
        level: 'Intermediate',
        weeksCount: 1,
        coachSummary: '5-day hypertrophy split emphasizing chest, back, and 2x legs.',
        planAction: 'update',
        adaptationNote: '60-min cadence tailored to NL request.',
        days: [0, 1, 2, 3, 4].map((idx) => ({
          dayIndex: idx,
          label: `Day ${idx + 1}`,
          focus: idx === 1 || idx === 4 ? 'Legs Hypertrophy' : 'Chest & Back Focus',
          durationMin: 60,
          exercises: [
            {
              exerciseId: 'bench-press-barbell',
              name: 'Barbell Bench Press',
              muscleGroup: 'Chest',
              sets: 3,
              reps: '8-10',
              restSec: 90,
            },
            {
              exerciseId: 'barbell-row',
              name: 'Bent-Over Barbell Row',
              muscleGroup: 'Back',
              sets: 3,
              reps: '8-12',
              restSec: 90,
            },
            {
              exerciseId: 'goblet-squat',
              name: 'Goblet Squat',
              muscleGroup: 'Legs',
              sets: 3,
              reps: '10-12',
              restSec: 90,
            },
          ],
        })),
      }),
      usageMetadata: { promptTokenCount: 310, candidatesTokenCount: 380 },
    });

    const nlPrompt =
      'Create a 5-day hypertrophy workout with chest and back priority, legs twice a week, and 60-minute sessions.';
    const res = await fetch(`${baseUrl}/api/ai/generate-workout-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user_nl',
      },
      body: JSON.stringify({
        experienceLevel: 'intermediate',
        equipmentProfile: 'full_gym',
        naturalLanguagePrompt: nlPrompt,
        musclePriorities: ['Chest', 'Back', 'Legs'],
        dislikedExercises: ['Barbell Bench Press'],
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.days).toHaveLength(5);
    expect(data.intelligenceMeta.naturalLanguagePrompt).toBe(nlPrompt);
    expect(data.intelligenceMeta.musclePriorities).toEqual(['Chest', 'Back', 'Legs']);
    // Disliked exercise Barbell Bench Press must be swapped out
    const allNames = data.days.flatMap((d: WorkoutPlanDay) => d.exercises.map((e) => e.name));
    expect(allNames).not.toContain('Barbell Bench Press');
    expect(data.intelligenceMeta.qualityReport).toBeDefined();
    expect(data.intelligenceMeta.qualityReport.checks).toHaveLength(7);
  });

  it('computes PR history, weekly volume trends, progression rules, plateaus, and deload recommendations', () => {
    const sessions: WorkoutSession[] = [
      // Week 1..3 progressing Bench & stalled Overhead Press
      ...(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'] as const).map((date, idx) => ({
        id: `s_${idx}`,
        userId: 'u_prog',
        title: 'Push / Pull',
        sessionDate: date,
        durationSec: 3200,
        totalVolumeKg: 4200 + idx * 300,
        prsCount: idx === 3 ? 1 : 0,
        exercises: [
          {
            name: 'Barbell Bench Press',
            muscleGroup: 'Chest',
            sets: [
              { setNumber: 1, weightKg: 80, reps: 10, rpe: 8.5, completed: true },
              { setNumber: 2, weightKg: 80, reps: 10, rpe: 8.5, completed: true },
              { setNumber: 3, weightKg: 80, reps: 10, rpe: 8.5, completed: true },
            ],
          },
          {
            name: 'Barbell Overhead Press',
            muscleGroup: 'Shoulders',
            sets: [
              { setNumber: 1, weightKg: 50, reps: 8, rpe: 9.2, completed: true },
              { setNumber: 2, weightKg: 50, reps: 8, rpe: 9.2, completed: true },
              { setNumber: 3, weightKg: 50, reps: 8, rpe: 9.2, completed: true },
            ],
          },
          {
            name: 'Goblet Squat',
            muscleGroup: 'Legs',
            sets: [
              { setNumber: 1, weightKg: 28, reps: 9, rpe: 7.5, completed: true },
              { setNumber: 2, weightKg: 28, reps: 9, rpe: 7.5, completed: true },
              { setNumber: 3, weightKg: 28, reps: 9, rpe: 7.5, completed: true },
            ],
          },
        ],
      })),
    ];

    const planDays: WorkoutPlanDay[] = [
      {
        dayIndex: 0,
        label: 'Day 1',
        focus: 'Upper',
        durationMin: 50,
        exercises: [
          {
            name: 'Barbell Bench Press',
            muscleGroup: 'Chest',
            sets: 3,
            reps: '8-10',
            restSec: 120,
          },
          {
            name: 'Barbell Overhead Press',
            muscleGroup: 'Shoulders',
            sets: 3,
            reps: '8-10',
            restSec: 120,
          },
          {
            name: 'Goblet Squat',
            muscleGroup: 'Legs',
            sets: 3,
            reps: '8-12',
            restSec: 90,
          },
        ],
      },
    ];

    // Without fatigue/low energy check-in -> check progression + plateau detection
    const steadyAnalysis = analyzeWorkoutProgression({
      workoutSessions: sessions,
      experienceMode: 'intermediate',
      equipmentProfile: 'full_gym',
      activeWorkoutPlan: { days: planDays },
    });

    expect(steadyAnalysis.volumeTrends).toHaveLength(4);
    expect(steadyAnalysis.prHistory.length).toBeGreaterThanOrEqual(3);
    const benchPr = steadyAnalysis.prHistory.find((p) => p.exerciseName === 'Barbell Bench Press');
    expect(benchPr?.estimated1RmKg).toBeGreaterThan(100);

    // Barbell Overhead Press was 50x8 for all sessions -> plateau detected
    expect(
      steadyAnalysis.plateaus.some((p) => p.exerciseName === 'Barbell Overhead Press')
    ).toBe(true);

    // When high RPE + low energy check-in -> strongly recommended deload + buildDeloadAdjustedDays
    const deloadAnalysis = analyzeWorkoutProgression({
      workoutSessions: sessions,
      weeklyCheckIns: [
        {
          id: 'c1',
          userId: 'u_prog',
          weekNumber: 4,
          weightKg: 74.5,
          energyLevel: 4,
          mood: 'Tired',
          frontPhotoId: '',
          sidePhotoId: '',
          backPhotoId: '',
          note: 'Feeling beat up',
        },
      ],
      experienceMode: 'advanced',
      equipmentProfile: 'full_gym',
      activeWorkoutPlan: { days: planDays },
      recoveryFeedback: { readiness: 'fatigued', sorenessLevel: 8, sleepQuality: 'poor' },
    });

    expect(deloadAnalysis.deloadStatus.recommended).toBe(true);
    expect(deloadAnalysis.deloadStatus.urgency).toBe('strongly_recommended');
    expect(deloadAnalysis.exerciseProgressions.every((p) => p.action === 'deload')).toBe(true);

    const deloadDays = buildDeloadAdjustedDays(planDays);
    expect(deloadDays[0].sessionRpeTarget).toBe(6.5);
    expect(deloadDays[0].exercises[0].sets).toBe(2);
    expect(deloadDays[0].exercises[0].rpeTarget).toBe(6.5);

    // Individual progression paths on low-RPE session
    const repGainAnalysis = analyzeWorkoutProgression({
      workoutSessions: [sessions[0]],
      experienceMode: 'intermediate',
      equipmentProfile: 'full_gym',
      activeWorkoutPlan: {
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: 'Mix',
            durationMin: 40,
            exercises: [
              {
                name: 'Goblet Squat',
                muscleGroup: 'Legs',
                sets: 3,
                reps: '8-12',
                restSec: 90,
              },
              {
                name: 'Barbell Bench Press',
                muscleGroup: 'Chest',
                sets: 3,
                reps: '8-10',
                restSec: 120,
              },
            ],
          },
        ],
      },
    });
    const squatProg = repGainAnalysis.exerciseProgressions.find((p) => p.exerciseName === 'Goblet Squat');
    const benchProg = repGainAnalysis.exerciseProgressions.find(
      (p) => p.exerciseName === 'Barbell Bench Press'
    );
    expect(squatProg?.action).toBe('increase_reps');
    expect(benchProg?.action).toBe('increase_weight');
  });

  it('finds injury-safe and equipment-aware exercise substitutions preserving movement stimulus', () => {
    const dumbbellChestSubs = findExerciseSubstitutions({
      targetExercise: {
        exerciseId: 'bench-press-barbell',
        name: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        sets: 4,
        reps: '8-10',
        restSec: 120,
      },
      equipmentProfile: 'home_dumbbells',
      experienceMode: 'intermediate',
      limit: 5,
    });
    expect(dumbbellChestSubs.length).toBeGreaterThan(0);
    for (const candidate of dumbbellChestSubs) {
      expect(candidate.exercise.muscleGroup).toBe('Chest');
      expect(isExerciseCompatibleWithEquipment(candidate.exercise, 'home_dumbbells')).toBe(true);
    }

    const kneeSafeLegSubs = findExerciseSubstitutions({
      targetExercise: {
        exerciseId: 'barbell-back-squat',
        name: 'Barbell Back Squat',
        muscleGroup: 'Legs',
        sets: 3,
        reps: '8-10',
        restSec: 120,
      },
      equipmentProfile: 'home_bodyweight',
      experienceMode: 'beginner',
      injuries: 'Left knee meniscus discomfort',
      limit: 4,
    });
    expect(kneeSafeLegSubs.length).toBeGreaterThan(0);
    for (const candidate of kneeSafeLegSubs) {
      expect(candidate.exercise.difficulty).not.toBe('Advanced');
      expect(candidate.exercise.name.toLowerCase()).not.toContain('jump');
    }
  });

  it('detects plan quality warnings and auto-fixes duplicates, excess volume, and beginner difficulty', () => {
    const flawedDays: WorkoutPlanDay[] = [
      {
        dayIndex: 0,
        label: 'Day 1',
        focus: 'Chest Heavy',
        durationMin: 40,
        exercises: [
          {
            exerciseId: 'chest-dips',
            name: 'Weighted Chest Dips',
            muscleGroup: 'Chest',
            sets: 6,
            reps: '8-10',
            restSec: 90,
          },
          {
            exerciseId: 'chest-dips',
            name: 'Weighted Chest Dips',
            muscleGroup: 'Chest',
            sets: 6,
            reps: '8-10',
            restSec: 90,
          },
          {
            exerciseId: 'bench-press-barbell',
            name: 'Barbell Bench Press',
            muscleGroup: 'Chest',
            sets: 5,
            reps: '8-10',
            restSec: 90,
          },
        ],
      },
    ];

    const report = validateWorkoutPlanQuality(flawedDays, {
      experienceMode: 'beginner',
      targetDaysPerWeek: 3,
      targetDurationMin: 40,
      musclePriorities: ['Chest', 'Back'],
    });

    const dupCheck = report.checks.find((c) => c.id === 'duplicate_exercises');
    const volCheck = report.checks.find((c) => c.id === 'excessive_volume');
    const begCheck = report.checks.find((c) => c.id === 'beginner_suitability');
    const covCheck = report.checks.find((c) => c.id === 'muscle_coverage');
    expect(dupCheck?.status).toBe('warning');
    expect(volCheck?.status).toBe('warning');
    expect(begCheck?.status).toBe('warning');
    expect(covCheck?.status).toBe('warning');

    const fixed = hardenAndValidateWorkoutPlan({
      days: flawedDays,
      experienceMode: 'beginner',
      equipmentProfile: 'full_gym',
      targetDaysPerWeek: 1,
      targetDurationMin: 40,
    });
    // Duplicate removed -> only 2 unique exercises remain
    expect(fixed.days[0].exercises).toHaveLength(2);
    expect(fixed.autoAdjustments.length).toBeGreaterThanOrEqual(2);
    expect(fixed.qualityReport.checks.find((c) => c.id === 'duplicate_exercises')?.status).toBe(
      'pass'
    );
    expect(fixed.qualityReport.checks.find((c) => c.id === 'beginner_suitability')?.status).toBe(
      'pass'
    );
  });

  it('validates and clamps Phase 3 contract fields cleanly', () => {
    const req = validateGenerateWorkoutPlanRequest({
      experienceLevel: 'ADVANCED',
      equipmentProfile: 'home_dumbbells',
      trainingDaysPerWeek: 12,
      workoutDurationMin: 180,
      musclePriorities: ['Chest', 'Back', 'Legs'],
      recoveryFeedback: { readiness: 'fatigued', sorenessLevel: 15, sleepQuality: 'poor' },
      naturalLanguagePrompt: '  Build 4-day upper/lower split  ',
    });
    expect(req.ok).toBe(true);
    if (req.ok) {
      expect(req.data.experienceLevel).toBe('advanced');
      expect(req.data.trainingDaysPerWeek).toBe(7);
      expect(req.data.workoutDurationMin).toBe(120);
      expect(req.data.recoveryFeedback?.sorenessLevel).toBe(10);
      expect(req.data.naturalLanguagePrompt).toBe('Build 4-day upper/lower split');
    }

    const plan = validateWorkoutPlan({
      title: 'Custom Phase 3 Plan',
      level: 'Advanced',
      days: [
        {
          dayIndex: 0,
          label: 'Mon · Upper',
          focus: 'Chest & Back',
          durationMin: 60,
          sessionRpeTarget: 12,
          exercises: [
            {
              name: 'Barbell Bench Press',
              muscleGroup: 'Chest',
              sets: 4,
              reps: '6-8',
              restSec: 120,
              rpeTarget: 8.5,
              rirTarget: 1,
              movementPattern: 'horizontal_push',
              progressionRule: 'Double progression',
            },
          ],
        },
      ],
      intelligenceMeta: {
        experienceMode: 'advanced',
        equipmentProfile: 'full_gym',
        deloadRecommended: true,
        musclePriorities: ['Chest', 'Back'],
      },
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.data.days[0].sessionRpeTarget).toBe(10);
      expect(plan.data.days[0].exercises[0].rpeTarget).toBe(8.5);
      expect(plan.data.days[0].exercises[0].movementPattern).toBe('horizontal_push');
      expect(plan.data.intelligenceMeta?.experienceMode).toBe('advanced');
      expect(plan.data.intelligenceMeta?.deloadRecommended).toBe(true);
    }
  });
});
