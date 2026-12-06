import type {
  ActivityLevel,
  AiAssistantContextSummary,
  AiAssistantDraft,
  AiAssistantDraftStatus,
  AiAssistantDraftType,
  AiAssistantTopicFocus,
  AiDetectedFoodItem,
  AiGeneratedWorkoutPlan,
  AiImportedPlanDraft,
  BiologicalSex,
  DietMealSlotItem,
  DietPlan,
  DietPlanDay,
  ExerciseDef,
  ExerciseDifficulty,
  FitnessGoal,
  PlanApprovalRecord,
  PlanApprovalStatus,
  PlanExercise,
  PlanVersionMetadata,
  ProgressRate,
  SessionExerciseLog,
  TrainerLink,
  TrainerLinkStatus,
  TrainingType,
  UserProfile,
  WeeklyAiSummaryResult,
  WorkoutPlan,
  WorkoutPlanDay,
  WorkoutProgressContextPayload,
  WorkoutSession,
} from '../../types/calotrix.ts';
import {
  clampInt,
  clampNumber,
  clampString,
  fail,
  isIsoDateString,
  isPlainObject,
  isSafeFirestoreId,
  ok,
  validateOneOf,
  type ValidationIssue,
  type ValidationResult,
} from './validation.ts';

export const CONTRACT_GOALS = [
  'lose_fat',
  'build_muscle',
  'maintain',
  'recomposition',
  'stay_fit',
  'eat_better',
] as const;

export const CONTRACT_PROGRESS_RATES = ['conservative', 'moderate', 'steady'] as const;

export const CONTRACT_ACTIVITY_LEVELS = [
  'sedentary',
  'lightly_active',
  'moderately_active',
  'very_active',
  'extremely_active',
] as const;

export const CONTRACT_TRAINING_TYPES = [
  'strength',
  'cardio',
  'mixed',
  'sports',
  'yoga',
  'other',
] as const;

export const CONTRACT_SEX_VALUES = ['male', 'female', 'other'] as const;
export const CONTRACT_DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced'] as const;
export const CONTRACT_PLAN_STATUSES = ['active', 'draft', 'archived'] as const;
export const CONTRACT_PLAN_APPROVAL_STATUSES = [
  'pending',
  'approved',
  'needs_revision',
  'auto_applied',
] as const;

export type { PlanApprovalStatus, PlanVersionMetadata, PlanApprovalRecord };
export type ShareScope = 'food' | 'workouts' | 'weight' | 'photos';

export function validatePlanVersionMetadata(raw: unknown): ValidationResult<PlanVersionMetadata> {
  if (!isPlainObject(raw)) {
    return fail('Plan version metadata must be an object.');
  }
  const version = clampInt(raw.version, 1, 10_000, 1);
  const source =
    validateOneOf(
      raw.source,
      ['ai_coach', 'trainer', 'client_custom', 'imported'] as const,
      'client_custom'
    ) || 'client_custom';
  const approvalStatus =
    validateOneOf(raw.approvalStatus, CONTRACT_PLAN_APPROVAL_STATUSES, 'auto_applied') ||
    'auto_applied';
  const parentPlanId = isSafeFirestoreId(raw.parentPlanId) ? raw.parentPlanId : undefined;
  const approvedBy = isSafeFirestoreId(raw.approvedBy) ? raw.approvedBy : undefined;
  const approvedAt = typeof raw.approvedAt === 'string' ? clampString(raw.approvedAt, 64) : undefined;
  const changeSummary =
    typeof raw.changeSummary === 'string' ? clampString(raw.changeSummary, 400) : undefined;

  return ok({
    version,
    source,
    approvalStatus,
    ...(parentPlanId ? { parentPlanId } : {}),
    ...(approvedBy ? { approvedBy } : {}),
    ...(approvedAt ? { approvedAt } : {}),
    ...(changeSummary ? { changeSummary } : {}),
  });
}

// 2. User Fitness Profile Contract
export interface UserFitnessProfileContract {
  uid?: string;
  isPro: boolean;
  sex: BiologicalSex;
  birthYear: number | null;
  calorieTarget: number | null;
  timezone: string;
  goal?: FitnessGoal;
  progressRate?: ProgressRate;
  activityLevel?: ActivityLevel;
  trainingType?: TrainingType;
  trainingDaysPerWeek?: number | null;
  workoutDurationMin?: number | null;
  weightKg?: number | null;
  heightCm?: number | null;
  bodyFatPct?: number | null;
  trainingPlace?: string;
  injuries?: string;
}

export function validateUserFitnessProfile(
  raw: unknown
): ValidationResult<UserFitnessProfileContract> {
  if (!isPlainObject(raw)) {
    return fail('User fitness profile must be an object.');
  }

  const sex = validateOneOf(raw.sex, CONTRACT_SEX_VALUES, 'other') || 'other';
  const goal = validateOneOf(raw.goal, CONTRACT_GOALS);
  const progressRate = validateOneOf(raw.progressRate, CONTRACT_PROGRESS_RATES);
  const activityLevel = validateOneOf(raw.activityLevel, CONTRACT_ACTIVITY_LEVELS);
  const trainingType = validateOneOf(raw.trainingType, CONTRACT_TRAINING_TYPES);

  const birthYearRaw = Number(raw.birthYear);
  const birthYear =
    Number.isFinite(birthYearRaw) && birthYearRaw >= 1920 && birthYearRaw <= 2020
      ? Math.round(birthYearRaw)
      : null;

  const calorieRaw = Number(raw.calorieTarget);
  const calorieTarget =
    Number.isFinite(calorieRaw) && calorieRaw >= 500 && calorieRaw <= 12000
      ? Math.round(calorieRaw)
      : null;

  return ok({
    ...(isSafeFirestoreId(raw.uid) ? { uid: raw.uid } : {}),
    isPro: raw.isPro === true,
    sex,
    birthYear,
    calorieTarget,
    timezone: clampString(raw.timezone, 64, 'Asia/Kolkata') || 'Asia/Kolkata',
    ...(goal ? { goal } : {}),
    ...(progressRate ? { progressRate } : {}),
    ...(activityLevel ? { activityLevel } : {}),
    ...(trainingType ? { trainingType } : {}),
    trainingDaysPerWeek:
      raw.trainingDaysPerWeek !== undefined && raw.trainingDaysPerWeek !== null
        ? clampInt(raw.trainingDaysPerWeek, 1, 7, 4)
        : null,
    workoutDurationMin:
      raw.workoutDurationMin !== undefined && raw.workoutDurationMin !== null
        ? clampInt(raw.workoutDurationMin, 15, 240, 45)
        : null,
    weightKg:
      raw.weightKg !== undefined && raw.weightKg !== null
        ? clampNumber(raw.weightKg, 25, 300, 70, 1)
        : null,
    heightCm:
      raw.heightCm !== undefined && raw.heightCm !== null
        ? clampInt(raw.heightCm, 100, 250, 170)
        : null,
    bodyFatPct:
      raw.bodyFatPct !== undefined && raw.bodyFatPct !== null
        ? clampNumber(raw.bodyFatPct, 3, 70, 20, 1)
        : null,
    trainingPlace: clampString(raw.trainingPlace, 60),
    injuries: clampString(raw.injuries, 300),
  });
}

