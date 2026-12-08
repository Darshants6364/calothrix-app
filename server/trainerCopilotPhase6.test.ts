import type { AddressInfo } from 'node:net';
import http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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
import type { FirestoreFields } from '../server/config/firebaseRest.ts';
import {
  generateBulkTrainerPlans,
  runTrainerCopilotTask,
} from '../server/services/trainerCopilotService.ts';
import {
  validateTrainerBulkPlanRequest,
  validateTrainerCopilotRequest,
} from '../src/shared/contracts/index.ts';
import type {
  DietPlan,
  MealLog,
  TrainerLink,
  WorkoutPlan,
  WorkoutSession,
} from '../src/types/calotrix.ts';
import {
  adjustDietPlanMacrosDeterministic,
  adjustWorkoutWeeklyVolumeDeterministic,
  attach3dExerciseDemosToDays,
  buildDietMealAlternativesDeterministic,
  compareTwoWorkoutPlans,
  inferTrainerCopilotIntent,
  recalculateDietDayTotals,
  replaceIngredientInDietDraftDeterministic,
} from '../src/utils/trainerCopilot.ts';
import {
  getRecoverableCopilotDrafts,
  loadTrainerCopilotState,
  updateTrainerCopilotDraftStatus,
  upsertTrainerCopilotDraft,
  type CopilotStorageAdapter,
} from '../src/utils/trainerCopilotStorage.ts';

