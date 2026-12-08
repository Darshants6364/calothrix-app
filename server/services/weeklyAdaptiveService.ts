import { Type } from '@google/genai';
import type {
  DietPlan,
  MealLog,
  NotificationCategory,
  PlanRevisionRecord,
  ProgressLog,
  TrainerLink,
  UserProfile,
  WeeklyCheckIn,
  WeeklySummaryRecord,
  WorkoutPlan,
  WorkoutSession,
} from '../../src/types/calotrix.ts';
import {
  clampInt,
  clampString,
  fail,
  isSafeFirestoreId,
  ok,
  validateWeeklyCoachingDecideRequest,
  validateWeeklyCoachingRunRequest,
} from '../../src/shared/contracts/index.ts';
import {
  buildAdaptedDietPlanDraft,
  buildAdaptedWorkoutPlanDraft,
  collectWeeklyCoachingSnapshot,
  computeUserCalorieFloor,
  evaluateWeeklyAdaptation,
} from '../../src/utils/weeklyAdaptiveEngine.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildWeeklyAdaptivePrompt } from '../ai/prompts.ts';
import {
  commitFirestoreWritesRest,
  decodeFirestoreFields,
  fetchFirestoreDocRest,
  firestoreDocResourceName,
  type FirestoreFields,
  runFirestoreQueryRest,
} from '../config/firebaseRest.ts';
import { verifyTrainerClientRelationship } from './authPermissionsService.ts';
import { countRecentWeeklyAiScans, readAppLimitsWithCallerToken } from './aiUsageService.ts';
import { dispatchInAppNotificationRest } from './notificationService.ts';

function docNameToId(name?: string): string {
  if (!name) return '';
  const idx = name.lastIndexOf('/');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function encodeFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((item) => item !== undefined).map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: encodeFirestoreObject(val as Record<string, unknown>) } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreObject(obj: Record<string, unknown>): FirestoreFields {
  const fields: FirestoreFields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = encodeFirestoreValue(v);
  }
  return fields;
}

function queryFieldEq(fieldPath: string, value: string | boolean) {
  return {
    fieldFilter: {
      field: { fieldPath },
      op: 'EQUAL',
      value: typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value },
    },
  };
}

export interface WeeklyAdaptiveRepository {
  getUserProfile(uid: string, authHeader?: string): Promise<Partial<UserProfile> | null>;
  getTrainerLink(trainerId: string, clientId: string, authHeader?: string): Promise<TrainerLink | null>;
  listMealLogs(userId: string, trainerId: string | undefined, authHeader?: string): Promise<MealLog[]>;
  listWorkoutSessions(userId: string, trainerId: string | undefined, authHeader?: string): Promise<WorkoutSession[]>;
  listProgressLogs(userId: string, trainerId: string | undefined, authHeader?: string): Promise<ProgressLog[]>;
  listWeeklyCheckIns(userId: string, trainerId: string | undefined, authHeader?: string): Promise<WeeklyCheckIn[]>;
  listDietPlans(userId: string, trainerId: string | undefined, authHeader?: string): Promise<DietPlan[]>;
  listWorkoutPlans(userId: string, trainerId: string | undefined, authHeader?: string): Promise<WorkoutPlan[]>;
  getWeeklySummary(summaryId: string, authHeader?: string): Promise<WeeklySummaryRecord | null>;
  saveWeeklySummary(summary: WeeklySummaryRecord, authHeader?: string): Promise<void>;
  getDietPlan(planId: string, authHeader?: string): Promise<DietPlan | null>;
  saveDietPlan(plan: Omit<DietPlan, 'id'>, existingId?: string, authHeader?: string): Promise<string>;
  getWorkoutPlan(planId: string, authHeader?: string): Promise<WorkoutPlan | null>;
  saveWorkoutPlan(plan: Omit<WorkoutPlan, 'id'>, existingId?: string, authHeader?: string): Promise<string>;
  updateUserMacros(
    uid: string,
    macros: {
      calorieTarget: number;
      proteinTarget: number;
      carbsTarget: number;
      fatTarget: number;
      fiberTargetG: number;
    },
    authHeader?: string
  ): Promise<void>;
  createPlanRevision(revision: Omit<PlanRevisionRecord, 'id'>, authHeader?: string): Promise<string>;
  checkWeeklyAiQuota(
    uid: string,
    isPro: boolean,
    authHeader?: string
  ): Promise<{ allowed: boolean; used: number; limit: number | null }>;
  sendNotification(
    params: {
      userId: string;
      senderId: string;
      category: NotificationCategory;
      title: string;
      body: string;
      targetView?: string;
      relatedId?: string;
    },
    authHeader?: string
  ): Promise<void>;
}

async function queryCollectionRest<T>(
  collectionId: string,
  filters: Array<Record<string, unknown>>,
  limit: number,
  authHeader: string
): Promise<T[]> {
  try {
    const rows = await runFirestoreQueryRest(
      {
        from: [{ collectionId }],
        where:
          filters.length === 1
            ? filters[0]
            : { compositeFilter: { op: 'AND', filters } },
        limit,
      },
      authHeader
    );
    return rows
      .filter((r) => Boolean(r.document?.fields))
      .map((r) => ({
        id: docNameToId(r.document?.name),
        ...decodeFirestoreFields(r.document?.fields as FirestoreFields),
      })) as T[];
  } catch {
    return [];
  }
}