// 3. Exercise Definition Contract
export type ExerciseDefContract = ExerciseDef;

export function validateExerciseDef(raw: unknown): ValidationResult<ExerciseDefContract> {
  if (!isPlainObject(raw)) return fail('Exercise definition must be an object.');
  const name = clampString(raw.name, 140);
  if (!name) return fail('Exercise name is required.', [{ path: 'name', message: 'Required' }]);
  const muscleGroup = clampString(raw.muscleGroup, 40, 'Full Body') || 'Full Body';
  const difficulty: ExerciseDifficulty =
    validateOneOf(raw.difficulty, CONTRACT_DIFFICULTIES, 'Intermediate') || 'Intermediate';

  const targetMuscles = Array.isArray(raw.targetMuscles)
    ? raw.targetMuscles
        .slice(0, 10)
        .map((m) => clampString(m, 60))
        .filter(Boolean)
    : [];

  return ok({
    id: isSafeFirestoreId(raw.id) ? raw.id : `ex-${Date.now()}`,
    ...(isSafeFirestoreId(raw.ownerId) || raw.ownerId === 'system'
      ? { ownerId: String(raw.ownerId) }
      : {}),
    name,
    muscleGroup,
    targetMuscles: targetMuscles.length > 0 ? targetMuscles : [muscleGroup],
    difficulty,
    secondaryMuscles: clampString(raw.secondaryMuscles, 120),
    equipment: clampString(raw.equipment, 80, 'Bodyweight') || 'Bodyweight',
    instructions: Array.isArray(raw.instructions)
      ? raw.instructions.slice(0, 20).map((s) => clampString(s, 400)).filter(Boolean)
      : [],
    commonMistakes: Array.isArray(raw.commonMistakes)
      ? raw.commonMistakes.slice(0, 15).map((s) => clampString(s, 300)).filter(Boolean)
      : [],
    ...(typeof raw.clipId === 'string' && raw.clipId.trim()
      ? { clipId: clampString(raw.clipId, 80) }
      : {}),
    ...(typeof raw.trainerVideoUrl === 'string' && raw.trainerVideoUrl.trim()
      ? { trainerVideoUrl: clampString(raw.trainerVideoUrl, 500) }
      : {}),
  });
}

// 4. Nutrition Plan Contract
export type DietPlanContract = Omit<DietPlan, 'id'> & {
  id?: string;
  versionMeta?: PlanVersionMetadata;
};

export function validateDietPlan(raw: unknown): ValidationResult<DietPlanContract> {
  if (!isPlainObject(raw)) return fail('Diet plan must be an object.');
  const title = clampString(raw.title, 140);
  if (!title) return fail('Diet plan title is required.', [{ path: 'title', message: 'Required' }]);

  const rawDays = Array.isArray(raw.days) ? raw.days.slice(0, 14) : [];
  const days: DietPlanDay[] = rawDays.map((dayRaw, idx) => {
    const d = isPlainObject(dayRaw) ? dayRaw : {};
    const mealsRaw = Array.isArray(d.meals) ? d.meals.slice(0, 12) : [];
    const meals: DietMealSlotItem[] = mealsRaw.map((mRaw) => {
      const m = isPlainObject(mRaw) ? mRaw : {};
      return {
        slot: clampString(m.slot, 40, 'meal') || 'meal',
        ...(typeof m.slotLabel === 'string' && m.slotLabel.trim()
          ? { slotLabel: clampString(m.slotLabel, 50) }
          : {}),
        timeLabel: clampString(m.timeLabel, 20, '12:00 pm') || '12:00 pm',
        summary: clampString(m.summary, 300, 'Balanced meal') || 'Balanced meal',
        calories: clampInt(m.calories, 0, 5000, 400),
        protein: clampNumber(m.protein, 0, 400, 25, 1),
        carbs: clampNumber(m.carbs, 0, 600, 40, 1),
        fat: clampNumber(m.fat, 0, 250, 12, 1),
        ...(Array.isArray(m.alternatives)
          ? { alternatives: m.alternatives.slice(0, 8).map((a) => clampString(a, 180)).filter(Boolean) }
          : {}),
        ...(typeof m.coachNote === 'string' && m.coachNote.trim()
          ? { coachNote: clampString(m.coachNote, 300) }
          : {}),
      };
    });

    return {
      dayIndex: clampInt(d.dayIndex, 0, 13, idx),
      label: clampString(d.label, 60, `Day ${idx + 1}`) || `Day ${idx + 1}`,
      meals,
    };
  });

  const versionRes = isPlainObject(raw.versionMeta)
    ? validatePlanVersionMetadata(raw.versionMeta)
    : null;

  return ok({
    ...(isSafeFirestoreId(raw.id) ? { id: raw.id } : {}),
    ownerId: isSafeFirestoreId(raw.ownerId) ? raw.ownerId : 'system',
    ...(isSafeFirestoreId(raw.trainerId) ? { trainerId: raw.trainerId } : {}),
    ...(isSafeFirestoreId(raw.clientId) ? { clientId: raw.clientId } : {}),
    title,
    targetKcal: clampInt(raw.targetKcal, 800, 8000, 2000),
    ...(raw.targetProtein !== undefined ? { targetProtein: clampInt(raw.targetProtein, 20, 500, 140) } : {}),
    ...(raw.targetCarbs !== undefined ? { targetCarbs: clampInt(raw.targetCarbs, 0, 900, 220) } : {}),
    ...(raw.targetFat !== undefined ? { targetFat: clampInt(raw.targetFat, 15, 300, 65) } : {}),
    ...(typeof raw.isVegetarian === 'boolean' ? { isVegetarian: raw.isVegetarian } : {}),
    ...(typeof raw.folder === 'string' ? { folder: clampString(raw.folder, 60) } : {}),
    ...(isIsoDateString(raw.startDate) ? { startDate: raw.startDate } : {}),
    isTemplate: Boolean(raw.isTemplate),
    status: validateOneOf(raw.status, CONTRACT_PLAN_STATUSES, 'active') || 'active',
    days,
    ...(versionRes?.ok ? { versionMeta: versionRes.data } : {}),
  });
}

// 5. Workout Plan & Generation Request Contracts
export type WorkoutPlanContract = Omit<WorkoutPlan, 'id'> & {
  id?: string;
  versionMeta?: PlanVersionMetadata;
};

