import { afterEach, describe, expect, it, vi } from 'vitest';

const verifyIdTokenMock = vi.hoisted(() => vi.fn());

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

import {
  decideWeeklyAdaptiveCoaching,
  runWeeklyAdaptiveCoaching,
  type WeeklyAdaptiveRepository,
} from './services/weeklyAdaptiveService.ts';
import {
  isValidCronSecretHeader,
  runWeeklyAdaptiveSchedulerTick,
  type ScheduledUserTarget,
  type WeeklyJobStore,
} from './services/weeklyAdaptiveScheduler.ts';
import {
  collectWeeklyCoachingSnapshot,
  computeUserCalorieFloor,
  evaluateWeeklyAdaptation,
  getPrevious7DayWindowInTimezone,
  isWeeklyRunDueInTimezone,
} from '../src/utils/weeklyAdaptiveEngine.ts';
import type {
  DietPlan,
  MealLog,
  NotificationCategory,
  PlanRevisionRecord,
  ProgressLog,
  TrainerLink,
  UserProfile,
  WeeklyAdaptationJobRecord,
  WeeklyCheckIn,
  WeeklySummaryRecord,
  WorkoutPlan,
  WorkoutSession,
} from '../src/types/calotrix.ts';

interface InMemoryStoreState {
  profiles: Map<string, Partial<UserProfile>>;
  trainerLinks: Map<string, TrainerLink>;
  mealLogs: MealLog[];
  workoutSessions: WorkoutSession[];
  progressLogs: ProgressLog[];
  weeklyCheckIns: WeeklyCheckIn[];
  dietPlans: Map<string, DietPlan>;
  workoutPlans: Map<string, WorkoutPlan>;
  weeklySummaries: Map<string, WeeklySummaryRecord>;
  planRevisions: PlanRevisionRecord[];
  notifications: Array<{
    userId: string;
    senderId: string;
    category: NotificationCategory;
    title: string;
    body: string;
    targetView?: string;
    relatedId?: string;
  }>;
  jobs: Map<string, WeeklyAdaptationJobRecord>;
  quotaAllowed: boolean;
  macroUpdates: Array<{
    uid: string;
    calorieTarget: number;
    proteinTarget: number;
    carbsTarget: number;
    fatTarget: number;
    fiberTargetG: number;
  }>;
}

function createInMemoryHarness(seed?: Partial<InMemoryStoreState>) {
  let idSeq = 1;
  const state: InMemoryStoreState = {
    profiles: seed?.profiles || new Map(),
    trainerLinks: seed?.trainerLinks || new Map(),
    mealLogs: seed?.mealLogs || [],
    workoutSessions: seed?.workoutSessions || [],
    progressLogs: seed?.progressLogs || [],
    weeklyCheckIns: seed?.weeklyCheckIns || [],
    dietPlans: seed?.dietPlans || new Map(),
    workoutPlans: seed?.workoutPlans || new Map(),
    weeklySummaries: seed?.weeklySummaries || new Map(),
    planRevisions: seed?.planRevisions || [],
    notifications: seed?.notifications || [],
    jobs: seed?.jobs || new Map(),
    quotaAllowed: seed?.quotaAllowed ?? true,
    macroUpdates: [],
  };

  const repository: WeeklyAdaptiveRepository = {
    async getUserProfile(uid) {
      return state.profiles.get(uid) || null;
    },
    async getTrainerLink(trainerId, clientId) {
      return state.trainerLinks.get(`${trainerId}_${clientId}`) || null;
    },
    async listMealLogs(userId, trainerId) {
      return state.mealLogs.filter(
        (m) => m.userId === userId && (!trainerId || (m.trainerId === trainerId && m.sharedWithTrainer))
      );
    },
    async listWorkoutSessions(userId, trainerId) {
      return state.workoutSessions.filter(
        (w) => w.userId === userId && (!trainerId || (w.trainerId === trainerId && w.sharedWithTrainer))
      );
    },
    async listProgressLogs(userId, trainerId) {
      return state.progressLogs.filter(
        (p) => p.userId === userId && (!trainerId || (p.trainerId === trainerId && p.sharedWithTrainer))
      );
    },
    async listWeeklyCheckIns(userId, trainerId) {
      return state.weeklyCheckIns.filter(
        (c) => c.userId === userId && (!trainerId || (c.trainerId === trainerId && c.sharedWithTrainer))
      );
    },
    async listDietPlans(userId, trainerId) {
      return Array.from(state.dietPlans.values()).filter((d) =>
        trainerId ? d.trainerId === trainerId && d.clientId === userId : d.ownerId === userId
      );
    },
    async listWorkoutPlans(userId, trainerId) {
      return Array.from(state.workoutPlans.values()).filter((w) =>
        trainerId ? w.trainerId === trainerId && w.clientId === userId : w.ownerId === userId
      );
    },
    async getWeeklySummary(summaryId) {
      return state.weeklySummaries.get(summaryId) || null;
    },
    async saveWeeklySummary(summary) {
      state.weeklySummaries.set(summary.id, summary);
    },
    async getDietPlan(planId) {
      return state.dietPlans.get(planId) || null;
    },
    async saveDietPlan(plan, existingId) {
      const id = existingId || `diet_${idSeq++}`;
      state.dietPlans.set(id, { id, ...plan });
      return id;
    },
    async getWorkoutPlan(planId) {
      return state.workoutPlans.get(planId) || null;
    },
    async saveWorkoutPlan(plan, existingId) {
      const id = existingId || `wp_${idSeq++}`;
      state.workoutPlans.set(id, { id, ...plan });
      return id;
    },
    async updateUserMacros(uid, macros) {
      state.macroUpdates.push({ uid, ...macros });
      const cur = state.profiles.get(uid) || {};
      state.profiles.set(uid, { ...cur, ...macros });
    },
    async createPlanRevision(revision) {
      const id = `rev_${idSeq++}`;
      state.planRevisions.push({ id, ...revision });
      return id;
    },
    async checkWeeklyAiQuota() {
      return state.quotaAllowed
        ? { allowed: true, used: 0, limit: 10 }
        : { allowed: false, used: 10, limit: 10 };
    },
    async sendNotification(params) {
      state.notifications.push(params);
    },
  };

  const jobStore: WeeklyJobStore = {
    async getJob(jobId) {
      return state.jobs.get(jobId) || null;
    },
    async saveJob(job) {
      state.jobs.set(job.jobId, { ...job });
    },
    async listJobsForUser(userId) {
      return Array.from(state.jobs.values()).filter((j) => j.userId === userId);
    },
    async sendFailureNotification(params) {
      state.notifications.push(params);
    },
  };

  return { state, repository, jobStore };
}