export function createRestWeeklyAdaptiveRepository(): WeeklyAdaptiveRepository {
  return {
    async getUserProfile(uid, authHeader) {
      if (!authHeader) return null;
      const snap = await fetchFirestoreDocRest('users', uid, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      if (!snap.exists) return null;
      return { uid, ...(decodeFirestoreFields(snap.fields) as Partial<UserProfile>) };
    },

    async getTrainerLink(trainerId, clientId, authHeader) {
      if (!authHeader) return null;
      const linkId = `${trainerId}_${clientId}`;
      const snap = await fetchFirestoreDocRest('trainerLinks', linkId, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      if (!snap.exists) return null;
      return { id: linkId, ...(decodeFirestoreFields(snap.fields) as Omit<TrainerLink, 'id'>) };
    },

    async listMealLogs(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [
            queryFieldEq('userId', userId),
            queryFieldEq('trainerId', trainerId),
            queryFieldEq('sharedWithTrainer', true),
          ]
        : [queryFieldEq('userId', userId)];
      return queryCollectionRest<MealLog>('mealLogs', filters, 200, authHeader);
    },

    async listWorkoutSessions(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [
            queryFieldEq('userId', userId),
            queryFieldEq('trainerId', trainerId),
            queryFieldEq('sharedWithTrainer', true),
          ]
        : [queryFieldEq('userId', userId)];
      return queryCollectionRest<WorkoutSession>('workoutSessions', filters, 100, authHeader);
    },

    async listProgressLogs(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [
            queryFieldEq('userId', userId),
            queryFieldEq('trainerId', trainerId),
            queryFieldEq('sharedWithTrainer', true),
          ]
        : [queryFieldEq('userId', userId)];
      return queryCollectionRest<ProgressLog>('progressLogs', filters, 100, authHeader);
    },

    async listWeeklyCheckIns(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [
            queryFieldEq('userId', userId),
            queryFieldEq('trainerId', trainerId),
            queryFieldEq('sharedWithTrainer', true),
          ]
        : [queryFieldEq('userId', userId)];
      return queryCollectionRest<WeeklyCheckIn>('weeklyCheckIns', filters, 20, authHeader);
    },

    async listDietPlans(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [queryFieldEq('trainerId', trainerId), queryFieldEq('clientId', userId)]
        : [queryFieldEq('ownerId', userId)];
      return queryCollectionRest<DietPlan>('dietPlans', filters, 25, authHeader);
    },

    async listWorkoutPlans(userId, trainerId, authHeader) {
      if (!authHeader) return [];
      const filters = trainerId
        ? [queryFieldEq('trainerId', trainerId), queryFieldEq('clientId', userId)]
        : [queryFieldEq('ownerId', userId)];
      return queryCollectionRest<WorkoutPlan>('workoutPlans', filters, 25, authHeader);
    },

    async getWeeklySummary(summaryId, authHeader) {
      if (!authHeader) return null;
      const snap = await fetchFirestoreDocRest('weeklySummaries', summaryId, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      if (!snap.exists) return null;
      return { id: summaryId, ...(decodeFirestoreFields(snap.fields) as Omit<WeeklySummaryRecord, 'id'>) };
    },

    async saveWeeklySummary(summary, authHeader) {
      if (!authHeader) throw new Error('Authentication required to persist weekly summary.');
      const existing = await fetchFirestoreDocRest('weeklySummaries', summary.id, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      const cleanRecord: Record<string, unknown> = { ...summary };
      delete cleanRecord.id;
      delete cleanRecord.createdAt;
      delete cleanRecord.updatedAt;

      const IMMUTABLE_SUMMARY_FIELDS = new Set([
        'userId',
        'weekKey',
        'periodStart',
        'periodEnd',
        'previousPeriodStart',
        'previousPeriodEnd',
      ]);
      const fieldsToWrite = existing.exists
        ? Object.fromEntries(
            Object.entries(cleanRecord).filter(([k]) => !IMMUTABLE_SUMMARY_FIELDS.has(k))
          )
        : cleanRecord;
      const encodedFields = encodeFirestoreObject(fieldsToWrite);

      const updateTransforms = existing.exists
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ];

      const writeOp: Record<string, unknown> = {
        update: {
          name: firestoreDocResourceName(`weeklySummaries/${summary.id}`),
          fields: encodedFields,
        },
        updateTransforms,
        currentDocument: { exists: existing.exists },
      };
      if (existing.exists) {
        writeOp.updateMask = { fieldPaths: Object.keys(encodedFields) };
      }

      const res = await commitFirestoreWritesRest([writeOp], authHeader);
      if (!res.ok) {
        throw new Error(`Could not save weeklySummaries/${summary.id}: ${res.status} ${res.errorText}`);
      }
    },

    async getDietPlan(planId, authHeader) {
      if (!authHeader) return null;
      const snap = await fetchFirestoreDocRest('dietPlans', planId, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      if (!snap.exists) return null;
      return { id: planId, ...(decodeFirestoreFields(snap.fields) as Omit<DietPlan, 'id'>) };
    },

    async saveDietPlan(plan, existingId, authHeader) {
      if (!authHeader) throw new Error('Authentication required to save diet plan.');
      const planId = existingId || `diet_adp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const clean: Record<string, unknown> = { ...plan };
      delete clean.id;
      delete clean.createdAt;
      delete clean.updatedAt;
      if (existingId) {
        delete clean.ownerId;
      }
      const encodedFields = encodeFirestoreObject(clean);
      const updateTransforms = existingId
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ];
      const writeOp: Record<string, unknown> = {
        update: {
          name: firestoreDocResourceName(`dietPlans/${planId}`),
          fields: encodedFields,
        },
        updateTransforms,
        currentDocument: { exists: Boolean(existingId) },
      };
      if (existingId) {
        writeOp.updateMask = { fieldPaths: Object.keys(encodedFields) };
      }
      const res = await commitFirestoreWritesRest([writeOp], authHeader);
      if (!res.ok) {
        throw new Error(`Could not save dietPlans/${planId}: ${res.status} ${res.errorText}`);
      }
      return planId;
    },

    async getWorkoutPlan(planId, authHeader) {
      if (!authHeader) return null;
      const snap = await fetchFirestoreDocRest('workoutPlans', planId, authHeader).catch(() => ({
        exists: false,
        fields: {} as FirestoreFields,
      }));
      if (!snap.exists) return null;
      return { id: planId, ...(decodeFirestoreFields(snap.fields) as Omit<WorkoutPlan, 'id'>) };
    },

    async saveWorkoutPlan(plan, existingId, authHeader) {
      if (!authHeader) throw new Error('Authentication required to save workout plan.');
      const planId = existingId || `wp_adp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const clean: Record<string, unknown> = { ...plan };
      delete clean.id;
      delete clean.createdAt;
      delete clean.updatedAt;
      if (existingId) {
        delete clean.ownerId;
      }
      const encodedFields = encodeFirestoreObject(clean);
      const updateTransforms = existingId
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ];
      const writeOp: Record<string, unknown> = {
        update: {
          name: firestoreDocResourceName(`workoutPlans/${planId}`),
          fields: encodedFields,
        },
        updateTransforms,
        currentDocument: { exists: Boolean(existingId) },
      };
      if (existingId) {
        writeOp.updateMask = { fieldPaths: Object.keys(encodedFields) };
      }
      const res = await commitFirestoreWritesRest([writeOp], authHeader);
      if (!res.ok) {
        throw new Error(`Could not save workoutPlans/${planId}: ${res.status} ${res.errorText}`);
      }
      return planId;
    },

    async updateUserMacros(uid, macros, authHeader) {
      if (!authHeader) return;
      const res = await commitFirestoreWritesRest(
        [
          {
            update: {
              name: firestoreDocResourceName(`users/${uid}`),
              fields: encodeFirestoreObject({
                calorieTarget: Math.round(macros.calorieTarget),
                proteinTarget: Math.round(macros.proteinTarget),
                carbsTarget: Math.round(macros.carbsTarget),
                fatTarget: Math.round(macros.fatTarget),
                fiberTargetG: Math.round(macros.fiberTargetG),
              }),
            },
            updateMask: {
              fieldPaths: [
                'calorieTarget',
                'proteinTarget',
                'carbsTarget',
                'fatTarget',
                'fiberTargetG',
              ],
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          },
        ],
        authHeader
      );
      if (!res.ok) {
        throw new Error(`Could not update user macro targets: ${res.status}`);
      }
    },

    async createPlanRevision(revision, authHeader) {
      if (!authHeader) throw new Error('Authentication required to create plan revision.');
      const revId = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const clean: Record<string, unknown> = { ...revision };
      delete clean.createdAt;
      const res = await commitFirestoreWritesRest(
        [
          {
            update: {
              name: firestoreDocResourceName(`planRevisions/${revId}`),
              fields: encodeFirestoreObject(clean),
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: false },
          },
        ],
        authHeader
      );
      if (!res.ok) {
        throw new Error(`Could not save planRevisions/${revId}: ${res.status}`);
      }
      return revId;
    },

    async checkWeeklyAiQuota(uid, isPro, authHeader) {
      if (isPro) return { allowed: true, used: 0, limit: null };
      const limits = await readAppLimitsWithCallerToken(authHeader);
      if (typeof limits.freeAiScansPerWeek !== 'number' || limits.freeAiScansPerWeek <= 0) {
        return { allowed: true, used: 0, limit: limits.freeAiScansPerWeek };
      }
      const used = await countRecentWeeklyAiScans(uid, authHeader);
      return { allowed: used < limits.freeAiScansPerWeek, used, limit: limits.freeAiScansPerWeek };
    },

    async sendNotification(params, authHeader) {
      if (!authHeader) return;
      await dispatchInAppNotificationRest({ authHeader, input: params }).catch(() => {});
    },
  };
}

export interface WeeklyAdaptiveServiceDeps {
  repository?: WeeklyAdaptiveRepository;
  verifyAccess?: typeof verifyTrainerClientRelationship;
  executeAi?: typeof executeStructuredAiTask;
  now?: Date;
}

export type RunWeeklyCoachingResult =
  | { statusCode: 400 | 403 | 429 | 500; body: { error: string } }
  | {
      statusCode: 200;
      body: {
        summary: WeeklySummaryRecord;
        draftDietPlan: DietPlan | null;
        draftWorkoutPlan: WorkoutPlan | null;
        idempotentHit: boolean;
      };
    };

export type DecideWeeklyCoachingResult =
  | { statusCode: 400 | 403 | 404 | 500; body: { error: string } }
  | {
      statusCode: 200;
      body: {
        summary: WeeklySummaryRecord;
        activatedDietPlan: DietPlan | null;
        activatedWorkoutPlan: WorkoutPlan | null;
      };
    };

export async function runWeeklyAdaptiveCoaching(params: {
  callerUid: string;
  authHeader?: string;
  body: unknown;
  deps?: WeeklyAdaptiveServiceDeps;
}): Promise<RunWeeklyCoachingResult> {
  const parsed = validateWeeklyCoachingRunRequest(params.body);
  if (!parsed.ok) {
    return { statusCode: 400, body: { error: parsed.error } };
  }

  const repo = params.deps?.repository || createRestWeeklyAdaptiveRepository();
  const verifyAccess = params.deps?.verifyAccess || verifyTrainerClientRelationship;
  const executeAi = params.deps?.executeAi || executeStructuredAiTask;
  const req = parsed.data;
  const targetUid = req.targetUserId || params.callerUid;
  const isTrainerInitiated = targetUid !== params.callerUid;

  if (!isSafeFirestoreId(targetUid)) {
    return { statusCode: 400, body: { error: 'Invalid target user ID.' } };
  }

  let activeLink: TrainerLink | null = null;
  if (isTrainerInitiated) {
    if (!params.deps?.repository) {
      const access = await verifyAccess({
        trainerId: params.callerUid,
        clientId: targetUid,
        authHeader: params.authHeader,
      });
      if (!access.allowed) {
        return { statusCode: 403, body: { error: 'Active trainer-client link required.' } };
      }
    }
    activeLink = await repo.getTrainerLink(params.callerUid, targetUid, params.authHeader);
    if (!activeLink || activeLink.status !== 'active') {
      return { statusCode: 403, body: { error: 'Active trainer-client link required.' } };
    }
  }

  const userProfile = (await repo.getUserProfile(targetUid, params.authHeader)) || {
    uid: targetUid,
    goal: 'maintain',
    timezone: req.timezone || 'Asia/Kolkata',
  };
  const resolvedTz = req.timezone || userProfile.timezone || 'Asia/Kolkata';

  const trainerScopeId = isTrainerInitiated ? params.callerUid : undefined;
  const [meals, workouts, progressLogs, checkIns, dietPlans, workoutPlans] = await Promise.all([
    !isTrainerInitiated || activeLink?.shareFood
      ? repo.listMealLogs(targetUid, trainerScopeId, params.authHeader)
      : Promise.resolve([]),
    !isTrainerInitiated || activeLink?.shareWorkouts
      ? repo.listWorkoutSessions(targetUid, trainerScopeId, params.authHeader)
      : Promise.resolve([]),
    !isTrainerInitiated || activeLink?.shareWeight
      ? repo.listProgressLogs(targetUid, trainerScopeId, params.authHeader)
      : Promise.resolve([]),
    !isTrainerInitiated || activeLink?.shareWeight || activeLink?.sharePhotos
      ? repo.listWeeklyCheckIns(targetUid, trainerScopeId, params.authHeader)
      : Promise.resolve([]),
    repo.listDietPlans(targetUid, trainerScopeId, params.authHeader),
    repo.listWorkoutPlans(targetUid, trainerScopeId, params.authHeader),
  ]);

  const activeDietPlan =
    dietPlans.find((d) => !d.isTemplate && d.status === 'active') ||
    dietPlans.find((d) => !d.isTemplate && d.status !== 'archived') ||
    null;
  const activeWorkoutPlan =
    workoutPlans.find((w) => !w.isTemplate && w.status === 'active') ||
    workoutPlans.find((w) => !w.isTemplate && w.status !== 'archived') ||
    null;

  // Trainer-managed client sharing applies even on individual-view context if link exists
  if (!activeLink && userProfile.activeTrainerId) {
    activeLink = await repo.getTrainerLink(userProfile.activeTrainerId, targetUid, params.authHeader).catch(() => null);
  }

  const snapshot = collectWeeklyCoachingSnapshot({
    userId: targetUid,
    profile: userProfile,
    mealLogs: meals,
    workoutSessions: workouts,
    progressLogs,
    weeklyCheckIns: checkIns,
    activeDietPlan,
    activeWorkoutPlan,
    trainerLink: activeLink,
    respectSharingPermissions: isTrainerInitiated,
    timezone: resolvedTz,
    now: params.deps?.now,
    localDateOverride: req.localDate,
    activityScheduleNote: req.activityScheduleNote,
    checkInOverride: req.checkInOverride,
  });

  const summaryId = `${targetUid}_${snapshot.weekKey}`;
  if (!req.forceRegenerate && req.triggerSource === 'scheduled') {
    const existingSummary = await repo.getWeeklySummary(summaryId, params.authHeader);
    if (existingSummary) {
      return {
        statusCode: 200,
        body: {
          summary: existingSummary,
          draftDietPlan: existingSummary.proposedDietPlanId
            ? await repo.getDietPlan(existingSummary.proposedDietPlanId, params.authHeader)
            : null,
          draftWorkoutPlan: existingSummary.proposedWorkoutPlanId
            ? await repo.getWorkoutPlan(existingSummary.proposedWorkoutPlanId, params.authHeader)
            : null,
          idempotentHit: true,
        },
      };
    }
  }

  const evaluated = evaluateWeeklyAdaptation(snapshot);
  let headline = evaluated.headline;
  let summaryText = evaluated.summary;
  let aiModel: string | undefined;
  let promptVersion: string | undefined;

  // Optionally enhance narrative via AI within weekly quota
  if (evaluated.decision !== 'more_data_required' && params.authHeader) {
    const quota = await repo.checkWeeklyAiQuota(
      params.callerUid,
      Boolean(userProfile.isPro),
      params.authHeader
    );
    if (quota.allowed) {
      const prompt = buildWeeklyAdaptivePrompt({
        userId: targetUid,
        goal: String(userProfile.goal || 'maintain'),
        timezone: snapshot.timezone,
        periodStart: snapshot.periodStart,
        periodEnd: snapshot.periodEnd,
        previousPeriodStart: snapshot.previousPeriodStart,
        previousPeriodEnd: snapshot.previousPeriodEnd,
        decision: evaluated.decision,
        dataReliability: snapshot.dataReliability,
        metricsSummary: `Current ${snapshot.periodStart}..${snapshot.periodEnd}: avgKcal=${snapshot.metrics.currentAvgCalories ?? 'n/a'} (prev ${snapshot.metrics.previousAvgCalories ?? 'n/a'}), avgProtein=${snapshot.metrics.currentAvgProtein ?? 'n/a'}g (prev ${snapshot.metrics.previousAvgProtein ?? 'n/a'}g), workouts=${snapshot.metrics.currentWorkoutsCompleted ?? 'hidden'}/${snapshot.metrics.plannedWorkoutsPerWeek} (prev ${snapshot.metrics.previousWorkoutsCompleted ?? 'hidden'}), weight=${snapshot.metrics.currentWeightKg ?? 'n/a'}kg (delta=${snapshot.metrics.weightDeltaKg ?? 'n/a'}kg)`,
        nutritionProposalSummary: `${evaluated.nutritionAdaptation.action}: ${evaluated.nutritionAdaptation.targetKcal} kcal / ${evaluated.nutritionAdaptation.targetProtein}g protein`,
        workoutProposalSummary: `${evaluated.workoutAdaptation.action}: ${evaluated.workoutAdaptation.targetDaysPerWeek}d/wk, deload=${evaluated.workoutAdaptation.deloadRecommended}`,
        missingDataNotices: snapshot.missingDataNotices,
        hiddenScopes: snapshot.metrics.hiddenScopes,
        activityScheduleNote: req.activityScheduleNote,
      });
      try {
        const aiRes = await executeAi({
          task: 'weekly_adaptive_coaching',
          uid: params.callerUid,
          ...(params.callerUid !== targetUid ? { trainerId: params.callerUid } : {}),
          targetUserId: targetUid,
          authHeader: params.authHeader,
          promptVersion: prompt.promptVersion || AI_PROMPT_VERSIONS.weekly_adaptive_coaching,
          enforceWeeklyQuota: false,
          fallbackErrorMessage: 'AI adaptive coaching summary skipped; using deterministic summary.',
          buildRequest: ({ ai, modelName }) =>
            ai.models.generateContent({
              model: modelName,
              contents: prompt.text,
              config: {
                responseMimeType: 'application/json',
                temperature: 0.25,
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    headline: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    nutritionReason: { type: Type.STRING },
                    workoutReason: { type: Type.STRING },
                  },
                  required: ['headline', 'summary'],
                },
              },
            }),
          validateAndTransform: (raw) => {
            const obj = (raw || {}) as Record<string, unknown>;
            const nextHeadline = clampString(obj.headline, 180);
            const nextSummary = clampString(obj.summary, 1800);
            if (!nextHeadline || !nextSummary) {
              return fail('Invalid weekly adaptive coaching summary payload.');
            }
            return ok({
              headline: nextHeadline,
              summary: nextSummary,
              nutritionReason: clampString(obj.nutritionReason, 280),
              workoutReason: clampString(obj.workoutReason, 280),
            });
          },
        });
        headline = aiRes.data.headline;
        summaryText = aiRes.data.summary;
        aiModel = aiRes.usage.model;
        promptVersion = aiRes.usage.promptVersion;
        if (aiRes.data.nutritionReason && evaluated.nutritionAdaptation.recommended) {
          evaluated.nutritionAdaptation.reasons = Array.from(
            new Set([aiRes.data.nutritionReason, ...evaluated.nutritionAdaptation.reasons])
          ).slice(0, 3);
        }
        if (aiRes.data.workoutReason && evaluated.workoutAdaptation.recommended) {
          evaluated.workoutAdaptation.reasons = Array.from(
            new Set([aiRes.data.workoutReason, ...evaluated.workoutAdaptation.reasons])
          ).slice(0, 3);
        }
      } catch {
        // Fallback cleanly to deterministic rationale if Gemini is unavailable or unconfigured
      }
    }
  }

  // Always save proposed plans strictly as status: 'draft' (approvalStatus: 'pending').
  // NEVER overwrite or replace an active workoutPlan or dietPlan without explicit approval!
  let draftDietPlan: DietPlan | null = null;
  let draftWorkoutPlan: WorkoutPlan | null = null;
  let proposedDietPlanId: string | undefined;
  let proposedWorkoutPlanId: string | undefined;

  const planOwnerId = isTrainerInitiated ? params.callerUid : targetUid;
  const planTrainerId = isTrainerInitiated ? params.callerUid : activeLink?.trainerId || '';

  if (evaluated.nutritionAdaptation.recommended) {
    const draftPayload = buildAdaptedDietPlanDraft({
      ownerId: planOwnerId,
      clientId: targetUid,
      trainerId: planTrainerId,
      weeklySummaryId: summaryId,
      weekKey: snapshot.weekKey,
      currentPlan: activeDietPlan,
      nutrition: evaluated.nutritionAdaptation,
      profile: userProfile,
    });
    proposedDietPlanId = await repo.saveDietPlan(draftPayload, undefined, params.authHeader);
    draftDietPlan = { id: proposedDietPlanId, ...draftPayload };

    await repo.createPlanRevision(
      {
        userId: targetUid,
        ...(planTrainerId ? { trainerId: planTrainerId } : {}),
        planType: 'diet',
        planId: proposedDietPlanId,
        ...(activeDietPlan?.id ? { previousPlanId: activeDietPlan.id } : {}),
        weeklySummaryId: summaryId,
        version: draftPayload.versionMeta?.version || 2,
        action: 'proposed',
        actorId: params.callerUid,
        actorRole: isTrainerInitiated ? 'trainer' : 'system',
        summary: `Proposed adaptive diet draft (${draftPayload.targetKcal} kcal / ${draftPayload.targetProtein}g protein). Pending approval.`,
        changes: evaluated.nutritionAdaptation.reasons.slice(0, 5),
      },
      params.authHeader
    );
  }

  if (evaluated.workoutAdaptation.recommended) {
    const draftPayload = buildAdaptedWorkoutPlanDraft({
      ownerId: planOwnerId,
      clientId: targetUid,
      trainerId: planTrainerId,
      weeklySummaryId: summaryId,
      weekKey: snapshot.weekKey,
      currentPlan: activeWorkoutPlan,
      workout: evaluated.workoutAdaptation,
      profile: userProfile,
    });
    proposedWorkoutPlanId = await repo.saveWorkoutPlan(draftPayload, undefined, params.authHeader);
    draftWorkoutPlan = { id: proposedWorkoutPlanId, ...draftPayload };

    await repo.createPlanRevision(
      {
        userId: targetUid,
        ...(planTrainerId ? { trainerId: planTrainerId } : {}),
        planType: 'workout',
        planId: proposedWorkoutPlanId,
        ...(activeWorkoutPlan?.id ? { previousPlanId: activeWorkoutPlan.id } : {}),
        weeklySummaryId: summaryId,
        version: draftPayload.versionMeta?.version || 2,
        action: 'proposed',
        actorId: params.callerUid,
        actorRole: isTrainerInitiated ? 'trainer' : 'system',
        summary: `Proposed adaptive workout draft (${evaluated.workoutAdaptation.action.replace(/_/g, ' ')}). Pending approval.`,
        changes: evaluated.workoutAdaptation.reasons.slice(0, 5),
      },
      params.authHeader
    );
  }

  const summaryRecord: WeeklySummaryRecord = {
    id: summaryId,
    userId: targetUid,
    ...(activeLink?.trainerId ? { trainerId: activeLink.trainerId } : isTrainerInitiated ? { trainerId: params.callerUid } : {}),
    sharedWithTrainer: Boolean(activeLink || isTrainerInitiated),
    weekKey: snapshot.weekKey,
    periodStart: snapshot.periodStart,
    periodEnd: snapshot.periodEnd,
    previousPeriodStart: snapshot.previousPeriodStart,
    previousPeriodEnd: snapshot.previousPeriodEnd,
    timezone: snapshot.timezone,
    decision: evaluated.decision,
    approvalStatus: evaluated.approvalStatus,
    triggerSource: req.triggerSource || 'manual',
    headline: clampString(headline, 200),
    summary: clampString(summaryText, 2000),
    metrics: snapshot.metrics,
    nutritionAdaptation: evaluated.nutritionAdaptation,
    workoutAdaptation: evaluated.workoutAdaptation,
    ...(proposedDietPlanId ? { proposedDietPlanId } : {}),
    ...(proposedWorkoutPlanId ? { proposedWorkoutPlanId } : {}),
    ...(activeDietPlan?.id ? { previousDietPlanId: activeDietPlan.id } : {}),
    ...(activeWorkoutPlan?.id ? { previousWorkoutPlanId: activeWorkoutPlan.id } : {}),
    dataReliability: snapshot.dataReliability,
    incompleteLoggingDays: snapshot.incompleteLoggingDays,
    missingDataNotices: snapshot.missingDataNotices,
    warnings: evaluated.warnings,
    ...(aiModel ? { aiModel } : {}),
    ...(promptVersion ? { promptVersion } : {}),
  };

  await repo.saveWeeklySummary(summaryRecord, params.authHeader);

  if (!isTrainerInitiated && (proposedDietPlanId || proposedWorkoutPlanId)) {
    await repo.sendNotification(
      {
        userId: targetUid,
        senderId: targetUid,
        category: 'plans',
        title: 'Weekly Adaptive Review Ready',
        body: clampString(summaryRecord.headline, 280),
        targetView: 'client_progress',
        relatedId: summaryId,
      },
      params.authHeader
    );
  }

  return {
    statusCode: 200,
    body: {
      summary: summaryRecord,
      draftDietPlan,
      draftWorkoutPlan,
      idempotentHit: false,
    },
  };
}

export async function decideWeeklyAdaptiveCoaching(params: {
  callerUid: string;
  authHeader?: string;
  body: unknown;
  deps?: WeeklyAdaptiveServiceDeps;
}): Promise<DecideWeeklyCoachingResult> {
  const parsed = validateWeeklyCoachingDecideRequest(params.body);
  if (!parsed.ok) {
    return { statusCode: 400, body: { error: parsed.error } };
  }

  const repo = params.deps?.repository || createRestWeeklyAdaptiveRepository();
  const verifyAccess = params.deps?.verifyAccess || verifyTrainerClientRelationship;
  const req = parsed.data;
  const summary = await repo.getWeeklySummary(req.summaryId, params.authHeader);
  if (!summary) {
    return { statusCode: 404, body: { error: 'Weekly adaptive summary not found.' } };
  }

  const isOwner = summary.userId === params.callerUid;
  const isTrainer = Boolean(summary.trainerId && summary.trainerId === params.callerUid);
  if (!isOwner && !isTrainer) {
    return { statusCode: 403, body: { error: 'Not authorized to decide on this weekly summary.' } };
  }

  if (isTrainer && !params.deps?.repository) {
    const access = await verifyAccess({
      trainerId: params.callerUid,
      clientId: summary.userId,
      authHeader: params.authHeader,
    });
    if (!access.allowed) {
      return { statusCode: 403, body: { error: 'Active trainer-client link required.' } };
    }
  }

  const nowIso = (params.deps?.now || new Date()).toISOString();
  const actorRole: 'client' | 'trainer' = isTrainer ? 'trainer' : 'client';

  const proposedDiet = summary.proposedDietPlanId
    ? await repo.getDietPlan(summary.proposedDietPlanId, params.authHeader)
    : null;
  const proposedWorkout = summary.proposedWorkoutPlanId
    ? await repo.getWorkoutPlan(summary.proposedWorkoutPlanId, params.authHeader)
    : null;

  // Trainer-managed client protection: if trainer created/owns the draft proposal, trainer reviews & publishes it
  if (
    isOwner &&
    !isTrainer &&
    summary.trainerId &&
    ((proposedDiet && proposedDiet.ownerId === summary.trainerId) ||
      (proposedWorkout && proposedWorkout.ownerId === summary.trainerId))
  ) {
    return {
      statusCode: 403,
      body: {
        error: 'Your trainer reviews and publishes adaptive updates for trainer-managed plans.',
      },
    };
  }

  if (req.action === 'reject') {
    const rejectionReason = clampString(req.rejectionReason || 'Kept existing active plan.', 280);
    if (proposedDiet) {
      await repo.saveDietPlan(
        {
          ...proposedDiet,
          status: 'draft',
          versionMeta: {
            ...(proposedDiet.versionMeta || { version: 2, source: 'weekly_adaptive', approvalStatus: 'rejected' }),
            approvalStatus: 'rejected',
            rejectedBy: params.callerUid,
            rejectedAt: nowIso,
            rejectionReason,
            weeklySummaryId: summary.id,
          },
        },
        proposedDiet.id,
        params.authHeader
      );
      await repo.createPlanRevision(
        {
          userId: summary.userId,
          ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
          planType: 'diet',
          planId: proposedDiet.id,
          ...(summary.previousDietPlanId ? { previousPlanId: summary.previousDietPlanId } : {}),
          weeklySummaryId: summary.id,
          version: proposedDiet.versionMeta?.version || 2,
          action: 'rejected',
          actorId: params.callerUid,
          actorRole,
          summary: `Rejected diet adaptation: ${rejectionReason}`,
          changes: [rejectionReason],
        },
        params.authHeader
      );
    }

    if (proposedWorkout) {
      await repo.saveWorkoutPlan(
        {
          ...proposedWorkout,
          status: 'draft',
          versionMeta: {
            ...(proposedWorkout.versionMeta || { version: 2, source: 'weekly_adaptive', approvalStatus: 'rejected' }),
            approvalStatus: 'rejected',
            rejectedBy: params.callerUid,
            rejectedAt: nowIso,
            rejectionReason,
            weeklySummaryId: summary.id,
          },
        },
        proposedWorkout.id,
        params.authHeader
      );
      await repo.createPlanRevision(
        {
          userId: summary.userId,
          ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
          planType: 'workout',
          planId: proposedWorkout.id,
          ...(summary.previousWorkoutPlanId ? { previousPlanId: summary.previousWorkoutPlanId } : {}),
          weeklySummaryId: summary.id,
          version: proposedWorkout.versionMeta?.version || 2,
          action: 'rejected',
          actorId: params.callerUid,
          actorRole,
          summary: `Rejected workout adaptation: ${rejectionReason}`,
          changes: [rejectionReason],
        },
        params.authHeader
      );
    }

    const updatedSummary: WeeklySummaryRecord = {
      ...summary,
      approvalStatus: 'rejected',
      reviewedBy: params.callerUid,
      reviewedAt: nowIso,
      rejectionReason,
    };
    await repo.saveWeeklySummary(updatedSummary, params.authHeader);

    return {
      statusCode: 200,
      body: {
        summary: updatedSummary,
        activatedDietPlan: null,
        activatedWorkoutPlan: null,
      },
    };
  }

  // Accept or Edit & Approve
  const userProfile = (await repo.getUserProfile(summary.userId, params.authHeader)) || {};
  const safety = computeUserCalorieFloor(userProfile);
  const actionType = req.action === 'edit' ? 'edited_and_approved' : 'approved';
  const edits = req.edits || {};

  let activatedDietPlan: DietPlan | null = null;
  let activatedWorkoutPlan: WorkoutPlan | null = null;

  if (proposedDiet && edits.applyDiet !== false) {
    // Archive existing active diet plan cleanly before activating the new version
    if (summary.previousDietPlanId && summary.previousDietPlanId !== proposedDiet.id) {
      const prevDiet = await repo.getDietPlan(summary.previousDietPlanId, params.authHeader);
      if (
        prevDiet &&
        prevDiet.status === 'active' &&
        (!isTrainer || prevDiet.ownerId === params.callerUid || prevDiet.trainerId === params.callerUid)
      ) {
        await repo.saveDietPlan({ ...prevDiet, status: 'archived' }, prevDiet.id, params.authHeader);
        await repo.createPlanRevision(
          {
            userId: summary.userId,
            ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
            planType: 'diet',
            planId: prevDiet.id,
            weeklySummaryId: summary.id,
            version: prevDiet.versionMeta?.version || 1,
            action: 'archived',
            actorId: params.callerUid,
            actorRole,
            summary: `Archived previous diet plan prior to activating ${proposedDiet.title}.`,
            changes: ['Status set to archived'],
          },
          params.authHeader
        );
      }
    }

    const nextKcal = Math.max(
      safety.floor,
      edits.targetKcal !== undefined ? Math.round(edits.targetKcal) : proposedDiet.targetKcal
    );
    const nextProtein =
      edits.targetProtein !== undefined
        ? Math.round(edits.targetProtein)
        : Math.round(proposedDiet.targetProtein ?? summary.nutritionAdaptation.targetProtein);
    const nextCarbs =
      edits.targetCarbs !== undefined
        ? Math.round(edits.targetCarbs)
        : Math.round(proposedDiet.targetCarbs ?? summary.nutritionAdaptation.targetCarbs);
    const nextFat =
      edits.targetFat !== undefined
        ? Math.round(edits.targetFat)
        : Math.round(proposedDiet.targetFat ?? summary.nutritionAdaptation.targetFat);
    const nextFiberG =
      edits.targetFiberG !== undefined
        ? Math.round(edits.targetFiberG)
        : Math.round(proposedDiet.targetFiberG ?? summary.nutritionAdaptation.targetFiberG ?? 28);

    const updatedDietPayload: Omit<DietPlan, 'id'> = {
      ...proposedDiet,
      title: edits.dietTitle ? clampString(edits.dietTitle, 140) : proposedDiet.title,
      targetKcal: nextKcal,
      targetProtein: nextProtein,
      targetCarbs: nextCarbs,
      targetFat: nextFat,
      targetFiberG: nextFiberG,
      days: edits.dietDays?.length ? edits.dietDays : proposedDiet.days,
      status: 'active',
      startDate: summary.weekKey,
      versionMeta: {
        ...(proposedDiet.versionMeta || { version: 2, source: 'weekly_adaptive', approvalStatus: 'approved' }),
        approvalStatus: 'approved',
        approvedBy: params.callerUid,
        approvedAt: nowIso,
        weeklySummaryId: summary.id,
        changeSummary:
          edits.coachNote ||
          proposedDiet.versionMeta?.changeSummary ||
          `Approved ${nextKcal} kcal / ${nextProtein}g protein target`,
      },
    };
    await repo.saveDietPlan(updatedDietPayload, proposedDiet.id, params.authHeader);
    activatedDietPlan = { id: proposedDiet.id, ...updatedDietPayload };

    if (!isTrainer) {
      await repo.updateUserMacros(
        summary.userId,
        {
          calorieTarget: nextKcal,
          proteinTarget: nextProtein,
          carbsTarget: nextCarbs,
          fatTarget: nextFat,
          fiberTargetG: nextFiberG,
        },
        params.authHeader
      );
    }

    await repo.createPlanRevision(
      {
        userId: summary.userId,
        ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
        planType: 'diet',
        planId: proposedDiet.id,
        ...(summary.previousDietPlanId ? { previousPlanId: summary.previousDietPlanId } : {}),
        weeklySummaryId: summary.id,
        version: updatedDietPayload.versionMeta?.version || 2,
        action: actionType,
        actorId: params.callerUid,
        actorRole,
        summary: `${actionType === 'edited_and_approved' ? 'Edited & published' : 'Published'} diet plan (${nextKcal} kcal, ${nextProtein}g protein).`,
        changes: [
          `Calories: ${nextKcal} kcal (floor ${safety.floor} kcal)`,
          `Protein: ${nextProtein}g`,
        ],
      },
      params.authHeader
    );
  }

  if (proposedWorkout && edits.applyWorkout !== false) {
    if (summary.previousWorkoutPlanId && summary.previousWorkoutPlanId !== proposedWorkout.id) {
      const prevWp = await repo.getWorkoutPlan(summary.previousWorkoutPlanId, params.authHeader);
      if (
        prevWp &&
        prevWp.status === 'active' &&
        (!isTrainer || prevWp.ownerId === params.callerUid || prevWp.trainerId === params.callerUid)
      ) {
        await repo.saveWorkoutPlan({ ...prevWp, status: 'archived' }, prevWp.id, params.authHeader);
        await repo.createPlanRevision(
          {
            userId: summary.userId,
            ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
            planType: 'workout',
            planId: prevWp.id,
            weeklySummaryId: summary.id,
            version: prevWp.versionMeta?.version || 1,
            action: 'archived',
            actorId: params.callerUid,
            actorRole,
            summary: `Archived previous workout plan prior to activating ${proposedWorkout.title}.`,
            changes: ['Status set to archived'],
          },
          params.authHeader
        );
      }
    }

    const baseDays = edits.workoutDays?.length ? edits.workoutDays : proposedWorkout.days;
    const adjustedDays =
      edits.daysPerWeek && edits.daysPerWeek < baseDays.length
        ? baseDays.slice(0, clampInt(edits.daysPerWeek, 1, 7, baseDays.length))
        : baseDays;

    const updatedWpPayload: Omit<WorkoutPlan, 'id'> = {
      ...proposedWorkout,
      title: edits.workoutTitle ? clampString(edits.workoutTitle, 140) : proposedWorkout.title,
      days: edits.durationMin
        ? adjustedDays.map((d) => ({ ...d, durationMin: clampInt(edits.durationMin, 15, 180, d.durationMin) }))
        : adjustedDays,
      status: 'active',
      startDate: summary.weekKey,
      versionMeta: {
        ...(proposedWorkout.versionMeta || { version: 2, source: 'weekly_adaptive', approvalStatus: 'approved' }),
        approvalStatus: 'approved',
        approvedBy: params.callerUid,
        approvedAt: nowIso,
        weeklySummaryId: summary.id,
        changeSummary:
          edits.coachNote ||
          proposedWorkout.versionMeta?.changeSummary ||
          'Approved weekly adaptive workout plan',
      },
    };
    await repo.saveWorkoutPlan(updatedWpPayload, proposedWorkout.id, params.authHeader);
    activatedWorkoutPlan = { id: proposedWorkout.id, ...updatedWpPayload };

    await repo.createPlanRevision(
      {
        userId: summary.userId,
        ...(summary.trainerId ? { trainerId: summary.trainerId } : {}),
        planType: 'workout',
        planId: proposedWorkout.id,
        ...(summary.previousWorkoutPlanId ? { previousPlanId: summary.previousWorkoutPlanId } : {}),
        weeklySummaryId: summary.id,
        version: updatedWpPayload.versionMeta?.version || 2,
        action: actionType,
        actorId: params.callerUid,
        actorRole,
        summary: `${actionType === 'edited_and_approved' ? 'Edited & published' : 'Published'} workout plan (${updatedWpPayload.days.length} days/wk).`,
        changes: [
          `Schedule: ${updatedWpPayload.days.length} days/wk`,
          `Action: ${summary.workoutAdaptation.action.replace(/_/g, ' ')}`,
        ],
      },
      params.authHeader
    );
  }

  const nextSummary: WeeklySummaryRecord = {
    ...summary,
    approvalStatus: actionType,
    reviewedBy: params.callerUid,
    reviewedAt: nowIso,
    ...(activatedDietPlan
      ? {
          nutritionAdaptation: {
            ...summary.nutritionAdaptation,
            targetKcal: activatedDietPlan.targetKcal,
            targetProtein: activatedDietPlan.targetProtein ?? summary.nutritionAdaptation.targetProtein,
            targetCarbs: activatedDietPlan.targetCarbs ?? summary.nutritionAdaptation.targetCarbs,
            targetFat: activatedDietPlan.targetFat ?? summary.nutritionAdaptation.targetFat,
            targetFiberG: activatedDietPlan.targetFiberG ?? summary.nutritionAdaptation.targetFiberG,
          },
        }
      : {}),
  };
  await repo.saveWeeklySummary(nextSummary, params.authHeader);

  if (isTrainer && (activatedDietPlan || activatedWorkoutPlan)) {
    await repo.sendNotification(
      {
        userId: summary.userId,
        senderId: params.callerUid,
        category: 'plans',
        title: 'Trainer published your weekly plan update',
        body: clampString(
          [
            activatedDietPlan ? `Diet: ${activatedDietPlan.targetKcal} kcal` : '',
            activatedWorkoutPlan ? `Workout: ${activatedWorkoutPlan.title}` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Your coach reviewed and published updates from your weekly check.',
          280
        ),
        targetView: activatedDietPlan ? 'client_coach_meals' : 'client_workout',
        relatedId: summary.id,
      },
      params.authHeader
    );
  }

  return {
    statusCode: 200,
    body: {
      summary: nextSummary,
      activatedDietPlan,
      activatedWorkoutPlan,
    },
  };
}