export interface GenerateWorkoutPlanRequestContract {
  goal?: FitnessGoal;
  progressRate?: ProgressRate;
  activityLevel?: ActivityLevel;
  trainingType?: TrainingType;
  trainingDaysPerWeek?: number;
  workoutDurationMin?: number;
  weightKg?: number;
  heightCm?: number;
  bodyFatPct?: number;
  trainingPlace?: string;
  injuries?: string;
  experienceLevel?: ExerciseDifficulty;
  progressContext?: Partial<WorkoutProgressContextPayload>;
}

export function validateGenerateWorkoutPlanRequest(
  raw: unknown
): ValidationResult<GenerateWorkoutPlanRequestContract> {
  if (!isPlainObject(raw)) {
    return ok({});
  }
  const goal = validateOneOf(raw.goal, CONTRACT_GOALS);
  const progressRate = validateOneOf(raw.progressRate, CONTRACT_PROGRESS_RATES);
  const activityLevel = validateOneOf(raw.activityLevel, CONTRACT_ACTIVITY_LEVELS);
  const trainingType = validateOneOf(raw.trainingType, CONTRACT_TRAINING_TYPES);
  const experienceLevel = validateOneOf(raw.experienceLevel, CONTRACT_DIFFICULTIES);

  const rawProg = isPlainObject(raw.progressContext) ? raw.progressContext : undefined;
  const checkMode =
    rawProg?.checkMode === 'sunday_check'
      ? 'sunday_check'
      : rawProg?.checkMode === 'manual_refresh'
        ? 'manual_refresh'
        : rawProg?.checkMode === 'initial'
          ? 'initial'
          : undefined;

  return ok({
    ...(goal ? { goal } : {}),
    ...(progressRate ? { progressRate } : {}),
    ...(activityLevel ? { activityLevel } : {}),
    ...(trainingType ? { trainingType } : {}),
    ...(raw.trainingDaysPerWeek !== undefined
      ? { trainingDaysPerWeek: clampInt(raw.trainingDaysPerWeek, 1, 7, 4) }
      : {}),
    ...(raw.workoutDurationMin !== undefined
      ? { workoutDurationMin: clampInt(raw.workoutDurationMin, 20, 120, 45) }
      : {}),
    ...(raw.weightKg !== undefined ? { weightKg: clampInt(raw.weightKg, 35, 250, 70) } : {}),
    ...(raw.heightCm !== undefined ? { heightCm: clampInt(raw.heightCm, 120, 240, 170) } : {}),
    ...(raw.bodyFatPct !== undefined ? { bodyFatPct: clampNumber(raw.bodyFatPct, 4, 65, 20, 1) } : {}),
    ...(typeof raw.trainingPlace === 'string' && raw.trainingPlace.trim()
      ? { trainingPlace: clampString(raw.trainingPlace, 60) }
      : {}),
    ...(typeof raw.injuries === 'string' && raw.injuries.trim()
      ? { injuries: clampString(raw.injuries, 300) }
      : {}),
    ...(experienceLevel ? { experienceLevel } : {}),
    ...(rawProg
      ? {
          progressContext: {
            weekNumber: clampInt(rawProg.weekNumber, 1, 520, 1),
            ...(checkMode ? { checkMode } : {}),
            sessionsLast7Days: clampInt(rawProg.sessionsLast7Days, 0, 28, 0),
            sessionsLast14Days: clampInt(rawProg.sessionsLast14Days, 0, 56, 0),
            totalVolumeLast7DaysKg: clampInt(rawProg.totalVolumeLast7DaysKg, 0, 1_000_000, 0),
            avgDurationMin: clampInt(rawProg.avgDurationMin, 15, 180, 45),
            recentExerciseHighlights: Array.isArray(rawProg.recentExerciseHighlights)
              ? rawProg.recentExerciseHighlights.slice(0, 8).map((s) => clampString(s, 80)).filter(Boolean)
              : [],
            ...(typeof rawProg.latestWeightKg === 'number' && Number.isFinite(rawProg.latestWeightKg)
              ? { latestWeightKg: clampNumber(rawProg.latestWeightKg, 35, 250, 70, 1) }
              : {}),
            ...(typeof rawProg.weightChangeKg === 'number' && Number.isFinite(rawProg.weightChangeKg)
              ? { weightChangeKg: clampNumber(rawProg.weightChangeKg, -30, 30, 0, 1) }
              : {}),
            ...(isPlainObject(rawProg.latestCheckIn)
              ? {
                  latestCheckIn: {
                    weekNumber: clampInt(rawProg.latestCheckIn.weekNumber, 1, 520, 1),
                    energyLevel: clampInt(rawProg.latestCheckIn.energyLevel, 1, 10, 7),
                    mood: clampString(rawProg.latestCheckIn.mood, 40, 'Steady') || 'Steady',
                    ...(typeof rawProg.latestCheckIn.note === 'string' && rawProg.latestCheckIn.note.trim()
                      ? { note: clampString(rawProg.latestCheckIn.note, 200) }
                      : {}),
                  },
                }
              : {}),
            ...(typeof rawProg.avgCalories7d === 'number' && Number.isFinite(rawProg.avgCalories7d)
              ? { avgCalories7d: clampInt(rawProg.avgCalories7d, 0, 10000, 2000) }
              : {}),
            ...(typeof rawProg.avgProtein7d === 'number' && Number.isFinite(rawProg.avgProtein7d)
              ? { avgProtein7d: clampInt(rawProg.avgProtein7d, 0, 600, 120) }
              : {}),
            ...(typeof rawProg.foodDaysLogged7d === 'number' && Number.isFinite(rawProg.foodDaysLogged7d)
              ? { foodDaysLogged7d: clampInt(rawProg.foodDaysLogged7d, 0, 7, 0) }
              : {}),
            ...(typeof rawProg.previousPlanTitle === 'string' && rawProg.previousPlanTitle.trim()
              ? { previousPlanTitle: clampString(rawProg.previousPlanTitle, 140) }
              : {}),
            ...(Array.isArray(rawProg.previousPlanFocuses)
              ? {
                  previousPlanFocuses: rawProg.previousPlanFocuses
                    .slice(0, 7)
                    .map((s) => clampString(s, 100))
                    .filter(Boolean),
                }
              : {}),
            hasProgressData: Boolean(rawProg.hasProgressData),
          },
        }
      : {}),
  });
}