function buildFullMealDay(params: {
  userId: string;
  dateIso: string;
  calories: number;
  protein: number;
  fiber?: number;
  trainerId?: string;
  sharedWithTrainer?: boolean;
}): MealLog[] {
  const halfCal = Math.round(params.calories / 2);
  const halfPro = Math.round(params.protein / 2);
  const totalFiber = params.fiber ?? 28;
  const halfFiber = Math.round(totalFiber / 2);
  return [
    {
      id: `${params.userId}_${params.dateIso}_1`,
      userId: params.userId,
      trainerId: params.trainerId || '',
      sharedWithTrainer: Boolean(params.sharedWithTrainer),
      logDate: params.dateIso,
      mealSlot: 'lunch',
      foodName: 'Paneer Bhurji & Phulka',
      servingLabel: '1 plate',
      quantity: 1,
      calories: halfCal,
      protein: halfPro,
      carbs: 55,
      fat: 18,
      fiber: halfFiber,
      source: 'manual',
      status: 'logged',
    },
    {
      id: `${params.userId}_${params.dateIso}_2`,
      userId: params.userId,
      trainerId: params.trainerId || '',
      sharedWithTrainer: Boolean(params.sharedWithTrainer),
      logDate: params.dateIso,
      mealSlot: 'dinner',
      foodName: 'Dal Chawal & Curd',
      servingLabel: '1 bowl',
      quantity: 1,
      calories: params.calories - halfCal,
      protein: params.protein - halfPro,
      carbs: 65,
      fat: 16,
      fiber: totalFiber - halfFiber,
      source: 'manual',
      status: 'logged',
    },
  ];
}

function baseWorkoutPlan(ownerId: string, clientId = ''): WorkoutPlan {
  return {
    id: `wp_active_${ownerId}`,
    ownerId,
    trainerId: ownerId !== clientId && clientId ? ownerId : '',
    clientId,
    title: '4-Day Upper Lower',
    goalTag: 'lose_fat',
    level: 'Intermediate',
    weeksCount: 4,
    startDate: '2026-11-23',
    folder: 'AI Plans',
    isTemplate: false,
    status: 'active',
    days: [1, 2, 3, 4].map((d) => ({
      dayIndex: d - 1,
      label: `Day ${d}`,
      focus: 'Strength',
      durationMin: 45,
      exercises: [
        {
          exerciseId: 'ex-bench-press',
          name: 'Bench press (barbell)',
          muscleGroup: 'Chest',
          sets: 3,
          reps: '8-10',
          restSec: 90,
        },
      ],
    })),
    versionMeta: { version: 1, source: 'ai_coach', approvalStatus: 'auto_applied' },
  };
}