function toFirestoreFields(obj: Record<string, unknown>) {
  const fields: FirestoreFields = {};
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

function makeMemoryStorage(): CopilotStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function makeLink(overrides: Partial<TrainerLink> = {}): TrainerLink {
  const clientId = overrides.clientId || 'client_a';
  const trainerId = overrides.trainerId || 'trainer_1';
  return {
    id: `${trainerId}_${clientId}`,
    trainerId,
    trainerName: 'Coach Vikram',
    clientId,
    clientName: 'Ananya Verma',
    clientGoal: 'Lose body fat',
    status: 'active',
    shareFood: true,
    shareWorkouts: true,
    shareWeight: true,
    sharePhotos: false,
    ...overrides,
  };
}

function makeMeal(overrides: Partial<MealLog> = {}): MealLog {
  return {
    id: overrides.id || `m_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'client_a',
    trainerId: 'trainer_1',
    sharedWithTrainer: true,
    logDate: '2026-04-01',
    mealSlot: 'lunch',
    slotLabel: 'Lunch',
    foodName: 'Paneer Bhurji + 2 Roti',
    servingLabel: '1 bowl',
    calories: 560,
    protein: 28,
    carbs: 48,
    fat: 24,
    fiber: 7,
    source: 'food_search',
    status: 'logged',
    ...overrides,
  };
}

function makeWorkout(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: overrides.id || `w_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'client_a',
    trainerId: 'trainer_1',
    sharedWithTrainer: true,
    title: 'Upper Body Strength',
    sessionDate: '2026-04-01',
    durationSec: 2700,
    totalVolumeKg: 4800,
    prsCount: 1,
    exercises: [
      {
        name: 'Bench press (barbell)',
        muscleGroup: 'Chest',
        sets: [
          { setNumber: 1, weightKg: 60, reps: 10, completed: true },
          { setNumber: 2, weightKg: 65, reps: 8, completed: true },
        ],
      },
    ],
    ...overrides,
  };
}

describe('Phase 6 — Trainer AI Copilot', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApiApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetRateLimitsForTests();
  });

  it('infers natural-language coaching intents accurately across all Phase 6 tasks', () => {
    expect(
      inferTrainerCopilotIntent({
        prompt: 'Analyze all my clients.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('roster_analysis');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Which clients need attention today?',
        hasClientSelected: false,
        screenContext: 'copilot',
      })
    ).toBe('roster_analysis');

    expect(
      inferTrainerCopilotIntent({
        prompt: "Analyze this client's last 28 days.",
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('client_analysis');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Why is this client not progressing?',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('client_analysis');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Create a new diet plan for fat loss.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('diet_plan');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Create a workout plan for 4 days/week.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('workout_plan');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Compare two workout plans.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('compare_workout_plans');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Suggest exercise substitutions for barbell squat.',
        hasClientSelected: true,
        screenContext: 'workout_builder',
      })
    ).toBe('exercise_substitution');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Prepare a weekly client report.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('weekly_report');

    expect(
      inferTrainerCopilotIntent({
        prompt: 'Draft a personalized client message.',
        hasClientSelected: true,
        screenContext: 'copilot',
      })
    ).toBe('client_message');
  });

  it('validates request contracts and enforces 401/403 authentication & link ownership on Copilot endpoints', async () => {
    const reqCheck = validateTrainerCopilotRequest({
      prompt: 'Analyze this client',
      clientId: 'client_a',
      screenContext: 'copilot',
    });
    expect(reqCheck.ok).toBe(true);

    const bulkCheck = validateTrainerBulkPlanRequest({
      planKind: 'diet',
      clientIds: ['client_a', 'client_b'],
    });
    expect(bulkCheck.ok).toBe(true);

    const unauthRes = await fetch(`${baseUrl}/api/ai/trainer-copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Analyze all my clients', screenContext: 'copilot' }),
    });
    expect(unauthRes.status).toBe(401);

    const unauthBulkRes = await fetch(`${baseUrl}/api/ai/trainer-bulk-plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planKind: 'diet', clientIds: ['client_a'] }),
    });
    expect(unauthBulkRes.status).toBe(401);

    // Trainer tries to access an unlinked client -> 403 Forbidden
    verifyIdTokenMock.mockResolvedValue({ uid: 'trainer_1' });
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const originalFetch = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.startsWith(baseUrl)) {
        return httpFetch(urlStr, init);
      }
      if (urlStr.includes('/documents/trainerLinks/')) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const forbiddenRes = await httpFetch(`${baseUrl}/api/ai/trainer-copilot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        prompt: 'Analyze last 28 days',
        clientId: 'unlinked_client_x',
        screenContext: 'copilot',
      }),
    });
    expect(forbiddenRes.status).toBe(403);
    void originalFetch;
  });

  it('respects client sharing scopes and strictly excludes private trainerNotes during analysis and context switching', async () => {
    const queriedCollections: string[] = [];
    const capturedPrompts: string[] = [];
    const secretNote = 'CONFIDENTIAL_PRIVATE_TRAINER_NOTE_DO_NOT_LEAK_991';

    const linkPrivate = makeLink({
      clientId: 'client_priv',
      clientName: 'Rohan Private',
      shareFood: false,
      shareWorkouts: false,
      shareWeight: false,
      sharePhotos: false,
    });
    const linkOpen = makeLink({
      clientId: 'client_open',
      clientName: 'Meera Open',
      clientGoal: 'Build muscle',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
    });

    const buildDeps = () => ({
      verifyAccess: async ({ trainerId, clientId }: { trainerId: string; clientId: string }) => {
        if (clientId === 'client_priv') {
          return {
            allowed: true as const,
            linkId: linkPrivate.id,
            sharing: {
              shareFood: false,
              shareWorkouts: false,
              shareWeight: false,
              sharePhotos: false,
            },
          };
        }
        return {
          allowed: true as const,
          linkId: `${trainerId}_${clientId}`,
          sharing: { shareFood: true, shareWorkouts: true, shareWeight: true, sharePhotos: false },
        };
      },
      fetchDoc: async (col: string, id: string) => {
        queriedCollections.push(col);
        if (col === 'trainerLinks' && id === linkPrivate.id) {
          return { exists: true, fields: toFirestoreFields(linkPrivate as unknown as Record<string, unknown>).fields };
        }
        if (col === 'trainerLinks' && id === 'trainer_1_client_open') {
          return { exists: true, fields: toFirestoreFields(linkOpen as unknown as Record<string, unknown>).fields };
        }
        return { exists: false, fields: {} as Record<string, Record<string, unknown>> };
      },
      queryDocs: async <T,>(params: { collectionId: string }) => {
        queriedCollections.push(params.collectionId);
        if (params.collectionId === 'workoutSessions') {
          return [makeWorkout({ userId: 'client_open', title: 'Leg Day Squat Focus' })] as unknown as T[];
        }
        if (params.collectionId === 'mealLogs') {
          return [makeMeal({ userId: 'client_open', foodName: 'Chicken Tikka + Rice' })] as unknown as T[];
        }
        return [] as T[];
      },
      executeAi: (async (opts: { buildRequest: (ctx: { ai: unknown; modelName: string }) => unknown }) => {
        const fakeAi = {
          models: {
            generateContent: (req: { contents: string }) => {
              capturedPrompts.push(String(req.contents));
              return { text: JSON.stringify({ reply: 'Analysis complete.' }) };
            },
          },
        };
        await Promise.resolve(opts.buildRequest({ ai: fakeAi, modelName: 'gemini-3-flash-preview' }));
        throw new Error('Force deterministic output verification');
      }) as never,
    });

    // Request for client with all scopes disabled
    const resPriv = await runTrainerCopilotTask({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        prompt: "Analyze this client's last 28 days.",
        clientId: 'client_priv',
        screenContext: 'copilot',
        localDate: '2026-04-02',
      },
      deps: buildDeps(),
    });

    expect(resPriv.statusCode).toBe(200);
    expect(queriedCollections).not.toContain('trainerNotes');
    expect(queriedCollections).not.toContain('mealLogs');
    expect(queriedCollections).not.toContain('workoutSessions');
    expect(queriedCollections).not.toContain('progressLogs');
    expect(JSON.stringify(resPriv.body)).not.toContain(secretNote);
    expect((resPriv.body as { hiddenScopesNotice?: string }).hiddenScopesNotice).toContain('food');

    // Context switch to open client
    queriedCollections.length = 0;
    const resOpen = await runTrainerCopilotTask({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        prompt: 'Prepare a weekly client report.',
        clientId: 'client_open',
        screenContext: 'copilot',
        localDate: '2026-04-02',
      },
      deps: buildDeps(),
    });
    expect(resOpen.statusCode).toBe(200);
    expect((resOpen.body as { clientName?: string }).clientName).toBe('Meera Open');
    expect(queriedCollections).not.toContain('trainerNotes');
    expect(capturedPrompts.every((p) => !p.includes(secretNote))).toBe(true);
  });

  it('performs deterministic diet macro calibration, ingredient replacement, meal alternatives, and single-slot regeneration', async () => {
    const baseDays = [
      {
        dayIndex: 0,
        label: 'Day 1',
        meals: [
          {
            slot: 'breakfast',
            slotLabel: 'Breakfast',
            timeLabel: '8:30 am',
            summary: 'Paneer Bhurji + 2 Roti',
            calories: 520,
            protein: 26,
            carbs: 48,
            fat: 22,
          },
          {
            slot: 'lunch',
            slotLabel: 'Lunch',
            timeLabel: '1:30 pm',
            summary: 'Dal Tadka + Steamed Rice',
            calories: 610,
            protein: 24,
            carbs: 92,
            fat: 14,
          },
        ],
      },
    ];

    const adjusted = adjustDietPlanMacrosDeterministic({
      days: baseDays,
      currentTargets: {
        targetKcal: 1800,
        targetProtein: 110,
        targetCarbs: 210,
        targetFat: 55,
        targetFiberG: 28,
      },
      nextTargets: {
        targetKcal: 900, // deliberately unsafe -> floor must protect
        targetProtein: 140,
      },
      calorieFloor: 1350,
    });
    expect(adjusted.targetKcal).toBeGreaterThanOrEqual(1350);
    const sum = recalculateDietDayTotals(adjusted.days[0]);
    expect(sum.protein).toBeGreaterThan(50);

    const replaced = replaceIngredientInDietDraftDeterministic({
      days: baseDays,
      dayIndex: 0,
      replaceFrom: 'Paneer',
      preferences: { dietType: 'vegetarian' },
    });
    expect(replaced.replacedCount).toBe(1);
    expect(replaced.days[0].meals[1].summary).toBe('Dal Tadka + Steamed Rice');

    const alts = buildDietMealAlternativesDeterministic({
      dayIndex: 0,
      mealIndex: 0,
      meal: baseDays[0].meals[0],
      preferences: { dietType: 'vegetarian' },
    });
    expect(alts.alternatives.length).toBeGreaterThan(0);

    // Section-level single-slot regeneration via service leaves Lunch untouched
    const regenRes = await runTrainerCopilotTask({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        prompt: 'Regenerate breakfast meal only',
        intent: 'diet_section_regen',
        screenContext: 'diet_builder',
        sectionTarget: { dayIndex: 0, mealIndex: 0, mealSlot: 'breakfast' },
        currentDietDraft: {
          title: 'Client Cut',
          targetKcal: 1800,
          targetProtein: 130,
          targetCarbs: 190,
          targetFat: 55,
          targetFiberG: 28,
          isVegetarian: true,
          days: baseDays,
        },
      },
      deps: {
        executeAi: (async () => {
          throw new Error('use deterministic fallback');
        }) as never,
      },
    });
    expect(regenRes.statusCode).toBe(200);
    const draft = (regenRes.body as { draft: { draftType: string; payload: { days: typeof baseDays } } }).draft;
    expect(draft.draftType).toBe('diet_plan');
    expect(draft.payload.days[0].meals[1].summary).toBe('Dal Tadka + Steamed Rice');
  });

  it('attaches 3D exercise demos, adjusts weekly workout volume, compares plans, and supports single-day regeneration & multi-week blocks', async () => {
    const planADays = [
      {
        dayIndex: 0,
        label: 'Day 1 · Push',
        focus: 'Chest & Shoulders',
        durationMin: 45,
        exercises: [
          { name: 'Barbell Bench Press', muscleGroup: 'Chest', sets: 3, reps: '8-10', restSec: 90 },
          { name: 'Overhead Press', muscleGroup: 'Shoulders', sets: 3, reps: '8-10', restSec: 90 },
        ],
      },
      {
        dayIndex: 1,
        label: 'Day 2 · Legs',
        focus: 'Quads & Hamstrings',
        durationMin: 50,
        exercises: [
          { name: 'Barbell Back Squat', muscleGroup: 'Legs', sets: 4, reps: '6-8', restSec: 120 },
        ],
      },
    ];

    const enriched = attach3dExerciseDemosToDays(planADays);
    expect(enriched.days[0].exercises[0].videoSource).toBe('calotrix_3d');
    expect(enriched.days[0].exercises[0].exerciseId).toBeTruthy();

    const volUp = adjustWorkoutWeeklyVolumeDeterministic({
      days: enriched.days,
      deltaPct: 25,
      experienceMode: 'intermediate',
    });
    expect(volUp.afterTotalSets).toBeGreaterThan(volUp.beforeTotalSets);

    const comparison = compareTwoWorkoutPlans({
      planA: { title: 'Block 1', days: enriched.days },
      planB: {
        title: 'Block 2',
        days: [
          {
            ...enriched.days[0],
            exercises: [
              ...enriched.days[0].exercises,
              { name: 'Lat Pulldown', muscleGroup: 'Back', sets: 4, reps: '10-12', restSec: 75 },
            ],
          },
          enriched.days[1],
        ],
      },
    });
    expect(comparison.weeklyVolumeDiffSets).toBe(4);
    expect(comparison.addedExercises).toContain('Lat Pulldown');
    expect(comparison.muscleGroupDelta.some((m) => m.muscleGroup === 'Back' && m.deltaSets === 4)).toBe(true);

    // Multi-week & single-day regeneration via Copilot service
    const regenDayRes = await runTrainerCopilotTask({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        prompt: 'Regenerate day 1 only for an 8 week block',
        intent: 'workout_section_regen',
        screenContext: 'workout_builder',
        sectionTarget: { dayIndex: 0 },
        modificationParams: { weeksCount: 8, experienceLevel: 'advanced' },
        currentWorkoutDraft: {
          title: '8-Week Upper Lower',
          weeksCount: 8,
          days: enriched.days,
        },
      },
      deps: {
        executeAi: (async () => {
          throw new Error('deterministic fallback');
        }) as never,
      },
    });
    expect(regenDayRes.statusCode).toBe(200);
    const wDraft = (regenDayRes.body as {
      draft: {
        requiresApproval: boolean;
        status: string;
        payload: { weeksCount: number; days: typeof planADays };
      };
    }).draft;
    expect(wDraft.requiresApproval).toBe(true);
    expect(wDraft.status).toBe('pending');
    expect(wDraft.payload.weeksCount).toBe(8);
    expect(wDraft.payload.days[1].label).toBe('Day 2 · Legs');
  });

  it('persists and recovers pending/edited Copilot drafts across reloads and enforces human approval state transitions', () => {
    const storage = makeMemoryStorage();
    const initial = loadTrainerCopilotState('trainer_1', storage);
    expect(initial.drafts).toEqual([]);

    const savedState = upsertTrainerCopilotDraft(
      initial,
      {
        id: 'draft_rec_1',
        trainerId: 'trainer_1',
        clientId: 'client_a',
        clientName: 'Ananya Verma',
        draftType: 'diet_plan',
        title: 'Ananya 1750 kcal Vegetarian Cut',
        summary: 'Draft waiting for trainer approval',
        rationale: 'Calibrated to shared nutrition adherence',
        requiresApproval: true,
        status: 'pending',
        createdAtIso: '2026-04-02T10:00:00.000Z',
        updatedAtIso: '2026-04-02T10:00:00.000Z',
        payload: {
          title: 'Ananya 1750 kcal Vegetarian Cut',
          goal: 'lose_fat',
          dietType: 'vegetarian',
          customizationLevel: 'beginner',
          targetKcal: 1750,
          targetProtein: 135,
          targetCarbs: 190,
          targetFat: 50,
          targetFiberG: 30,
          isVegetarian: true,
          days: [],
          coachSummary: 'Test',
          deterministicNote: 'Test',
        },
      },
      storage
    );

    const rejectedState = upsertTrainerCopilotDraft(
      savedState,
      {
        id: 'draft_rej_2',
        trainerId: 'trainer_1',
        clientId: 'client_a',
        clientName: 'Ananya Verma',
        draftType: 'client_message',
        title: 'Check-in reminder',
        summary: 'Rejected draft',
        rationale: 'Test',
        requiresApproval: true,
        status: 'rejected',
        createdAtIso: '2026-04-02T10:05:00.000Z',
        updatedAtIso: '2026-04-02T10:05:00.000Z',
        payload: {
          clientId: 'client_a',
          clientName: 'Ananya Verma',
          subject: 'Check-in',
          messageText: 'How is energy?',
          tone: 'supportive',
        },
      },
      storage
    );

    // Simulate page reload using fresh loadTrainerCopilotState call on the same adapter
    const reloaded = loadTrainerCopilotState('trainer_1', storage);
    const recoverable = getRecoverableCopilotDrafts(reloaded);
    expect(recoverable).toHaveLength(1);
    expect(recoverable[0].id).toBe('draft_rec_1');
    expect(recoverable[0].status).toBe('pending');
    expect(recoverable[0].requiresApproval).toBe(true);

    // Explicitly approve after trainer review
    const approvedState = updateTrainerCopilotDraftStatus(
      rejectedState,
      {
        draftId: 'draft_rec_1',
        status: 'assigned',
        assignedPlanId: 'diet_plan_99',
        approvedAtIso: '2026-04-02T10:15:00.000Z',
      },
      storage
    );
    const afterAssignReload = loadTrainerCopilotState('trainer_1', storage);
    expect(getRecoverableCopilotDrafts(afterAssignReload)).toHaveLength(0);
    expect(approvedState.drafts.find((d) => d.id === 'draft_rec_1')?.status).toBe('assigned');
  });

  it('generates individually personalized (never cloned) bulk drafts for multiple verified clients while gating unlinked clients', async () => {
    const linkFatLossVeg = makeLink({
      clientId: 'client_veg',
      clientName: 'Priya Cut',
      clientGoal: 'Lose body fat vegetarian',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
    });
    const linkBulkMuscle = makeLink({
      clientId: 'client_muscle',
      clientName: 'Kabir Bulk',
      clientGoal: 'Build muscle strength',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
    });

    const activeDietVeg: DietPlan = {
      id: 'd_veg',
      ownerId: 'trainer_1',
      trainerId: 'trainer_1',
      clientId: 'client_veg',
      title: 'Priya Current 1700 kcal',
      targetKcal: 1700,
      targetProtein: 130,
      targetCarbs: 175,
      targetFat: 52,
      isVegetarian: true,
      folder: 'Fat loss',
      isTemplate: false,
      status: 'active',
      days: [],
    };
    const activeDietBulk: DietPlan = {
      id: 'd_bulk',
      ownerId: 'trainer_1',
      trainerId: 'trainer_1',
      clientId: 'client_muscle',
      title: 'Kabir Current 2750 kcal',
      targetKcal: 2750,
      targetProtein: 175,
      targetCarbs: 340,
      targetFat: 75,
      isVegetarian: false,
      folder: 'Muscle gain',
      isTemplate: false,
      status: 'active',
      days: [],
    };
    const activeWorkoutVeg: WorkoutPlan = {
      id: 'w_veg',
      ownerId: 'trainer_1',
      trainerId: 'trainer_1',
      clientId: 'client_veg',
      title: 'Beginner 3-Day Cut',
      goalTag: 'Fat loss',
      level: 'Beginner',
      weeksCount: 4,
      folder: 'Fat loss',
      isTemplate: false,
      status: 'active',
      days: [
        { dayIndex: 0, label: 'Day 1', focus: 'Full Body', durationMin: 40, exercises: [] },
        { dayIndex: 1, label: 'Day 2', focus: 'Full Body', durationMin: 40, exercises: [] },
        { dayIndex: 2, label: 'Day 3', focus: 'Full Body', durationMin: 40, exercises: [] },
      ],
    };
    const activeWorkoutBulk: WorkoutPlan = {
      id: 'w_bulk',
      ownerId: 'trainer_1',
      trainerId: 'trainer_1',
      clientId: 'client_muscle',
      title: 'Advanced 5-Day Hypertrophy',
      goalTag: 'Muscle gain',
      level: 'Advanced',
      weeksCount: 8,
      folder: 'Muscle gain',
      isTemplate: false,
      status: 'active',
      days: [
        { dayIndex: 0, label: 'D1', focus: 'Push', durationMin: 60, exercises: [] },
        { dayIndex: 1, label: 'D2', focus: 'Pull', durationMin: 60, exercises: [] },
        { dayIndex: 2, label: 'D3', focus: 'Legs', durationMin: 60, exercises: [] },
        { dayIndex: 3, label: 'D4', focus: 'Upper', durationMin: 60, exercises: [] },
        { dayIndex: 4, label: 'D5', focus: 'Lower', durationMin: 60, exercises: [] },
      ],
    };

    const deps = {
      verifyAccess: async ({ clientId }: { trainerId: string; clientId: string }) => {
        if (clientId === 'client_unlinked') {
          return { allowed: false as const, reason: 'not_linked' as const };
        }
        return {
          allowed: true as const,
          linkId: `trainer_1_${clientId}`,
          sharing: { shareFood: true, shareWorkouts: true, shareWeight: true, sharePhotos: false },
        };
      },
      fetchDoc: async (_col: string, id: string) => {
        if (id === 'trainer_1_client_veg') {
          return { exists: true, fields: toFirestoreFields(linkFatLossVeg as unknown as Record<string, unknown>).fields };
        }
        if (id === 'trainer_1_client_muscle') {
          return { exists: true, fields: toFirestoreFields(linkBulkMuscle as unknown as Record<string, unknown>).fields };
        }
        return { exists: false, fields: {} as Record<string, Record<string, unknown>> };
      },
      queryDocs: async <T,>(params: {
        collectionId: string;
        filters: Array<{ fieldFilter?: { value?: { stringValue?: string } } }>;
      }) => {
        const serialized = JSON.stringify(params.filters);
        const isVeg = serialized.includes('client_veg');
        if (params.collectionId === 'dietPlans') {
          return [isVeg ? activeDietVeg : activeDietBulk] as unknown as T[];
        }
        if (params.collectionId === 'workoutPlans') {
          return [isVeg ? activeWorkoutVeg : activeWorkoutBulk] as unknown as T[];
        }
        return [] as T[];
      },
      executeAi: (async () => {
        throw new Error('exercise personalized deterministic generator');
      }) as never,
    };

    const bulkDietRes = await generateBulkTrainerPlans({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        planKind: 'diet',
        clientIds: ['client_veg', 'client_muscle', 'client_unlinked'],
        mealsPerDay: 4,
        localDate: '2026-04-02',
      },
      deps,
    });

    expect(bulkDietRes.statusCode).toBe(200);
    const bodyDiet = bulkDietRes.body as {
      drafts: Array<{
        clientId: string;
        status: string;
        requiresApproval: boolean;
        payload: { targetKcal: number; targetProtein: number; isVegetarian: boolean; coachSummary: string };
      }>;
      errors: Array<{ clientId: string; error: string }>;
    };
    expect(bodyDiet.drafts).toHaveLength(2);
    expect(bodyDiet.errors).toEqual([
      { clientId: 'client_unlinked', error: 'Active trainer-client relationship is required.' },
    ]);

    const vegDraft = bodyDiet.drafts.find((d) => d.clientId === 'client_veg')!;
    const bulkDraft = bodyDiet.drafts.find((d) => d.clientId === 'client_muscle')!;
    expect(vegDraft.requiresApproval).toBe(true);
    expect(vegDraft.status).toBe('pending');
    expect(bulkDraft.status).toBe('pending');
    expect(vegDraft.payload.isVegetarian).toBe(true);
    expect(bulkDraft.payload.isVegetarian).toBe(false);
    expect(bulkDraft.payload.targetKcal).toBeGreaterThan(vegDraft.payload.targetKcal + 600);
    expect(vegDraft.payload.coachSummary).not.toBe(bulkDraft.payload.coachSummary);

    // Bulk personalized workouts also differ in days/week & experience level
    const bulkWorkoutRes = await generateBulkTrainerPlans({
      trainerUid: 'trainer_1',
      authHeader: 'Bearer t',
      body: {
        planKind: 'workout',
        clientIds: ['client_veg', 'client_muscle'],
        weeksCount: 6,
        localDate: '2026-04-02',
      },
      deps,
    });
    expect(bulkWorkoutRes.statusCode).toBe(200);
    const bodyWorkout = bulkWorkoutRes.body as {
      drafts: Array<{
        clientId: string;
        payload: { weeksCount: number; level: string; days: Array<{ label: string }> };
      }>;
    };
    const vegWo = bodyWorkout.drafts.find((d) => d.clientId === 'client_veg')!;
    const bulkWo = bodyWorkout.drafts.find((d) => d.clientId === 'client_muscle')!;
    expect(vegWo.payload.weeksCount).toBe(6);
    expect(vegWo.payload.days.length).toBe(3);
    expect(bulkWo.payload.days.length).toBe(5);
    expect(vegWo.payload.level).toBe('Beginner');
    expect(bulkWo.payload.level).toBe('Advanced');
  });
});

async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: init?.method || 'GET',
        headers: init?.headers as Record<string, string>,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve(
            new Response(Buffer.concat(chunks).toString('utf8'), {
              status: res.statusCode || 200,
              headers: { 'Content-Type': 'application/json' },
            })
          );
        });
      }
    );
    req.on('error', reject);
    if (init?.body) req.write(init.body);
    req.end();
  });
}