export function validateWorkoutPlan(raw: unknown): ValidationResult<WorkoutPlanContract> {
  if (!isPlainObject(raw)) return fail('Workout plan must be an object.');
  const title = clampString(raw.title, 140);
  if (!title) return fail('Workout plan title is required.', [{ path: 'title', message: 'Required' }]);

  const rawDays = Array.isArray(raw.days) ? raw.days.slice(0, 14) : [];
  const days: WorkoutPlanDay[] = rawDays.map((dayRaw, dIdx) => {
    const d = isPlainObject(dayRaw) ? dayRaw : {};
    const exList = Array.isArray(d.exercises) ? d.exercises.slice(0, 12) : [];
    return {
      dayIndex: clampInt(d.dayIndex, 0, 13, dIdx),
      label: clampString(d.label, 60, `Day ${dIdx + 1}`) || `Day ${dIdx + 1}`,
      focus: clampString(d.focus, 80, 'Full Body') || 'Full Body',
      durationMin: clampInt(d.durationMin, 10, 180, 45),
      exercises: exList.map((exRaw, eIdx) => {
        const ex = isPlainObject(exRaw) ? exRaw : {};
        return {
          ...(typeof ex.exerciseId === 'string' && ex.exerciseId.trim()
            ? { exerciseId: clampString(ex.exerciseId, 80) }
            : {}),
          name: clampString(ex.name, 120, `Exercise ${eIdx + 1}`) || `Exercise ${eIdx + 1}`,
          muscleGroup: clampString(ex.muscleGroup, 40, 'Full Body') || 'Full Body',
          sets: clampInt(ex.sets, 1, 10, 3),
          reps: clampString(ex.reps, 24, '10-12') || '10-12',
          restSec: clampInt(ex.restSec, 15, 300, 60),
          ...(typeof ex.notes === 'string' && ex.notes.trim()
            ? { notes: clampString(ex.notes, 200) }
            : {}),
          ...(typeof ex.videoUrl === 'string' && ex.videoUrl.trim()
            ? { videoUrl: clampString(ex.videoUrl, 500) }
            : {}),
          ...(ex.videoSource === 'calotrix_3d' || ex.videoSource === 'trainer'
            ? { videoSource: ex.videoSource }
            : {}),
        };
      }),
    };
  });

  const versionRes = isPlainObject(raw.versionMeta)
    ? validatePlanVersionMetadata(raw.versionMeta)
    : null;

  return ok({
    ...(isSafeFirestoreId(raw.id) ? { id: raw.id } : {}),
    ownerId: isSafeFirestoreId(raw.ownerId) ? raw.ownerId : 'system',
    ...(isSafeFirestoreId(raw.trainerId) ? { trainerId: raw.trainerId } : {}),
    ...(isSafeFirestoreId(raw.clientId) ? { clientId: raw.clientId } : {}),
    title,
    ...(typeof raw.folder === 'string' ? { folder: clampString(raw.folder, 60) } : {}),
    ...(typeof raw.goalTag === 'string' ? { goalTag: clampString(raw.goalTag, 60) } : {}),
    ...(typeof raw.level === 'string' ? { level: clampString(raw.level, 40) } : {}),
    weeksCount: clampInt(raw.weeksCount, 1, 52, 1),
    ...(isIsoDateString(raw.startDate) ? { startDate: raw.startDate } : {}),
    isTemplate: Boolean(raw.isTemplate),
    status: validateOneOf(raw.status, CONTRACT_PLAN_STATUSES, 'active') || 'active',
    days,
    ...(versionRes?.ok ? { versionMeta: versionRes.data } : {}),
  });
}

// 6. Workout Session Contract
export type WorkoutSessionContract = Omit<WorkoutSession, 'id' | 'createdAt'> & { id?: string };

export function validateWorkoutSession(raw: unknown): ValidationResult<WorkoutSessionContract> {
  if (!isPlainObject(raw)) return fail('Workout session must be an object.');
  const userId = clampString(raw.userId, 128);
  const title = clampString(raw.title, 140);
  const issues: ValidationIssue[] = [];
  if (!isSafeFirestoreId(userId)) issues.push({ path: 'userId', message: 'Valid userId required' });
  if (!title) issues.push({ path: 'title', message: 'Title is required' });
  if (!isIsoDateString(raw.sessionDate)) {
    issues.push({ path: 'sessionDate', message: 'Valid YYYY-MM-DD sessionDate required' });
  }
  if (issues.length > 0) return fail(issues[0].message, issues);

  const rawExercises = Array.isArray(raw.exercises) ? raw.exercises.slice(0, 30) : [];
  const exercises: SessionExerciseLog[] = rawExercises.map((exRaw, idx) => {
    const ex = isPlainObject(exRaw) ? exRaw : {};
    const setsRaw = Array.isArray(ex.sets) ? ex.sets.slice(0, 20) : [];
    return {
      name: clampString(ex.name, 120, `Exercise ${idx + 1}`) || `Exercise ${idx + 1}`,
      ...(typeof ex.muscleGroup === 'string' && ex.muscleGroup.trim()
        ? { muscleGroup: clampString(ex.muscleGroup, 40) }
        : {}),
      ...(typeof ex.note === 'string' && ex.note.trim() ? { note: clampString(ex.note, 200) } : {}),
      sets: setsRaw.map((sRaw, sIdx) => {
        const st = isPlainObject(sRaw) ? sRaw : {};
        return {
          setNumber: clampInt(st.setNumber, 1, 30, sIdx + 1),
          ...(typeof st.previousLabel === 'string' && st.previousLabel.trim()
            ? { previousLabel: clampString(st.previousLabel, 40) }
            : {}),
          weightKg: clampNumber(st.weightKg, 0, 1000, 0, 1),
          reps: clampInt(st.reps, 0, 500, 0),
          ...(st.rpe !== undefined && Number.isFinite(Number(st.rpe))
            ? { rpe: clampNumber(st.rpe, 1, 10, 8, 1) }
            : {}),
          completed: Boolean(st.completed),
        };
      }),
    };
  });

  return ok({
    ...(isSafeFirestoreId(raw.id) ? { id: raw.id } : {}),
    userId,
    ...(isSafeFirestoreId(raw.trainerId) ? { trainerId: raw.trainerId } : {}),
    ...(typeof raw.sharedWithTrainer === 'boolean' ? { sharedWithTrainer: raw.sharedWithTrainer } : {}),
    ...(isSafeFirestoreId(raw.planId) ? { planId: raw.planId } : {}),
    title,
    sessionDate: String(raw.sessionDate),
    durationSec: clampInt(raw.durationSec, 0, 43_200, 0),
    totalVolumeKg: clampNumber(raw.totalVolumeKg, 0, 1_000_000, 0, 1),
    prsCount: clampInt(raw.prsCount, 0, 100, 0),
    exercises,
    ...(typeof raw.notes === 'string' && raw.notes.trim() ? { notes: clampString(raw.notes, 1000) } : {}),
  });
}