function baseDietPlan(ownerId: string, clientId = '', kcal = 2200, protein = 140): DietPlan {
  return {
    id: `diet_active_${ownerId}`,
    ownerId,
    trainerId: ownerId !== clientId && clientId ? ownerId : '',
    clientId,
    title: 'High Protein Cut',
    targetKcal: kcal,
    targetProtein: protein,
    targetCarbs: 220,
    targetFat: 70,
    targetFiberG: 30,
    isVegetarian: true,
    folder: 'AI Nutrition',
    startDate: '2026-11-23',
    isTemplate: false,
    status: 'active',
    days: [
      {
        dayIndex: 0,
        label: 'Mon',
        meals: [
          {
            slot: 'lunch',
            slotLabel: 'Lunch',
            timeLabel: '1:00 pm',
            summary: 'Paneer & Phulka',
            calories: kcal,
            protein,
            carbs: 220,
            fat: 70,
            fiber: 30,
          },
        ],
      },
    ],
    versionMeta: { version: 1, source: 'ai_coach', approvalStatus: 'auto_applied' },
  };
}

const SUNDAY_IST_EVENING = new Date('2026-12-06T14:00:00.000Z'); // Sun Dec 06, 2026 19:30 IST

describe('Phase 7 — Calotrix Weekly Adaptive Coaching Engine', () => {
  afterEach(() => {
    delete process.env.WEEKLY_COACHING_CRON_SECRET;
  });

  it('1. Individual user evaluation creates non-destructive pending drafts & accept archives old plan cleanly', async () => {
    const uid = 'user_ind_1';
    const curDates = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
    const meals = curDates.flatMap((d) =>
      buildFullMealDay({ userId: uid, dateIso: d, calories: 2220, protein: 95 })
    );
    const workouts: WorkoutSession[] = ['2026-12-01', '2026-12-03', '2026-12-05'].map((d, i) => ({
      id: `ws_${i}`,
      userId: uid,
      trainerId: '',
      sharedWithTrainer: false,
      title: `Session ${i + 1}`,
      sessionDate: d,
      durationSec: 2700,
      totalVolumeKg: 4200,
      prsCount: 0,
      exercises: [],
      notes: '',
    }));
    // Fat loss goal stalled (weight slightly up across the 2 weeks)
    const progressLogs: ProgressLog[] = [
      { id: 'p1', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 80.0 },
      { id: 'p2', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 80.4 },
    ];

    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          uid,
          {
            uid,
            goal: 'lose_fat',
            sex: 'male',
            birthYear: 1995,
            weightKg: 80.4,
            heightCm: 176,
            calorieTarget: 2200,
            proteinTarget: 140,
            carbsTarget: 220,
            fatTarget: 70,
            fiberTargetG: 30,
            trainingDaysPerWeek: 4,
            workoutDurationMin: 45,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: meals,
      workoutSessions: workouts,
      progressLogs,
      dietPlans: new Map([[`diet_active_${uid}`, baseDietPlan(uid, '', 2200, 140)]]),
      workoutPlans: new Map([[`wp_active_${uid}`, baseWorkoutPlan(uid)]]),
    });

    const runRes = await runWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(runRes.statusCode).toBe(200);
    if (!('summary' in runRes.body)) throw new Error('Expected summary');
    expect(runRes.body.summary.approvalStatus).toBe('pending');
    expect(runRes.body.summary.nutritionAdaptation.recommended).toBe(true);
    expect(runRes.body.summary.nutritionAdaptation.targetKcal).toBeLessThan(2200);
    expect(runRes.body.draftDietPlan?.status).toBe('draft');

    // Existing active plan MUST still be active & untouched before approval
    expect(harness.state.dietPlans.get(`diet_active_${uid}`)?.status).toBe('active');

    const decideRes = await decideWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { summaryId: runRes.body.summary.id, action: 'accept' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(decideRes.statusCode).toBe(200);
    expect(harness.state.dietPlans.get(`diet_active_${uid}`)?.status).toBe('archived');
    expect(harness.state.dietPlans.get(runRes.body.summary.proposedDietPlanId!)?.status).toBe('active');
    expect(harness.state.macroUpdates.length).toBe(1);
    expect(harness.state.planRevisions.some((r) => r.action === 'archived')).toBe(true);
    expect(harness.state.planRevisions.some((r) => r.action === 'approved')).toBe(true);
  });

  it('2. Trainer-managed evaluation honors sharing toggles, blocks client self-publish, and publishes with client notification', async () => {
    const trainerId = 'trainer_1';
    const clientId = 'client_1';

    const link: TrainerLink = {
      id: `${trainerId}_${clientId}`,
      trainerId,
      trainerName: 'Coach Test',
      clientId,
      clientName: 'Aarav',
      clientGoal: 'lose_fat',
      status: 'active',
      shareFood: true,
      shareWorkouts: false, // workouts hidden by client
      shareWeight: true,
      sharePhotos: false,
    };

    const curDates = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
    const sharedMeals = curDates.flatMap((d) =>
      buildFullMealDay({
        userId: clientId,
        dateIso: d,
        calories: 2350,
        protein: 90,
        trainerId,
        sharedWithTrainer: true,
      })
    );
    const unsharedWorkouts: WorkoutSession[] = [
      {
        id: 'ws_hidden',
        userId: clientId,
        trainerId,
        sharedWithTrainer: false, // should NEVER be visible to trainer
        title: 'Hidden Workout',
        sessionDate: '2026-12-03',
        durationSec: 2700,
        totalVolumeKg: 5000,
        prsCount: 1,
        exercises: [],
        notes: '',
      },
    ];

    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          clientId,
          {
            uid: clientId,
            activeTrainerId: trainerId,
            goal: 'lose_fat',
            sex: 'male',
            birthYear: 1994,
            weightKg: 82,
            heightCm: 175,
            calorieTarget: 2200,
            proteinTarget: 145,
            carbsTarget: 220,
            fatTarget: 70,
            fiberTargetG: 30,
            trainingDaysPerWeek: 4,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      trainerLinks: new Map([[`${trainerId}_${clientId}`, link]]),
      mealLogs: sharedMeals,
      workoutSessions: unsharedWorkouts,
      progressLogs: [
        { id: 'pl1', userId: clientId, trainerId, sharedWithTrainer: true, logDate: '2026-11-28', weightKg: 81.8 },
        { id: 'pl2', userId: clientId, trainerId, sharedWithTrainer: true, logDate: '2026-12-05', weightKg: 82.2 },
      ],
      dietPlans: new Map([[`diet_active_${trainerId}`, baseDietPlan(trainerId, clientId, 2200, 145)]]),
      workoutPlans: new Map([[`wp_active_${trainerId}`, baseWorkoutPlan(trainerId, clientId)]]),
    });

    const runRes = await runWeeklyAdaptiveCoaching({
      callerUid: trainerId,
      body: { targetUserId: clientId, triggerSource: 'trainer_requested' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(runRes.statusCode).toBe(200);
    if (!('summary' in runRes.body)) throw new Error('Expected summary');
    const summary = runRes.body.summary;
    expect(summary.metrics.hiddenScopes).toContain('workouts');
    expect(summary.metrics.hiddenScopes).toContain('photos');
    expect(summary.metrics.currentWorkoutsCompleted).toBeNull();
    expect(summary.workoutAdaptation.recommended).toBe(false); // Hidden workouts cannot drive workout edits
    expect(summary.nutritionAdaptation.recommended).toBe(true);

    // Client cannot unilaterally publish trainer-owned draft
    const clientTry = await decideWeeklyAdaptiveCoaching({
      callerUid: clientId,
      body: { summaryId: summary.id, action: 'accept' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });
    expect(clientTry.statusCode).toBe(403);

    // Trainer edits & publishes
    const trainerApprove = await decideWeeklyAdaptiveCoaching({
      callerUid: trainerId,
      body: {
        summaryId: summary.id,
        targetUserId: clientId,
        action: 'edit',
        edits: { applyDiet: true, targetKcal: 1950, targetProtein: 150, coachNote: 'Trimmed 250 kcal for cut.' },
      },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });
    expect(trainerApprove.statusCode).toBe(200);
    expect(harness.state.dietPlans.get(`diet_active_${trainerId}`)?.status).toBe('archived');
    expect(harness.state.dietPlans.get(summary.proposedDietPlanId!)?.status).toBe('active');
    expect(harness.state.dietPlans.get(summary.proposedDietPlanId!)?.targetKcal).toBe(1950);
    expect(
      harness.state.notifications.some(
        (n) => n.userId === clientId && n.title.includes('Trainer published')
      )
    ).toBe(true);
  });

  it('3. Distinguishes incomplete logging (sparse snacks / unlogged days) without false calorie cuts', () => {
    const uid = 'user_sparse';
    const sparseMeals: MealLog[] = [
      {
        id: 'm1',
        userId: uid,
        trainerId: '',
        sharedWithTrainer: false,
        logDate: '2026-12-01',
        mealSlot: 'snack',
        foodName: 'Black Coffee & Banana',
        servingLabel: '1 serving',
        quantity: 1,
        calories: 140,
        protein: 2,
        carbs: 30,
        fat: 1,
        source: 'manual',
        status: 'logged',
      },
      {
        id: 'm2',
        userId: uid,
        trainerId: '',
        sharedWithTrainer: false,
        logDate: '2026-12-03',
        mealSlot: 'snack',
        foodName: 'Almonds',
        servingLabel: '10 pcs',
        quantity: 1,
        calories: 90,
        protein: 3,
        carbs: 3,
        fat: 8,
        source: 'manual',
        status: 'logged',
      },
    ];

    const snapshot = collectWeeklyCoachingSnapshot({
      userId: uid,
      profile: {
        uid,
        goal: 'lose_fat',
        calorieTarget: 2000,
        proteinTarget: 130,
        timezone: 'Asia/Kolkata',
      },
      mealLogs: sparseMeals,
      workoutSessions: [
        {
          id: 'w1',
          userId: uid,
          trainerId: '',
          sharedWithTrainer: false,
          title: 'Full Body',
          sessionDate: '2026-12-02',
          durationSec: 2700,
          totalVolumeKg: 3500,
          prsCount: 0,
          exercises: [],
          notes: '',
        },
      ],
      progressLogs: [],
      weeklyCheckIns: [],
      now: SUNDAY_IST_EVENING,
    });

    const evalRes = evaluateWeeklyAdaptation(snapshot);
    expect(snapshot.metrics.wellLoggedFoodDays).toBe(0);
    expect(snapshot.metrics.sparseLoggedFoodDays).toBe(2);
    expect(snapshot.metrics.unloggedFoodDays).toBe(5);
    expect(snapshot.metrics.confirmedLowAdherenceFoodDays).toBe(0);
    expect(evalRes.nutritionAdaptation.recommended).toBe(false);
    expect(evalRes.nutritionAdaptation.targetKcal).toBe(2000);
    expect(evalRes.warnings.some((w) => w.toLowerCase().includes('incomplete'))).toBe(true);
  });

  it('4. Missed workouts + fatigued check-in triggers workout_only deload/recovery proposal', async () => {
    const uid = 'user_fatigued';
    const meals = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((d) =>
      buildFullMealDay({ userId: uid, dateIso: d, calories: 2200, protein: 145 })
    );
    const workouts: WorkoutSession[] = [
      {
        id: 'ws_fatigued_1',
        userId: uid,
        trainerId: '',
        sharedWithTrainer: false,
        title: 'Push',
        sessionDate: '2026-12-01',
        durationSec: 2700,
        totalVolumeKg: 2100,
        prsCount: 0,
        exercises: [],
        notes: 'felt super tired',
      },
    ];
    const checkIns: WeeklyCheckIn[] = [
      {
        id: 'ci_1',
        userId: uid,
        trainerId: '',
        sharedWithTrainer: false,
        weekNumber: 4,
        weightKg: 75,
        energyLevel: 3,
        mood: 'exhausted',
        frontPhotoId: '',
        sidePhotoId: '',
        backPhotoId: '',
        note: 'High soreness and poor sleep all week',
      },
    ];

    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          uid,
          {
            uid,
            goal: 'build_muscle',
            sex: 'male',
            birthYear: 1996,
            weightKg: 75,
            heightCm: 178,
            calorieTarget: 2200,
            proteinTarget: 145,
            trainingDaysPerWeek: 4,
            workoutDurationMin: 45,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: meals,
      workoutSessions: workouts,
      weeklyCheckIns: checkIns,
      progressLogs: [
        { id: 'pl1', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 74.8 },
        { id: 'pl2', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 75.0 },
      ],
      dietPlans: new Map([[`diet_active_${uid}`, baseDietPlan(uid, '', 2200, 145)]]),
      workoutPlans: new Map([[`wp_active_${uid}`, baseWorkoutPlan(uid)]]),
    });

    const res = await runWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(res.statusCode).toBe(200);
    if (!('summary' in res.body)) throw new Error('Expected summary');
    expect(res.body.summary.decision).toBe('workout_only');
    expect(res.body.summary.workoutAdaptation.recommended).toBe(true);
    expect(res.body.summary.workoutAdaptation.deloadRecommended).toBe(true);
    expect(res.body.summary.nutritionAdaptation.recommended).toBe(false);
    expect(res.body.draftWorkoutPlan?.status).toBe('draft');
  });

  it('5. Steady on-track progress stays on current plan with no unnecessary draft churn', async () => {
    const uid = 'user_steady';
    const meals = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].flatMap((d) =>
      buildFullMealDay({ userId: uid, dateIso: d, calories: 2000, protein: 142 })
    );
    const workouts: WorkoutSession[] = ['2026-11-30', '2026-12-02', '2026-12-04', '2026-12-05'].map((d, i) => ({
      id: `ws_s_${i}`,
      userId: uid,
      trainerId: '',
      sharedWithTrainer: false,
      title: `Day ${i + 1}`,
      sessionDate: d,
      durationSec: 2700,
      totalVolumeKg: 4800,
      prsCount: 0,
      exercises: [],
      notes: '',
    }));

    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          uid,
          {
            uid,
            goal: 'lose_fat',
            sex: 'male',
            birthYear: 1995,
            weightKg: 79.4,
            heightCm: 175,
            calorieTarget: 2000,
            proteinTarget: 140,
            trainingDaysPerWeek: 4,
            workoutDurationMin: 45,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: meals,
      workoutSessions: workouts,
      progressLogs: [
        { id: 'pl1', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 80.0 },
        { id: 'pl2', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 79.4 },
      ],
      dietPlans: new Map([[`diet_active_${uid}`, baseDietPlan(uid, '', 2000, 140)]]),
      workoutPlans: new Map([[`wp_active_${uid}`, baseWorkoutPlan(uid)]]),
    });

    const res = await runWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(res.statusCode).toBe(200);
    if (!('summary' in res.body)) throw new Error('Expected summary');
    expect(['working', 'no_change']).toContain(res.body.summary.decision);
    expect(res.body.summary.approvalStatus).toBe('no_action_needed');
    expect(res.body.draftDietPlan).toBeNull();
    expect(res.body.draftWorkoutPlan).toBeNull();
    expect(harness.state.dietPlans.size).toBe(1);
    expect(harness.state.workoutPlans.size).toBe(1);
  });

  it('6. Rejecting a draft preserves prior active plans unchanged and logs a rejected revision', async () => {
    const uid = 'user_reject';
    const meals = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((d) =>
      buildFullMealDay({ userId: uid, dateIso: d, calories: 2300, protein: 85 })
    );
    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          uid,
          {
            uid,
            goal: 'lose_fat',
            sex: 'male',
            birthYear: 1992,
            weightKg: 85,
            heightCm: 175,
            calorieTarget: 2100,
            proteinTarget: 140,
            trainingDaysPerWeek: 4,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: meals,
      progressLogs: [
        { id: 'pl1', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 84.8 },
        { id: 'pl2', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 85.2 },
      ],
      dietPlans: new Map([[`diet_active_${uid}`, baseDietPlan(uid, '', 2100, 140)]]),
      workoutPlans: new Map([[`wp_active_${uid}`, baseWorkoutPlan(uid)]]),
    });

    const runRes = await runWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });
    if (!('summary' in runRes.body)) throw new Error('Expected summary');

    const rejectRes = await decideWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: {
        summaryId: runRes.body.summary.id,
        action: 'reject',
        rejectionReason: 'Busy travel week ahead',
      },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });

    expect(rejectRes.statusCode).toBe(200);
    expect(harness.state.dietPlans.get(`diet_active_${uid}`)?.status).toBe('active');
    expect(harness.state.weeklySummaries.get(runRes.body.summary.id)?.approvalStatus).toBe('rejected');
    expect(harness.state.planRevisions.some((r) => r.action === 'rejected')).toBe(true);
  });

  it('7. Scheduler honors IANA timezones, duplicate lock, AI quota gate, and exponential retry + exhausted notification', async () => {
    // 2026-12-06T14:00:00Z = Sun 19:30 Asia/Kolkata (due!) vs Sun 06:00 America/Los_Angeles (not due!)
    const kolkataDue = isWeeklyRunDueInTimezone({ timezone: 'Asia/Kolkata', now: SUNDAY_IST_EVENING });
    const laNotDue = isWeeklyRunDueInTimezone({ timezone: 'America/Los_Angeles', now: SUNDAY_IST_EVENING });
    expect(kolkataDue.due).toBe(true);
    expect(laNotDue.due).toBe(false);

    const win = getPrevious7DayWindowInTimezone({ timezone: 'Asia/Kolkata', now: SUNDAY_IST_EVENING });
    expect(win.periodStart).toBe('2026-11-30');
    expect(win.periodEnd).toBe('2026-12-06');

    process.env.WEEKLY_COACHING_CRON_SECRET = 'super_secret_cron_key';
    expect(isValidCronSecretHeader('super_secret_cron_key')).toBe(true);
    expect(isValidCronSecretHeader('wrong_key')).toBe(false);

    const harness = createInMemoryHarness({
      profiles: new Map([
        ['u_ok', { uid: 'u_ok', goal: 'maintain', timezone: 'Asia/Kolkata', isPro: true }],
        ['u_quota', { uid: 'u_quota', goal: 'maintain', timezone: 'Asia/Kolkata', isPro: false }],
        ['u_fail', { uid: 'u_fail', goal: 'maintain', timezone: 'Asia/Kolkata', isPro: true }],
      ]),
    });

    const targets: ScheduledUserTarget[] = [
      { userId: 'u_ok', timezone: 'Asia/Kolkata', isPro: true },
      { userId: 'u_la', timezone: 'America/Los_Angeles', isPro: true },
    ];

    const tick1 = await runWeeklyAdaptiveSchedulerTick({
      targets,
      now: SUNDAY_IST_EVENING,
      jobStore: harness.jobStore,
      repository: harness.repository,
    });
    expect(tick1.completed).toBe(1);
    expect(tick1.results.find((r) => r.userId === 'u_la')?.outcome).toBe('not_due');

    // Second tick on same weekKey prevents duplicates via job lock
    const tick2 = await runWeeklyAdaptiveSchedulerTick({
      targets,
      now: SUNDAY_IST_EVENING,
      jobStore: harness.jobStore,
      repository: harness.repository,
    });
    expect(tick2.skippedDuplicate).toBe(1);
    expect(tick2.results.find((r) => r.userId === 'u_ok')?.outcome).toBe('skipped_duplicate');

    // Quota exhaustion skips safely
    harness.state.quotaAllowed = false;
    const quotaTick = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_quota', timezone: 'Asia/Kolkata', isPro: false }],
      now: SUNDAY_IST_EVENING,
      jobStore: harness.jobStore,
      repository: harness.repository,
    });
    expect(quotaTick.skippedQuota).toBe(1);
    expect(quotaTick.results[0].outcome).toBe('skipped_quota');

    // Transient failure -> exponential backoff -> exhausted failure notification on 3rd attempt
    harness.state.quotaAllowed = true;
    const failingExec = vi.fn().mockRejectedValue(new Error('Transient backend error'));

    const fail1 = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_fail', timezone: 'Asia/Kolkata', isPro: true }],
      now: SUNDAY_IST_EVENING,
      maxAttempts: 3,
      baseBackoffMs: 1000,
      jobStore: harness.jobStore,
      repository: harness.repository,
      executeCoaching: failingExec,
    });
    expect(fail1.results[0].outcome).toBe('retry_scheduled');

    // Immediate retry before backoff window stays scheduled
    const tooEarly = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_fail', timezone: 'Asia/Kolkata', isPro: true }],
      now: new Date(SUNDAY_IST_EVENING.getTime() + 200),
      maxAttempts: 3,
      baseBackoffMs: 1000,
      jobStore: harness.jobStore,
      repository: harness.repository,
      executeCoaching: failingExec,
    });
    expect(tooEarly.results[0].outcome).toBe('retry_scheduled');
    expect(failingExec).toHaveBeenCalledTimes(1);

    // Attempt 2 after 1s delay -> fails -> backoff doubles to 2s
    const fail2 = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_fail', timezone: 'Asia/Kolkata', isPro: true }],
      now: new Date(SUNDAY_IST_EVENING.getTime() + 1500),
      maxAttempts: 3,
      baseBackoffMs: 1000,
      jobStore: harness.jobStore,
      repository: harness.repository,
      executeCoaching: failingExec,
    });
    expect(fail2.results[0].outcome).toBe('retry_scheduled');

    // Attempt 3 after 2s delay -> exhausted -> sends in-app failure notification once
    const fail3 = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_fail', timezone: 'Asia/Kolkata', isPro: true }],
      now: new Date(SUNDAY_IST_EVENING.getTime() + 4000),
      maxAttempts: 3,
      baseBackoffMs: 1000,
      jobStore: harness.jobStore,
      repository: harness.repository,
      executeCoaching: failingExec,
    });
    expect(fail3.results[0].outcome).toBe('failed_notified');
    expect(harness.state.notifications.some((n) => n.userId === 'u_fail' && n.category === 'alerts')).toBe(true);
  });

  it('8. Safety calorie floors and under-18 minor protection clamp even manual/trainer edits', async () => {
    const femaleSafety = computeUserCalorieFloor({ sex: 'female', birthYear: 1995, heightCm: 165, weightKg: 65 });
    const maleSafety = computeUserCalorieFloor({ sex: 'male', birthYear: 1995, heightCm: 178, weightKg: 80 });
    const minorSafety = computeUserCalorieFloor({
      sex: 'female',
      birthYear: new Date().getUTCFullYear() - 15,
      heightCm: 162,
      weightKg: 60,
      tdee: 1950,
    });

    expect(femaleSafety.floor).toBe(1200);
    expect(maleSafety.floor).toBe(1500);
    expect(minorSafety.isMinor).toBe(true);
    expect(minorSafety.floor).toBeGreaterThanOrEqual(1950);

    const uid = 'female_floor_user';
    const meals = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((d) =>
      buildFullMealDay({ userId: uid, dateIso: d, calories: 1350, protein: 75 })
    );
    const harness = createInMemoryHarness({
      profiles: new Map([
        [
          uid,
          {
            uid,
            goal: 'lose_fat',
            sex: 'female',
            birthYear: 1996,
            weightKg: 65,
            heightCm: 165,
            calorieTarget: 1300,
            proteinTarget: 110,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: meals,
      progressLogs: [
        { id: 'pf1', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 65.0 },
        { id: 'pf2', userId: uid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 65.1 },
      ],
      dietPlans: new Map([[`diet_active_${uid}`, baseDietPlan(uid, '', 1300, 110)]]),
      workoutPlans: new Map([[`wp_active_${uid}`, baseWorkoutPlan(uid)]]),
    });

    const runRes = await runWeeklyAdaptiveCoaching({
      callerUid: uid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: harness.repository, now: SUNDAY_IST_EVENING },
    });
    if (!('summary' in runRes.body)) throw new Error('Expected summary');

    // Verify proposal never breaches female 1200 kcal floor
    expect(runRes.body.summary.nutritionAdaptation.targetKcal).toBeGreaterThanOrEqual(1200);

    // Also verify manual edit below male 1500 kcal floor is clamped upward to 1500
    const maleUid = 'male_floor_user';
    const maleMeals = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((d) =>
      buildFullMealDay({ userId: maleUid, dateIso: d, calories: 1650, protein: 130 })
    );
    const maleHarness = createInMemoryHarness({
      profiles: new Map([
        [
          maleUid,
          {
            uid: maleUid,
            goal: 'lose_fat',
            sex: 'male',
            birthYear: 1994,
            weightKg: 76,
            heightCm: 176,
            calorieTarget: 1600,
            proteinTarget: 130,
            timezone: 'Asia/Kolkata',
            isPro: true,
          },
        ],
      ]),
      mealLogs: maleMeals,
      progressLogs: [
        { id: 'pm1', userId: maleUid, trainerId: '', sharedWithTrainer: false, logDate: '2026-11-28', weightKg: 76.0 },
        { id: 'pm2', userId: maleUid, trainerId: '', sharedWithTrainer: false, logDate: '2026-12-05', weightKg: 76.4 },
      ],
      dietPlans: new Map([[`diet_active_${maleUid}`, baseDietPlan(maleUid, '', 1600, 130)]]),
      workoutPlans: new Map([[`wp_active_${maleUid}`, baseWorkoutPlan(maleUid)]]),
    });

    const maleRun = await runWeeklyAdaptiveCoaching({
      callerUid: maleUid,
      body: { triggerSource: 'manual', timezone: 'Asia/Kolkata' },
      deps: { repository: maleHarness.repository, now: SUNDAY_IST_EVENING },
    });
    if (!('summary' in maleRun.body)) throw new Error('Expected male summary');
    expect(maleRun.body.summary.nutritionAdaptation.targetKcal).toBeGreaterThanOrEqual(1500);
    expect(maleRun.body.summary.approvalStatus).toBe('pending');

    const clampEdit = await decideWeeklyAdaptiveCoaching({
      callerUid: maleUid,
      body: {
        summaryId: maleRun.body.summary.id,
        action: 'edit',
        edits: { targetKcal: 1250, targetProtein: 135 },
      },
      deps: { repository: maleHarness.repository, now: SUNDAY_IST_EVENING },
    });
    expect(clampEdit.statusCode).toBe(200);
    if ('activatedDietPlan' in clampEdit.body) {
      expect(clampEdit.body.activatedDietPlan?.targetKcal).toBe(1500);
    }
  });
});