// 7. Weekly Summaries Contract
export interface WeeklySummaryRequestContract {
  weekStart: string;
  weekEnd: string;
  goal?: string;
  calorieTarget: number;
  proteinTarget: number;
  avgCalories: number;
  avgProtein: number;
  workoutsCompleted: number;
  foodDaysLogged: number;
  proteinHitDays: number;
  latestWeightKg?: number;
  weightDeltaKg?: number;
  checkInNotes?: string;
}

export type WeeklyAiSummaryContract = WeeklyAiSummaryResult;

export function validateWeeklySummaryRequest(
  raw: unknown
): ValidationResult<WeeklySummaryRequestContract> {
  if (!isPlainObject(raw)) return fail('Weekly summary request body must be an object.');
  const weekStart = clampString(raw.weekStart, 20);
  const weekEnd = clampString(raw.weekEnd, 20);

  return ok({
    weekStart,
    weekEnd,
    ...(typeof raw.goal === 'string' && raw.goal.trim() ? { goal: clampString(raw.goal, 40) } : {}),
    calorieTarget: clampInt(raw.calorieTarget, 500, 12_000, 2000),
    proteinTarget: clampInt(raw.proteinTarget, 20, 600, 120),
    avgCalories: clampInt(raw.avgCalories, 0, 15_000, 0),
    avgProtein: clampInt(raw.avgProtein, 0, 600, 0),
    workoutsCompleted: clampInt(raw.workoutsCompleted, 0, 30, 0),
    foodDaysLogged: clampInt(raw.foodDaysLogged, 0, 7, 0),
    proteinHitDays: clampInt(raw.proteinHitDays, 0, 7, 0),
    ...(typeof raw.latestWeightKg === 'number' && Number.isFinite(raw.latestWeightKg)
      ? { latestWeightKg: clampNumber(raw.latestWeightKg, 25, 300, 70, 1) }
      : {}),
    ...(typeof raw.weightDeltaKg === 'number' && Number.isFinite(raw.weightDeltaKg)
      ? { weightDeltaKg: clampNumber(raw.weightDeltaKg, -30, 30, 0, 1) }
      : {}),
    ...(typeof raw.checkInNotes === 'string' && raw.checkInNotes.trim()
      ? { checkInNotes: clampString(raw.checkInNotes, 400) }
      : {}),
  });
}

export function validateWeeklySummaryResponse(raw: unknown): ValidationResult<{
  summary: string;
  wins: string[];
  focusAreas: string[];
  coachTip: string;
}> {
  if (!isPlainObject(raw)) return fail('AI weekly summary must be a JSON object.');
  const summary = clampString(raw.summary, 800);
  if (!summary) return fail('AI weekly summary is missing summary text.');
  const wins = Array.isArray(raw.wins)
    ? raw.wins.slice(0, 4).map((w) => clampString(w, 200)).filter(Boolean)
    : [];
  const focusAreas = Array.isArray(raw.focusAreas)
    ? raw.focusAreas.slice(0, 4).map((f) => clampString(f, 200)).filter(Boolean)
    : [];
  const coachTip = clampString(raw.coachTip, 300);
  return ok({ summary, wins, focusAreas, coachTip });
}

// 8. AI Recommendations, Meal Photo & Plan Import Contracts
export interface AiUsageMetadataContract {
  model: string;
  promptVersion?: string;
  promptTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  latencyMs?: number;
}

export interface AiRecommendationContract {
  id?: string;
  taskType: 'meal_photo' | 'import_plan' | 'weekly_summary' | 'workout_plan';
  promptVersion: string;
  isAiGenerated: true;
  disclaimer: string;
  title: string;
  summary: string;
  planAction?: 'update' | 'continue';
  adaptationNote?: string;
  recommendations: string[];
  createdAt: string;
  usage?: AiUsageMetadataContract;
}

export interface AiMealAnalysisRequestContract {
  imageBase64: string;
  mimeType: string;
  mealSlot?: string;
  scanMode: 'food' | 'label';
}

export interface AiDetectedMealResponseContract {
  mealSummary: string;
  items: AiDetectedFoodItem[];
  unmatchedFoods: string[];
}

export function validateMealPhotoRequest(
  raw: unknown
): ValidationResult<AiMealAnalysisRequestContract> {
  if (!isPlainObject(raw)) return fail('Request payload must be an object.');
  if (typeof raw.imageBase64 !== 'string' || !raw.imageBase64.trim()) {
    return fail('Please provide an image to analyze.');
  }
  const cleanMime =
    typeof raw.mimeType === 'string' && raw.mimeType.startsWith('image/')
      ? clampString(raw.mimeType, 60)
      : 'image/jpeg';
  const base64Data = raw.imageBase64.includes(',')
    ? raw.imageBase64.split(',')[1]
    : raw.imageBase64;
  if (!base64Data || base64Data.length > 6_000_000) {
    return fail('Image is empty or exceeds 4 MB limit.');
  }

  return ok({
    imageBase64: base64Data,
    mimeType: cleanMime,
    mealSlot: clampString(raw.mealSlot, 40),
    scanMode: raw.scanMode === 'label' ? 'label' : 'food',
  });
}

export interface AiImportPlanRequestContract {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  planType: 'auto' | 'diet' | 'workout';
}

export function validateImportPlanRequest(
  raw: unknown
): ValidationResult<AiImportPlanRequestContract> {
  if (!isPlainObject(raw)) return fail('Request payload must be an object.');
  const rawText = typeof raw.rawText === 'string' ? raw.rawText.trim() : '';
  const fileBase64 = typeof raw.fileBase64 === 'string' ? raw.fileBase64 : undefined;
  if (!rawText && !fileBase64) {
    return fail('Paste a plan text or upload a file to import.');
  }
  if (fileBase64 && fileBase64.length > 8_000_000) {
    return fail('Uploaded plan file exceeds maximum allowed size.');
  }

  return ok({
    ...(rawText ? { rawText: rawText.slice(0, 12_000) } : {}),
    ...(fileBase64 ? { fileBase64 } : {}),
    ...(typeof raw.mimeType === 'string' && raw.mimeType.trim()
      ? { mimeType: clampString(raw.mimeType, 100) }
      : {}),
    planType: raw.planType === 'workout' ? 'workout' : raw.planType === 'diet' ? 'diet' : 'auto',
  });
}

export type AiImportedPlanDraftContract = AiImportedPlanDraft;
export type AiGeneratedWorkoutPlanContract = AiGeneratedWorkoutPlan;

// 9. Trainer-Client Relationships & Invites Contracts
export interface TrainerSharingFlagsContract {
  shareFood: boolean;
  shareWorkouts: boolean;
  shareWeight: boolean;
  sharePhotos: boolean;
}

export type TrainerClientLinkContract = TrainerLink;

export interface InviteValidateRequestContract {
  rawInput?: string;
  inviteId?: string;
  code?: string;
}

export interface InviteAcceptRequestContract {
  code?: string;
  inviteId?: string;
  clientName: string;
  clientGoal: string;
  sharing: TrainerSharingFlagsContract;
}

export function validateSharingFlags(
  raw: unknown,
  defaults: TrainerSharingFlagsContract = {
    shareFood: true,
    shareWorkouts: true,
    shareWeight: true,
    sharePhotos: false,
  }
): TrainerSharingFlagsContract {
  if (!isPlainObject(raw)) return defaults;
  return {
    shareFood: typeof raw.shareFood === 'boolean' ? raw.shareFood : defaults.shareFood,
    shareWorkouts: typeof raw.shareWorkouts === 'boolean' ? raw.shareWorkouts : defaults.shareWorkouts,
    shareWeight: typeof raw.shareWeight === 'boolean' ? raw.shareWeight : defaults.shareWeight,
    sharePhotos: typeof raw.sharePhotos === 'boolean' ? raw.sharePhotos : defaults.sharePhotos,
  };
}

export function validateInviteValidateRequest(
  raw: unknown
): ValidationResult<InviteValidateRequestContract> {
  if (!isPlainObject(raw)) return fail('Invite validation request must be an object.');
  const rawInput = typeof raw.rawInput === 'string' ? clampString(raw.rawInput, 512) : undefined;
  const inviteId = typeof raw.inviteId === 'string' ? clampString(raw.inviteId, 128) : undefined;
  const code =
    typeof raw.code === 'string' ? clampString(raw.code, 64).toUpperCase() : undefined;
  return ok({
    ...(rawInput ? { rawInput } : {}),
    ...(inviteId ? { inviteId } : {}),
    ...(code ? { code } : {}),
  });
}

export function validateInviteAcceptRequest(
  raw: unknown
): ValidationResult<InviteAcceptRequestContract> {
  if (!isPlainObject(raw)) return fail('Invite accept request must be an object.');
  const inviteId = typeof raw.inviteId === 'string' ? raw.inviteId.trim() : undefined;
  const code = typeof raw.code === 'string' ? raw.code.trim().toUpperCase() : undefined;
  if (!inviteId && !code) {
    return fail('Provide an invite ID or referral code.');
  }

  return ok({
    ...(inviteId ? { inviteId } : {}),
    ...(code ? { code } : {}),
    clientName: clampString(raw.clientName, 100, 'Calotrix Client') || 'Calotrix Client',
    clientGoal: clampString(raw.clientGoal, 100, 'General fitness') || 'General fitness',
    sharing: validateSharingFlags(raw.sharing),
  });
}

export function validateTrainerLinkContract(raw: unknown): ValidationResult<TrainerClientLinkContract> {
  if (!isPlainObject(raw)) return fail('Trainer link must be an object.');
  const trainerId = clampString(raw.trainerId, 128);
  const clientId = clampString(raw.clientId, 128);
  if (!isSafeFirestoreId(trainerId) || !isSafeFirestoreId(clientId) || trainerId === clientId) {
    return fail('Valid distinct trainerId and clientId are required.');
  }
  const status: TrainerLinkStatus =
    validateOneOf(raw.status, ['active', 'disconnected', 'paused', 'ended'] as const, 'active') ||
    'active';
  const sharing = validateSharingFlags(raw);
  return ok({
    id: isSafeFirestoreId(raw.id) ? raw.id : `${trainerId}_${clientId}`.slice(0, 128),
    trainerId,
    clientId,
    trainerName: clampString(raw.trainerName, 100, 'Trainer') || 'Trainer',
    clientName: clampString(raw.clientName, 100, 'Client') || 'Client',
    ...(typeof raw.clientGoal === 'string' && raw.clientGoal.trim()
      ? { clientGoal: clampString(raw.clientGoal, 100) }
      : {}),
    status,
    ...sharing,
  });
}

// 10. Personal AI Fitness Assistant Contracts
export const CONTRACT_AI_TOPICS = ['general', 'nutrition', 'workout', 'progress'] as const;
export const CONTRACT_AI_DRAFT_TYPES = [
  'diet_plan',
  'workout_plan',
  'meal_suggestion',
  'exercise_substitution',
  'goal_adjustment',
  'weekly_action_plan',
] as const;
export const CONTRACT_AI_DRAFT_STATUSES = [
  'pending',
  'approved',
  'dismissed',
  'edited',
] as const;

export interface AiAssistantHistoryTurnContract {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiAssistantChatRequestContract {
  message: string;
  threadId?: string;
  topicFocus: AiAssistantTopicFocus;
  localDate?: string;
  contextExerciseName?: string;
  contextDayIndex?: number;
  recentHistory: AiAssistantHistoryTurnContract[];
}

export interface AiAssistantChatResponseContract {
  isAiGenerated: true;
  disclaimer: string;
  reply: string;
  knownFactsUsed: string[];
  estimatesNote?: string;
  missingInfoQuestions: string[];
  suggestedFollowUps: string[];
  draft?: AiAssistantDraft | null;
  contextSummary: AiAssistantContextSummary;
}

export function validateAiAssistantChatRequest(
  raw: unknown
): ValidationResult<AiAssistantChatRequestContract> {
  if (!isPlainObject(raw)) return fail('Assistant request payload must be an object.');
  const message = clampString(raw.message, 1500);
  if (!message) {
    return fail('Please enter a question or request for your AI Fitness Coach.');
  }

  const topicFocus: AiAssistantTopicFocus =
    validateOneOf(raw.topicFocus, CONTRACT_AI_TOPICS, 'general') || 'general';
  const threadId = isSafeFirestoreId(raw.threadId) ? raw.threadId : undefined;
  const localDate = isIsoDateString(raw.localDate) ? raw.localDate : undefined;
  const contextExerciseName =
    typeof raw.contextExerciseName === 'string' && raw.contextExerciseName.trim()
      ? clampString(raw.contextExerciseName, 120)
      : undefined;
  const contextDayIndex =
    raw.contextDayIndex !== undefined && Number.isFinite(Number(raw.contextDayIndex))
      ? clampInt(raw.contextDayIndex, 0, 13, 0)
      : undefined;

  const rawHistory = Array.isArray(raw.recentHistory) ? raw.recentHistory.slice(-10) : [];
  const recentHistory: AiAssistantHistoryTurnContract[] = [];
  for (const item of rawHistory) {
    if (!isPlainObject(item)) continue;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
    const content = clampString(item.content, 1200);
    if (role && content) {
      recentHistory.push({ role, content });
    }
  }

  return ok({
    message,
    ...(threadId ? { threadId } : {}),
    topicFocus,
    ...(localDate ? { localDate } : {}),
    ...(contextExerciseName ? { contextExerciseName } : {}),
    ...(contextDayIndex !== undefined ? { contextDayIndex } : {}),
    recentHistory,
  });
}

function sanitizePlanExercises(rawList: unknown): PlanExercise[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.slice(0, 10).map((rawEx, idx) => {
    const ex = isPlainObject(rawEx) ? rawEx : {};
    return {
      ...(typeof ex.exerciseId === 'string' && ex.exerciseId.trim()
        ? { exerciseId: clampString(ex.exerciseId, 80) }
        : {}),
      name: clampString(ex.name, 120, `Exercise ${idx + 1}`) || `Exercise ${idx + 1}`,
      muscleGroup: clampString(ex.muscleGroup, 40, 'Full Body') || 'Full Body',
      sets: clampInt(ex.sets, 1, 10, 3),
      reps: clampString(ex.reps, 24, '10-12') || '10-12',
      restSec: clampInt(ex.restSec, 15, 300, 60),
      ...(typeof ex.notes === 'string' && ex.notes.trim()
        ? { notes: clampString(ex.notes, 200) }
        : {}),
      ...(ex.videoSource === 'calotrix_3d' || ex.videoSource === 'trainer'
        ? { videoSource: ex.videoSource }
        : {}),
    };
  });
}

export function validateAiAssistantDraft(raw: unknown): ValidationResult<AiAssistantDraft> {
  if (!isPlainObject(raw)) return fail('Draft must be an object.');
  const draftType = validateOneOf<AiAssistantDraftType>(raw.draftType, CONTRACT_AI_DRAFT_TYPES);
  if (!draftType) return fail('Unsupported draft type.');

  const id = isSafeFirestoreId(raw.id)
    ? raw.id
    : `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const title = clampString(raw.title, 140, 'AI Coach Draft') || 'AI Coach Draft';
  const summary = clampString(raw.summary, 400, 'Review and confirm before applying.') || 'Review and confirm before applying.';
  const rationale = clampString(raw.rationale, 500, 'Generated from your CALOTHRIX profile and logs.') || 'Generated from your CALOTHRIX profile and logs.';
  const status: AiAssistantDraftStatus =
    validateOneOf(raw.status, CONTRACT_AI_DRAFT_STATUSES, 'pending') || 'pending';
  const rawPayload = isPlainObject(raw.payload) ? raw.payload : {};

  if (draftType === 'meal_suggestion') {
    const slot = clampString(rawPayload.slot, 40, 'snack') || 'snack';
    const slotLabel = clampString(rawPayload.slotLabel, 50, 'Meal') || 'Meal';
    const foodName = clampString(rawPayload.foodName, 140);
    if (!foodName) return fail('Meal suggestion draft requires a foodName.');
    return ok({
      id,
      draftType: 'meal_suggestion',
      title,
      summary,
      rationale,
      requiresConfirmation: true,
      status,
      payload: {
        slot,
        slotLabel,
        foodName,
        servingLabel: clampString(rawPayload.servingLabel, 60, '1 serving') || '1 serving',
        calories: clampInt(rawPayload.calories, 20, 3500, 350),
        protein: clampNumber(rawPayload.protein, 0, 250, 25, 1),
        carbs: clampNumber(rawPayload.carbs, 0, 400, 35, 1),
        fat: clampNumber(rawPayload.fat, 0, 180, 10, 1),
        isEstimate: rawPayload.isEstimate !== false,
      },
    });
  }

  if (draftType === 'diet_plan') {
    const planTitle = clampString(rawPayload.title, 140, title) || title;
    const rawDays = Array.isArray(rawPayload.days) ? rawPayload.days.slice(0, 7) : [];
    const days: DietPlanDay[] = rawDays.map((dRaw, idx) => {
      const d = isPlainObject(dRaw) ? dRaw : {};
      const mealsRaw = Array.isArray(d.meals) ? d.meals.slice(0, 8) : [];
      const meals: DietMealSlotItem[] = mealsRaw.map((mRaw) => {
        const m = isPlainObject(mRaw) ? mRaw : {};
        return {
          slot: clampString(m.slot, 40, 'meal') || 'meal',
          ...(typeof m.slotLabel === 'string' && m.slotLabel.trim()
            ? { slotLabel: clampString(m.slotLabel, 50) }
            : {}),
          timeLabel: clampString(m.timeLabel, 20, '12:00 pm') || '12:00 pm',
          summary: clampString(m.summary, 300, 'Balanced meal') || 'Balanced meal',
          calories: clampInt(m.calories, 50, 3500, 450),
          protein: clampNumber(m.protein, 0, 250, 30, 1),
          carbs: clampNumber(m.carbs, 0, 400, 45, 1),
          fat: clampNumber(m.fat, 0, 180, 14, 1),
          ...(Array.isArray(m.alternatives)
            ? { alternatives: m.alternatives.slice(0, 4).map((a) => clampString(a, 140)).filter(Boolean) }
            : {}),
          ...(typeof m.coachNote === 'string' && m.coachNote.trim()
            ? { coachNote: clampString(m.coachNote, 240) }
            : {}),
        };
      });
      return {
        dayIndex: clampInt(d.dayIndex, 0, 6, idx),
        label: clampString(d.label, 60, `Day ${idx + 1}`) || `Day ${idx + 1}`,
        meals,
      };
    });
    if (days.length === 0 || days.every((d) => d.meals.length === 0)) {
      return fail('Diet plan draft must include at least one day with meals.');
    }
    return ok({
      id,
      draftType: 'diet_plan',
      title,
      summary,
      rationale,
      requiresConfirmation: true,
      status,
      payload: {
        title: planTitle,
        targetKcal: clampInt(rawPayload.targetKcal, 1200, 7000, 2000),
        targetProtein: clampInt(rawPayload.targetProtein, 30, 450, 140),
        targetCarbs: clampInt(rawPayload.targetCarbs, 20, 800, 220),
        targetFat: clampInt(rawPayload.targetFat, 20, 250, 65),
        isVegetarian: Boolean(rawPayload.isVegetarian),
        days,
      },
    });
  }

  if (draftType === 'workout_plan') {
    const planTitle = clampString(rawPayload.title, 140, title) || title;
    const rawDays = Array.isArray(rawPayload.days) ? rawPayload.days.slice(0, 7) : [];
    const days: WorkoutPlanDay[] = rawDays.map((dRaw, idx) => {
      const d = isPlainObject(dRaw) ? dRaw : {};
      return {
        dayIndex: clampInt(d.dayIndex, 0, 6, idx),
        label: clampString(d.label, 60, `Day ${idx + 1}`) || `Day ${idx + 1}`,
        focus: clampString(d.focus, 80, 'Full Body') || 'Full Body',
        durationMin: clampInt(d.durationMin, 15, 150, 45),
        exercises: sanitizePlanExercises(d.exercises),
      };
    });
    if (days.length === 0 || days.every((d) => d.exercises.length === 0)) {
      return fail('Workout plan draft must include at least one training day with exercises.');
    }
    return ok({
      id,
      draftType: 'workout_plan',
      title,
      summary,
      rationale,
      requiresConfirmation: true,
      status,
      payload: {
        title: planTitle,
        goalTag: clampString(rawPayload.goalTag, 60, 'Custom') || 'Custom',
        level: clampString(rawPayload.level, 40, 'Intermediate') || 'Intermediate',
        weeksCount: clampInt(rawPayload.weeksCount, 1, 12, 1),
        days,
      },
    });
  }

  if (draftType === 'exercise_substitution') {
    const targetExerciseName = clampString(rawPayload.targetExerciseName, 120);
    const alternatives = sanitizePlanExercises(rawPayload.alternatives).slice(0, 4);
    if (!targetExerciseName || alternatives.length === 0) {
      return fail('Exercise substitution draft needs targetExerciseName and at least one alternative.');
    }
    return ok({
      id,
      draftType: 'exercise_substitution',
      title,
      summary,
      rationale,
      requiresConfirmation: true,
      status,
      payload: {
        targetExerciseName,
        dayIndex: clampInt(rawPayload.dayIndex, 0, 13, 0),
        reason: clampString(rawPayload.reason, 300, 'Biomechanically similar replacement.') || 'Biomechanically similar replacement.',
        selectedAlternativeIndex: clampInt(
          rawPayload.selectedAlternativeIndex,
          0,
          Math.max(0, alternatives.length - 1),
          0
        ),
        alternatives,
      },
    });
  }

  if (draftType === 'goal_adjustment') {
    const recommendedGoal =
      validateOneOf(rawPayload.recommendedGoal, CONTRACT_GOALS, 'maintain') || 'maintain';
    const recommendedRate =
      validateOneOf(rawPayload.recommendedRate, CONTRACT_PROGRESS_RATES, 'moderate') || 'moderate';
    const calorieFloorApplied = clampInt(rawPayload.calorieFloorApplied, 1200, 3500, 1500);
    const calorieTarget = Math.max(
      calorieFloorApplied,
      clampInt(rawPayload.calorieTarget, 1200, 7500, 2000)
    );
    return ok({
      id,
      draftType: 'goal_adjustment',
      title,
      summary,
      rationale,
      requiresConfirmation: true,
      status,
      payload: {
        recommendedGoal,
        recommendedRate,
        ...(typeof rawPayload.proposedWeightTargetKg === 'number' &&
        Number.isFinite(rawPayload.proposedWeightTargetKg)
          ? {
              proposedWeightTargetKg: clampNumber(rawPayload.proposedWeightTargetKg, 30, 250, 70, 1),
            }
          : {}),
        calorieTarget,
        proteinTarget: clampInt(rawPayload.proteinTarget, 30, 450, 140),
        carbsTarget: clampInt(rawPayload.carbsTarget, 30, 850, 210),
        fatTarget: clampInt(rawPayload.fatTarget, 20, 250, 65),
        fiberTargetG: clampInt(rawPayload.fiberTargetG, 15, 80, 28),
        bmr: clampInt(rawPayload.bmr, 800, 4500, 1600),
        tdee: clampInt(rawPayload.tdee, 1000, 7500, 2200),
        calorieFloorApplied,
        ...(rawPayload.isMinorBlocked === true ? { isMinorBlocked: true } : {}),
        safetyNote:
          clampString(
            rawPayload.safetyNote,
            350,
            'Calculated with CALOTHRIX calorie floors.'
          ) || 'Calculated with CALOTHRIX calorie floors.',
        ...(rawPayload.requiresReview === true ? { requiresReview: true } : {}),
      },
    });
  }

  // weekly_action_plan
  const focusAreas = Array.isArray(rawPayload.focusAreas)
    ? rawPayload.focusAreas.slice(0, 5).map((s) => clampString(s, 180)).filter(Boolean)
    : [];
  const dailyHabits = Array.isArray(rawPayload.dailyHabits)
    ? rawPayload.dailyHabits.slice(0, 6).map((s) => clampString(s, 180)).filter(Boolean)
    : [];
  if (focusAreas.length === 0 && dailyHabits.length === 0) {
    return fail('Weekly action plan draft requires focus areas or daily habits.');
  }
  return ok({
    id,
    draftType: 'weekly_action_plan',
    title,
    summary,
    rationale,
    requiresConfirmation: true,
    status,
    payload: {
      weekLabel: clampString(rawPayload.weekLabel, 80, 'This Week Action Plan') || 'This Week Action Plan',
      focusAreas,
      dailyHabits,
      targetSessions: clampInt(rawPayload.targetSessions, 1, 7, 4),
      proteinTargetG: clampInt(rawPayload.proteinTargetG, 30, 450, 140),
      calorieTarget: clampInt(rawPayload.calorieTarget, 1200, 7500, 2000),
    },
  });
}

export function validateAiAssistantChatResponse(
  raw: unknown
): ValidationResult<Omit<AiAssistantChatResponseContract, 'contextSummary' | 'isAiGenerated' | 'disclaimer'>> {
  if (!isPlainObject(raw)) return fail('AI assistant response must be a JSON object.');
  const reply = clampString(raw.reply, 6000);
  if (!reply) return fail('AI assistant response is missing a reply.');

  const knownFactsUsed = Array.isArray(raw.knownFactsUsed)
    ? raw.knownFactsUsed.slice(0, 10).map((s) => clampString(s, 220)).filter(Boolean)
    : [];
  const estimatesNote =
    typeof raw.estimatesNote === 'string' && raw.estimatesNote.trim()
      ? clampString(raw.estimatesNote, 600)
      : undefined;
  const missingInfoQuestions = Array.isArray(raw.missingInfoQuestions)
    ? raw.missingInfoQuestions.slice(0, 4).map((s) => clampString(s, 200)).filter(Boolean)
    : [];
  const suggestedFollowUps = Array.isArray(raw.suggestedFollowUps)
    ? raw.suggestedFollowUps.slice(0, 4).map((s) => clampString(s, 140)).filter(Boolean)
    : [];

  let draft: AiAssistantDraft | null = null;
  if (raw.draft && isPlainObject(raw.draft) && raw.draft.draftType) {
    const parsedDraft = validateAiAssistantDraft(raw.draft);
    if (parsedDraft.ok) {
      draft = parsedDraft.data;
    }
  }

  return ok({
    reply,
    knownFactsUsed,
    ...(estimatesNote ? { estimatesNote } : {}),
    missingInfoQuestions,
    suggestedFollowUps,
    draft,
  });
}

