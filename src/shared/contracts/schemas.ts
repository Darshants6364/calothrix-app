import { EXERCISE_CATEGORIES } from '../../types/calotrix.ts';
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
  BudgetPreference,
  DietCustomizationLevel,
  DietGenerationRequestPayload,
  DietMealSlotItem,
  DietPlan,
  DietPlanDay,
  DietPlanIntelligenceMeta,
  EquipmentProfile,
  ExerciseCategory,
  ExerciseDef,
  ExerciseDifficulty,
  ExerciseVerificationStatus,
  FitnessGoal,
  FoodReliabilityLabel,
  MovementPattern,
  PlanApprovalRecord,
  PlanApprovalStatus,
  PlanExercise,
  PlanVersionMetadata,
  PreparationState,
  ProgressRate,
  RecoveryFeedbackInput,
  SessionExerciseLog,
  TrainerEditPermission,
  TrainerLink,
  TrainerLinkStatus,
  TrainingType,
  UserProfile,
  WeeklyAiSummaryResult,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutPlanDay,
  WorkoutPlanIntelligenceMeta,
  WorkoutPlanQualityReport,
  WorkoutProgressContextPayload,
  WorkoutQualityCheckItem,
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
export const CONTRACT_EXPERIENCE_MODES = [
  'beginner',
  'intermediate',
  'advanced',
  'custom',
] as const;
export const CONTRACT_EQUIPMENT_PROFILES = [
  'full_gym',
  'home_dumbbells',
  'home_bodyweight',
  'mixed_equipment',
] as const;
export const CONTRACT_MOVEMENT_PATTERNS = [
  'horizontal_push',
  'vertical_push',
  'horizontal_pull',
  'vertical_pull',
  'squat',
  'hinge',
  'lunge',
  'carry',
  'core',
  'isolation_arm',
  'isolation_leg',
  'conditioning',
  'mobility',
  'full_body',
] as const;
export const CONTRACT_EXERCISE_CATEGORIES = EXERCISE_CATEGORIES;
export const CONTRACT_EXERCISE_VERIFICATION_STATUSES = [
  'verified',
  'pending_review',
  'rejected',
] as const;
export const CONTRACT_PLAN_STATUSES = ['active', 'draft', 'archived'] as const;
export const CONTRACT_PLAN_APPROVAL_STATUSES = [
  'pending',
  'approved',
  'needs_revision',
  'rejected',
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
      ['ai_coach', 'trainer', 'client_custom', 'imported', 'weekly_adaptive'] as const,
      'client_custom'
    ) || 'client_custom';
  const approvalStatus =
    validateOneOf(raw.approvalStatus, CONTRACT_PLAN_APPROVAL_STATUSES, 'auto_applied') ||
    'auto_applied';
  const parentPlanId = isSafeFirestoreId(raw.parentPlanId) ? raw.parentPlanId : undefined;
  const approvedBy = isSafeFirestoreId(raw.approvedBy) ? raw.approvedBy : undefined;
  const approvedAt = typeof raw.approvedAt === 'string' ? clampString(raw.approvedAt, 64) : undefined;
  const rejectedBy = isSafeFirestoreId(raw.rejectedBy) ? raw.rejectedBy : undefined;
  const rejectedAt = typeof raw.rejectedAt === 'string' ? clampString(raw.rejectedAt, 64) : undefined;
  const rejectionReason =
    typeof raw.rejectionReason === 'string' ? clampString(raw.rejectionReason, 300) : undefined;
  const weeklySummaryId = isSafeFirestoreId(raw.weeklySummaryId) ? raw.weeklySummaryId : undefined;
  const changeSummary =
    typeof raw.changeSummary === 'string' ? clampString(raw.changeSummary, 400) : undefined;

  return ok({
    version,
    source,
    approvalStatus,
    ...(parentPlanId ? { parentPlanId } : {}),
    ...(approvedBy ? { approvedBy } : {}),
    ...(approvedAt ? { approvedAt } : {}),
    ...(rejectedBy ? { rejectedBy } : {}),
    ...(rejectedAt ? { rejectedAt } : {}),
    ...(rejectionReason ? { rejectionReason } : {}),
    ...(weeklySummaryId ? { weeklySummaryId } : {}),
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

export function isSafeExerciseVideoRef(raw?: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:') || lower.startsWith('file:')) {
    return false;
  }
  if (lower.startsWith('https://') || lower.startsWith('storage://')) return true;
  // Allow clean stable clip IDs / registry keys (e.g. ex-bench-press, bench-press)
  return /^[a-z0-9][a-z0-9._-]{1,79}$/i.test(trimmed);
}

export function validateExerciseDef(raw: unknown): ValidationResult<ExerciseDefContract> {
  if (!isPlainObject(raw)) return fail('Exercise definition must be an object.');
  const name = clampString(raw.name, 140);
  if (!name) return fail('Exercise name is required.', [{ path: 'name', message: 'Required' }]);
  const muscleGroup = clampString(raw.muscleGroup, 40, 'Full Body') || 'Full Body';
  const category = validateOneOf(raw.category, CONTRACT_EXERCISE_CATEGORIES);
  const movementPattern = validateOneOf(raw.movementPattern, CONTRACT_MOVEMENT_PATTERNS);
  const verificationStatus: ExerciseVerificationStatus =
    validateOneOf(raw.verificationStatus, CONTRACT_EXERCISE_VERIFICATION_STATUSES, 'pending_review') ||
    'pending_review';
  const difficulty: ExerciseDifficulty =
    validateOneOf(raw.difficulty, CONTRACT_DIFFICULTIES, 'Intermediate') || 'Intermediate';

  const targetMuscles = Array.isArray(raw.targetMuscles)
    ? raw.targetMuscles
        .slice(0, 10)
        .map((m) => clampString(m, 60))
        .filter(Boolean)
    : [];

  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases
        .slice(0, 12)
        .map((a) => clampString(a, 100))
        .filter(Boolean)
    : undefined;

  const secondaryMuscleList = Array.isArray(raw.secondaryMuscleList)
    ? raw.secondaryMuscleList
        .slice(0, 10)
        .map((m) => clampString(m, 60))
        .filter(Boolean)
    : undefined;

  const alternatives = Array.isArray(raw.alternatives)
    ? raw.alternatives
        .slice(0, 10)
        .map((id) => clampString(id, 80))
        .filter((id) => isSafeFirestoreId(id))
    : undefined;

  const anatomyAccurateVerified = Boolean(raw.anatomyAccurateVerified);
  const movementAccurateVerified = Boolean(raw.movementAccurateVerified);
  // Enforce human verification gate before marking an edited/submitted record verified
  const effectiveVerificationStatus: ExerciseVerificationStatus =
    verificationStatus === 'verified' && (!anatomyAccurateVerified || !movementAccurateVerified)
      ? 'pending_review'
      : verificationStatus;

  const safeVideoField = (val: unknown) =>
    typeof val === 'string' && isSafeExerciseVideoRef(val) ? clampString(val, 500) : undefined;

  const trainerVideoUrl = safeVideoField(raw.trainerVideoUrl);
  const maleVideoRef = safeVideoField(raw.maleVideoRef);
  const femaleVideoRef = safeVideoField(raw.femaleVideoRef);
  const frontViewRef = safeVideoField(raw.frontViewRef);
  const sideViewRef = safeVideoField(raw.sideViewRef);

  return ok({
    id: isSafeFirestoreId(raw.id) ? raw.id : `ex-${Date.now()}`,
    ...(isSafeFirestoreId(raw.ownerId) || raw.ownerId === 'system'
      ? { ownerId: String(raw.ownerId) }
      : {}),
    name,
    ...(aliases && aliases.length > 0 ? { aliases } : {}),
    muscleGroup,
    ...(category ? { category: category as ExerciseCategory } : {}),
    ...(typeof raw.primaryMuscle === 'string' && raw.primaryMuscle.trim()
      ? { primaryMuscle: clampString(raw.primaryMuscle, 60) }
      : {}),
    targetMuscles: targetMuscles.length > 0 ? targetMuscles : [muscleGroup],
    difficulty,
    secondaryMuscles: clampString(raw.secondaryMuscles, 120),
    ...(secondaryMuscleList && secondaryMuscleList.length > 0 ? { secondaryMuscleList } : {}),
    equipment: clampString(raw.equipment, 80, 'Bodyweight') || 'Bodyweight',
    ...(movementPattern ? { movementPattern } : {}),
    ...(typeof raw.startingPosition === 'string' && raw.startingPosition.trim()
      ? { startingPosition: clampString(raw.startingPosition, 350) }
      : {}),
    instructions: Array.isArray(raw.instructions)
      ? raw.instructions.slice(0, 20).map((s) => clampString(s, 400)).filter(Boolean)
      : [],
    ...(typeof raw.breathingGuidance === 'string' && raw.breathingGuidance.trim()
      ? { breathingGuidance: clampString(raw.breathingGuidance, 240) }
      : {}),
    commonMistakes: Array.isArray(raw.commonMistakes)
      ? raw.commonMistakes.slice(0, 15).map((s) => clampString(s, 300)).filter(Boolean)
      : [],
    ...(typeof raw.safetyGuidance === 'string' && raw.safetyGuidance.trim()
      ? { safetyGuidance: clampString(raw.safetyGuidance, 350) }
      : {}),
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
    ...(typeof raw.clipId === 'string' && raw.clipId.trim()
      ? { clipId: clampString(raw.clipId, 80) }
      : {}),
    ...(maleVideoRef ? { maleVideoRef } : {}),
    ...(femaleVideoRef ? { femaleVideoRef } : {}),
    ...(frontViewRef ? { frontViewRef } : {}),
    ...(sideViewRef ? { sideViewRef } : {}),
    ...(trainerVideoUrl ? { trainerVideoUrl } : {}),
    verificationStatus: effectiveVerificationStatus,
    anatomyAccurateVerified,
    movementAccurateVerified,
    ...(isSafeFirestoreId(raw.reviewedBy) ? { reviewedBy: raw.reviewedBy } : {}),
    ...(typeof raw.reviewedAt === 'string' && raw.reviewedAt.trim()
      ? { reviewedAt: clampString(raw.reviewedAt, 64) }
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
  experienceLevel?: WorkoutExperienceLevel;
  equipmentProfile?: EquipmentProfile;
  availableEquipment?: string[];
  preferredStyle?: string;
  availableDays?: string[];
  musclePriorities?: string[];
  preferredExercises?: string[];
  dislikedExercises?: string[];
  recoveryFeedback?: RecoveryFeedbackInput;
  naturalLanguagePrompt?: string;
  progressContext?: Partial<WorkoutProgressContextPayload>;
}

function normalizeExperienceContractValue(raw: unknown): WorkoutExperienceLevel | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  return validateOneOf(clean, CONTRACT_EXPERIENCE_MODES);
}

export function validateWorkoutPlanIntelligenceMeta(
  raw: unknown
): ValidationResult<WorkoutPlanIntelligenceMeta> {
  if (!isPlainObject(raw)) {
    return fail('Intelligence metadata must be an object.');
  }
  const experienceMode: WorkoutExperienceLevel =
    normalizeExperienceContractValue(raw.experienceMode) || 'intermediate';
  const equipmentProfile: EquipmentProfile =
    validateOneOf(raw.equipmentProfile, CONTRACT_EQUIPMENT_PROFILES, 'full_gym') || 'full_gym';

  let qualityReport: WorkoutPlanQualityReport | undefined;
  if (isPlainObject(raw.qualityReport)) {
    const qr = raw.qualityReport;
    const rawChecks = Array.isArray(qr.checks) ? qr.checks.slice(0, 10) : [];
    const checks: WorkoutQualityCheckItem[] = rawChecks
      .filter(isPlainObject)
      .map((c) => ({
        id:
          validateOneOf(
            c.id,
            [
              'muscle_coverage',
              'training_frequency',
              'excessive_volume',
              'duplicate_exercises',
              'session_duration',
              'recovery_spacing',
              'beginner_suitability',
            ] as const,
            'muscle_coverage'
          ) || 'muscle_coverage',
        label: clampString(c.label, 60, 'Check') || 'Check',
        status: c.status === 'warning' ? 'warning' : 'pass',
        detail: clampString(c.detail, 220, '') || '',
        ...(c.autoFixAvailable === true ? { autoFixAvailable: true } : {}),
      }));

    const weeklyVolumeByMuscle: Record<string, number> = {};
    if (isPlainObject(qr.weeklyVolumeByMuscle)) {
      for (const [k, v] of Object.entries(qr.weeklyVolumeByMuscle).slice(0, 16)) {
        const cleanKey = clampString(k, 40);
        if (cleanKey && Number.isFinite(Number(v))) {
          weeklyVolumeByMuscle[cleanKey] = clampInt(v, 0, 120, 0);
        }
      }
    }

    qualityReport = {
      overallStatus:
        qr.overallStatus === 'optimal' || qr.overallStatus === 'good' || qr.overallStatus === 'needs_attention'
          ? qr.overallStatus
          : 'good',
      statusLabel: clampString(qr.statusLabel, 80, 'Plan checked') || 'Plan checked',
      estimatedAvgDurationMin: clampInt(qr.estimatedAvgDurationMin, 10, 240, 45),
      weeklySetsTotal: clampInt(qr.weeklySetsTotal, 0, 500, 0),
      weeklyVolumeByMuscle,
      checks,
    };
  }

  return ok({
    experienceMode,
    equipmentProfile,
    ...(typeof raw.preferredStyle === 'string' && raw.preferredStyle.trim()
      ? { preferredStyle: clampString(raw.preferredStyle, 60) }
      : {}),
    ...(typeof raw.periodizationModel === 'string' && raw.periodizationModel.trim()
      ? { periodizationModel: clampString(raw.periodizationModel, 140) }
      : {}),
    ...(typeof raw.coachSummary === 'string' && raw.coachSummary.trim()
      ? { coachSummary: clampString(raw.coachSummary, 500) }
      : {}),
    ...(typeof raw.adaptationNote === 'string' && raw.adaptationNote.trim()
      ? { adaptationNote: clampString(raw.adaptationNote, 400) }
      : {}),
    ...(typeof raw.recoveryGuidance === 'string' && raw.recoveryGuidance.trim()
      ? { recoveryGuidance: clampString(raw.recoveryGuidance, 300) }
      : {}),
    ...(typeof raw.deloadRecommended === 'boolean' ? { deloadRecommended: raw.deloadRecommended } : {}),
    ...(typeof raw.deloadNote === 'string' && raw.deloadNote.trim()
      ? { deloadNote: clampString(raw.deloadNote, 260) }
      : {}),
    ...(typeof raw.naturalLanguagePrompt === 'string' && raw.naturalLanguagePrompt.trim()
      ? { naturalLanguagePrompt: clampString(raw.naturalLanguagePrompt, 400) }
      : {}),
    ...(Array.isArray(raw.availableDays)
      ? {
          availableDays: raw.availableDays
            .slice(0, 7)
            .map((d) => clampString(d, 20))
            .filter(Boolean),
        }
      : {}),
    ...(Array.isArray(raw.musclePriorities)
      ? {
          musclePriorities: raw.musclePriorities
            .slice(0, 8)
            .map((m) => clampString(m, 40))
            .filter(Boolean),
        }
      : {}),
    ...(qualityReport ? { qualityReport } : {}),
  });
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
  const experienceLevel = normalizeExperienceContractValue(raw.experienceLevel);
  const equipmentProfile = validateOneOf(raw.equipmentProfile, CONTRACT_EQUIPMENT_PROFILES);

  const rawProg = isPlainObject(raw.progressContext) ? raw.progressContext : undefined;
  const checkMode =
    rawProg?.checkMode === 'sunday_check'
      ? 'sunday_check'
      : rawProg?.checkMode === 'manual_refresh'
        ? 'manual_refresh'
        : rawProg?.checkMode === 'initial'
          ? 'initial'
          : undefined;

  const rawRec = isPlainObject(raw.recoveryFeedback) ? raw.recoveryFeedback : undefined;
  const readiness =
    rawRec?.readiness === 'fresh' || rawRec?.readiness === 'moderate' || rawRec?.readiness === 'fatigued'
      ? rawRec.readiness
      : undefined;
  const sleepQuality =
    rawRec?.sleepQuality === 'poor' || rawRec?.sleepQuality === 'average' || rawRec?.sleepQuality === 'good'
      ? rawRec.sleepQuality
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
    ...(equipmentProfile ? { equipmentProfile } : {}),
    ...(Array.isArray(raw.availableEquipment)
      ? {
          availableEquipment: raw.availableEquipment
            .slice(0, 12)
            .map((e) => clampString(e, 40))
            .filter(Boolean),
        }
      : {}),
    ...(typeof raw.preferredStyle === 'string' && raw.preferredStyle.trim()
      ? { preferredStyle: clampString(raw.preferredStyle, 60) }
      : {}),
    ...(Array.isArray(raw.availableDays)
      ? {
          availableDays: raw.availableDays
            .slice(0, 7)
            .map((d) => clampString(d, 20))
            .filter(Boolean),
        }
      : {}),
    ...(Array.isArray(raw.musclePriorities)
      ? {
          musclePriorities: raw.musclePriorities
            .slice(0, 8)
            .map((m) => clampString(m, 40))
            .filter(Boolean),
        }
      : {}),
    ...(Array.isArray(raw.preferredExercises)
      ? {
          preferredExercises: raw.preferredExercises
            .slice(0, 12)
            .map((e) => clampString(e, 80))
            .filter(Boolean),
        }
      : {}),
    ...(Array.isArray(raw.dislikedExercises)
      ? {
          dislikedExercises: raw.dislikedExercises
            .slice(0, 12)
            .map((e) => clampString(e, 80))
            .filter(Boolean),
        }
      : {}),
    ...(rawRec
      ? {
          recoveryFeedback: {
            ...(readiness ? { readiness } : {}),
            ...(rawRec.sorenessLevel !== undefined
              ? { sorenessLevel: clampInt(rawRec.sorenessLevel, 1, 10, 5) }
              : {}),
            ...(sleepQuality ? { sleepQuality } : {}),
            ...(typeof rawRec.note === 'string' && rawRec.note.trim()
              ? { note: clampString(rawRec.note, 200) }
              : {}),
          },
        }
      : {}),
    ...(typeof raw.naturalLanguagePrompt === 'string' && raw.naturalLanguagePrompt.trim()
      ? { naturalLanguagePrompt: clampString(raw.naturalLanguagePrompt, 800) }
      : {}),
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
      ...(d.estimatedDurationMin !== undefined && Number.isFinite(Number(d.estimatedDurationMin))
        ? { estimatedDurationMin: clampInt(d.estimatedDurationMin, 10, 240, 45) }
        : {}),
      ...(typeof d.recoveryNote === 'string' && d.recoveryNote.trim()
        ? { recoveryNote: clampString(d.recoveryNote, 200) }
        : {}),
      ...(d.sessionRpeTarget !== undefined && Number.isFinite(Number(d.sessionRpeTarget))
        ? { sessionRpeTarget: clampNumber(d.sessionRpeTarget, 5, 10, 8, 1) }
        : {}),
      exercises: exList.map((exRaw, eIdx) => {
        const ex = isPlainObject(exRaw) ? exRaw : {};
        const movementPattern: MovementPattern | undefined = validateOneOf(
          ex.movementPattern,
          CONTRACT_MOVEMENT_PATTERNS
        );
        const category = validateOneOf(ex.category, CONTRACT_EXERCISE_CATEGORIES);
        return {
          ...(typeof ex.exerciseId === 'string' && ex.exerciseId.trim()
            ? { exerciseId: clampString(ex.exerciseId, 80) }
            : {}),
          name: clampString(ex.name, 120, `Exercise ${eIdx + 1}`) || `Exercise ${eIdx + 1}`,
          muscleGroup: clampString(ex.muscleGroup, 40, 'Full Body') || 'Full Body',
          ...(category ? { category } : {}),
          sets: clampInt(ex.sets, 1, 10, 3),
          reps: clampString(ex.reps, 24, '10-12') || '10-12',
          restSec: clampInt(ex.restSec, 15, 300, 60),
          ...(ex.targetWeightKg !== undefined && Number.isFinite(Number(ex.targetWeightKg)) && Number(ex.targetWeightKg) > 0
            ? { targetWeightKg: clampNumber(ex.targetWeightKg, 0, 1000, 0, 1) }
            : {}),
          ...(typeof ex.notes === 'string' && ex.notes.trim()
            ? { notes: clampString(ex.notes, 200) }
            : {}),
          ...(typeof ex.whySelected === 'string' && ex.whySelected.trim()
            ? { whySelected: clampString(ex.whySelected, 220) }
            : {}),
          ...(ex.rpeTarget !== undefined && Number.isFinite(Number(ex.rpeTarget))
            ? { rpeTarget: clampNumber(ex.rpeTarget, 5, 10, 8, 1) }
            : {}),
          ...(ex.rirTarget !== undefined && Number.isFinite(Number(ex.rirTarget))
            ? { rirTarget: clampInt(ex.rirTarget, 0, 5, 2) }
            : {}),
          ...(typeof ex.progressionRule === 'string' && ex.progressionRule.trim()
            ? { progressionRule: clampString(ex.progressionRule, 180) }
            : {}),
          ...(movementPattern ? { movementPattern } : {}),
          ...(typeof ex.tempo === 'string' && ex.tempo.trim()
            ? { tempo: clampString(ex.tempo, 24) }
            : {}),
          ...(typeof ex.warmUpSets === 'string' && ex.warmUpSets.trim()
            ? { warmUpSets: clampString(ex.warmUpSets, 60) }
            : {}),
        };
      }),
    };
  });

  const versionRes = isPlainObject(raw.versionMeta)
    ? validatePlanVersionMetadata(raw.versionMeta)
    : null;
  const intelligenceRes = isPlainObject(raw.intelligenceMeta)
    ? validateWorkoutPlanIntelligenceMeta(raw.intelligenceMeta)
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
    ...(intelligenceRes?.ok ? { intelligenceMeta: intelligenceRes.data } : {}),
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
          ...(typeof st.targetReps === 'string' && st.targetReps.trim()
            ? { targetReps: clampString(st.targetReps, 24) }
            : {}),
          ...(st.targetWeightKg !== undefined && Number.isFinite(Number(st.targetWeightKg)) && Number(st.targetWeightKg) > 0
            ? { targetWeightKg: clampNumber(st.targetWeightKg, 0, 1000, 0, 1) }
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
  trainerId?: string;
  status?: 'success' | 'failure';
  quotaConsumed?: boolean;
}

export interface AiRecommendationContract {
  id?: string;
  taskType: 'meal_photo' | 'import_plan' | 'weekly_summary' | 'workout_plan' | 'diet_plan';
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
export type GenerateDietPlanRequestContract = DietGenerationRequestPayload;

export function validateGenerateDietPlanRequest(
  raw: unknown
): ValidationResult<DietGenerationRequestPayload> {
  if (!isPlainObject(raw)) return ok({});
  const customizationLevel: DietCustomizationLevel =
    raw.customizationLevel === 'advanced' ? 'advanced' : 'beginner';
  const budgetPreference: BudgetPreference | undefined =
    raw.budgetPreference === 'budget_friendly' ||
    raw.budgetPreference === 'balanced' ||
    raw.budgetPreference === 'flexible'
      ? raw.budgetPreference
      : undefined;
  const cleanList = (arr: unknown, maxItems = 15, maxLen = 40): string[] | undefined => {
    if (!Array.isArray(arr)) return undefined;
    const out = arr
      .slice(0, maxItems)
      .map((item) => clampString(item, maxLen))
      .filter(Boolean);
    return out.length > 0 ? out : undefined;
  };
  const foodAllergies = cleanList(raw.foodAllergies, 12, 32);
  const dislikedFoods = cleanList(raw.dislikedFoods, 20, 40);
  const availableIngredients = cleanList(raw.availableIngredients, 25, 40);

  return ok({
    ...(typeof raw.goal === 'string' && raw.goal.trim()
      ? { goal: clampString(raw.goal, 40) }
      : {}),
    customizationLevel,
    ...(typeof raw.dietType === 'string' && raw.dietType.trim()
      ? { dietType: clampString(raw.dietType, 40) }
      : {}),
    ...(raw.calorieTarget !== undefined
      ? { calorieTarget: clampInt(raw.calorieTarget, 1200, 6500, 2000) }
      : {}),
    ...(raw.proteinTarget !== undefined
      ? { proteinTarget: clampInt(raw.proteinTarget, 30, 450, 130) }
      : {}),
    ...(raw.carbsTarget !== undefined
      ? { carbsTarget: clampInt(raw.carbsTarget, 20, 800, 220) }
      : {}),
    ...(raw.fatTarget !== undefined
      ? { fatTarget: clampInt(raw.fatTarget, 20, 250, 65) }
      : {}),
    ...(raw.fiberTargetG !== undefined
      ? { fiberTargetG: clampInt(raw.fiberTargetG, 15, 70, 28) }
      : {}),
    ...(raw.mealsPerDay !== undefined
      ? { mealsPerDay: clampInt(raw.mealsPerDay, 2, 7, 4) }
      : {}),
    ...(foodAllergies ? { foodAllergies } : {}),
    ...(dislikedFoods ? { dislikedFoods } : {}),
    ...(availableIngredients ? { availableIngredients } : {}),
    ...(budgetPreference ? { budgetPreference } : {}),
    ...(raw.dailyFoodBudgetInr !== undefined
      ? { dailyFoodBudgetInr: clampInt(raw.dailyFoodBudgetInr, 50, 5000, 300) }
      : {}),
    ...(typeof raw.preferredStyle === 'string' && raw.preferredStyle.trim()
      ? { preferredStyle: clampString(raw.preferredStyle, 60) }
      : {}),
    ...(typeof raw.customNotes === 'string' && raw.customNotes.trim()
      ? { customNotes: clampString(raw.customNotes, 400) }
      : {}),
  });
}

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
      ...(ex.targetWeightKg !== undefined && Number.isFinite(Number(ex.targetWeightKg)) && Number(ex.targetWeightKg) > 0
        ? { targetWeightKg: clampNumber(ex.targetWeightKg, 0, 1000, 0, 1) }
        : {}),
      ...(typeof ex.notes === 'string' && ex.notes.trim()
        ? { notes: clampString(ex.notes, 200) }
        : {}),
    };
  });
}

export function validateAiAssistantDraft(raw: unknown): ValidationResult<AiAssistantDraft> {
  if (!isPlainObject(raw)) return fail('Draft must be an object.');
  const draftType = validateOneOf(raw.draftType, CONTRACT_AI_DRAFT_TYPES);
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

// 11. Trainer Client Intelligence Contracts
export interface TrainerClientIntelligenceRequestContract {
  clientId: string;
  localDate?: string;
}

export function validateTrainerClientIntelligenceRequest(
  raw: unknown
): ValidationResult<TrainerClientIntelligenceRequestContract> {
  if (!isPlainObject(raw)) return fail('Trainer intelligence request must be an object.');
  const clientId = clampString(raw.clientId, 128);
  if (!isSafeFirestoreId(clientId)) {
    return fail('Valid clientId is required.');
  }
  const localDate = isIsoDateString(raw.localDate) ? raw.localDate : undefined;
  return ok({
    clientId,
    ...(localDate ? { localDate } : {}),
  });
}

export interface TrainerAiClientBriefDraftContract {
  headline: string;
  executiveSummary: string;
  keyEvidencePoints: string[];
  recommendedCoachingMoves: Array<{
    title: string;
    detail: string;
    periodAndEvidence: string;
    advisoryOnly: true;
  }>;
  suggestedFollowUpMessages: string[];
}

export function validateTrainerAiBriefResponse(
  raw: unknown
): ValidationResult<TrainerAiClientBriefDraftContract> {
  if (!isPlainObject(raw)) return fail('AI client brief response must be a JSON object.');
  const headline = clampString(raw.headline, 220);
  const executiveSummary = clampString(raw.executiveSummary, 1600);
  if (!headline || !executiveSummary) {
    return fail('AI client brief requires headline and executiveSummary.');
  }

  const keyEvidencePoints = Array.isArray(raw.keyEvidencePoints)
    ? raw.keyEvidencePoints.slice(0, 6).map((s) => clampString(s, 280)).filter(Boolean)
    : [];

  const rawMoves = Array.isArray(raw.recommendedCoachingMoves)
    ? raw.recommendedCoachingMoves.slice(0, 5)
    : [];
  const recommendedCoachingMoves = rawMoves
    .map((m) => {
      const obj = isPlainObject(m) ? m : {};
      const title = clampString(obj.title, 140);
      const detail = clampString(obj.detail, 420);
      const periodAndEvidence = clampString(obj.periodAndEvidence, 220);
      if (!title || !detail) return null;
      return {
        title,
        detail,
        periodAndEvidence: periodAndEvidence || 'Recent shared history',
        advisoryOnly: true as const,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const suggestedFollowUpMessages = Array.isArray(raw.suggestedFollowUpMessages)
    ? raw.suggestedFollowUpMessages.slice(0, 4).map((s) => clampString(s, 280)).filter(Boolean)
    : [];

  return ok({
    headline,
    executiveSummary,
    keyEvidencePoints,
    recommendedCoachingMoves,
    suggestedFollowUpMessages,
  });
}

// 12. Phase 6 Trainer AI Copilot Contracts
export const CONTRACT_COPILOT_SCREENS = [
  'copilot',
  'workout_builder',
  'diet_builder',
  'client_detail',
  'today',
] as const;

export const CONTRACT_COPILOT_INTENTS = [
  'assistant_chat',
  'roster_analysis',
  'client_analysis',
  'weekly_report',
  'client_message',
  'diet_plan',
  'diet_section_regen',
  'diet_meal_modify',
  'diet_ingredient_replace',
  'diet_macro_adjust',
  'diet_meal_alternatives',
  'workout_plan',
  'workout_section_regen',
  'workout_modify',
  'workout_volume_adjust',
  'exercise_substitution',
  'compare_workout_plans',
  'bulk_diet_plans',
  'bulk_workout_plans',
] as const;

export interface TrainerCopilotRequestContract {
  prompt: string;
  intent?: import('../../types/calotrix.ts').TrainerCopilotIntent;
  clientId?: string;
  screenContext: import('../../types/calotrix.ts').TrainerCopilotScreenContext;
  localDate?: string;
  history?: Array<{ role: 'trainer' | 'copilot'; content: string }>;
  sectionTarget?: {
    dayIndex?: number;
    mealIndex?: number;
    mealSlot?: string;
    exerciseName?: string;
  };
  modificationParams?: {
    targetKcal?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFat?: number;
    targetFiberG?: number;
    mealsPerDay?: number;
    dietType?: string;
    goal?: string;
    experienceLevel?: string;
    equipmentProfile?: string;
    weeksCount?: number;
    daysPerWeek?: number;
    volumeDeltaPct?: number;
    replaceFrom?: string;
    replaceTo?: string;
    basedOnPreviousPlan?: boolean;
  };
  currentDietDraft?: {
    title?: string;
    targetKcal?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFat?: number;
    targetFiberG?: number;
    isVegetarian?: boolean;
    days?: import('../../types/calotrix.ts').DietPlanDay[];
  };
  currentWorkoutDraft?: {
    title?: string;
    goalTag?: string;
    level?: string;
    weeksCount?: number;
    days?: import('../../types/calotrix.ts').WorkoutPlanDay[];
  };
  comparePlanA?: {
    title?: string;
    days?: import('../../types/calotrix.ts').WorkoutPlanDay[];
  };
  comparePlanB?: {
    title?: string;
    days?: import('../../types/calotrix.ts').WorkoutPlanDay[];
  };
}

export function validateTrainerCopilotRequest(
  raw: unknown
): ValidationResult<TrainerCopilotRequestContract> {
  if (!isPlainObject(raw)) return fail('Trainer Copilot request must be an object.');
  const prompt = clampString(raw.prompt, 2400);
  if (!prompt) {
    return fail('Please enter an instruction or question for Trainer Copilot.');
  }

  const intent =
    typeof raw.intent === 'string' &&
    (CONTRACT_COPILOT_INTENTS as readonly string[]).includes(raw.intent)
      ? (raw.intent as TrainerCopilotRequestContract['intent'])
      : undefined;

  const clientIdRaw = typeof raw.clientId === 'string' ? raw.clientId.trim() : '';
  if (clientIdRaw && !isSafeFirestoreId(clientIdRaw)) {
    return fail('Invalid clientId.');
  }

  const screenContext =
    validateOneOf(raw.screenContext, CONTRACT_COPILOT_SCREENS, 'copilot') || 'copilot';
  const localDate = isIsoDateString(raw.localDate) ? raw.localDate : undefined;

  const history = Array.isArray(raw.history)
    ? raw.history
        .slice(-10)
        .map((h) => {
          const obj = isPlainObject(h) ? h : {};
          const role: 'trainer' | 'copilot' = obj.role === 'copilot' ? 'copilot' : 'trainer';
          const content = clampString(obj.content, 1600);
          return content ? { role, content } : null;
        })
        .filter((x): x is { role: 'trainer' | 'copilot'; content: string } => Boolean(x))
    : undefined;

  const sectionTarget = isPlainObject(raw.sectionTarget)
    ? {
        ...(raw.sectionTarget.dayIndex !== undefined
          ? { dayIndex: clampInt(raw.sectionTarget.dayIndex, 0, 13, 0) }
          : {}),
        ...(raw.sectionTarget.mealIndex !== undefined
          ? { mealIndex: clampInt(raw.sectionTarget.mealIndex, 0, 10, 0) }
          : {}),
        ...(typeof raw.sectionTarget.mealSlot === 'string' && raw.sectionTarget.mealSlot.trim()
          ? { mealSlot: clampString(raw.sectionTarget.mealSlot, 40) }
          : {}),
        ...(typeof raw.sectionTarget.exerciseName === 'string' && raw.sectionTarget.exerciseName.trim()
          ? { exerciseName: clampString(raw.sectionTarget.exerciseName, 120) }
          : {}),
      }
    : undefined;

  const modRaw = isPlainObject(raw.modificationParams) ? raw.modificationParams : null;
  const modificationParams = modRaw
    ? {
        ...(modRaw.targetKcal !== undefined
          ? { targetKcal: clampInt(modRaw.targetKcal, 1200, 6500, 2000) }
          : {}),
        ...(modRaw.targetProtein !== undefined
          ? { targetProtein: clampInt(modRaw.targetProtein, 30, 450, 130) }
          : {}),
        ...(modRaw.targetCarbs !== undefined
          ? { targetCarbs: clampInt(modRaw.targetCarbs, 20, 800, 210) }
          : {}),
        ...(modRaw.targetFat !== undefined
          ? { targetFat: clampInt(modRaw.targetFat, 20, 250, 65) }
          : {}),
        ...(modRaw.targetFiberG !== undefined
          ? { targetFiberG: clampInt(modRaw.targetFiberG, 15, 70, 28) }
          : {}),
        ...(modRaw.mealsPerDay !== undefined
          ? { mealsPerDay: clampInt(modRaw.mealsPerDay, 2, 7, 4) }
          : {}),
        ...(typeof modRaw.dietType === 'string' && modRaw.dietType.trim()
          ? { dietType: clampString(modRaw.dietType, 40) }
          : {}),
        ...(typeof modRaw.goal === 'string' && modRaw.goal.trim()
          ? { goal: clampString(modRaw.goal, 40) }
          : {}),
        ...(typeof modRaw.experienceLevel === 'string' && modRaw.experienceLevel.trim()
          ? { experienceLevel: clampString(modRaw.experienceLevel, 40) }
          : {}),
        ...(typeof modRaw.equipmentProfile === 'string' && modRaw.equipmentProfile.trim()
          ? { equipmentProfile: clampString(modRaw.equipmentProfile, 40) }
          : {}),
        ...(modRaw.weeksCount !== undefined
          ? { weeksCount: clampInt(modRaw.weeksCount, 1, 16, 4) }
          : {}),
        ...(modRaw.daysPerWeek !== undefined
          ? { daysPerWeek: clampInt(modRaw.daysPerWeek, 1, 7, 4) }
          : {}),
        ...(modRaw.volumeDeltaPct !== undefined
          ? { volumeDeltaPct: clampInt(modRaw.volumeDeltaPct, -50, 50, 0) }
          : {}),
        ...(typeof modRaw.replaceFrom === 'string' && modRaw.replaceFrom.trim()
          ? { replaceFrom: clampString(modRaw.replaceFrom, 100) }
          : {}),
        ...(typeof modRaw.replaceTo === 'string' && modRaw.replaceTo.trim()
          ? { replaceTo: clampString(modRaw.replaceTo, 100) }
          : {}),
        ...(typeof modRaw.basedOnPreviousPlan === 'boolean'
          ? { basedOnPreviousPlan: modRaw.basedOnPreviousPlan }
          : {}),
      }
    : undefined;

  return ok({
    prompt,
    ...(intent ? { intent } : {}),
    ...(clientIdRaw ? { clientId: clientIdRaw } : {}),
    screenContext,
    ...(localDate ? { localDate } : {}),
    ...(history ? { history } : {}),
    ...(sectionTarget ? { sectionTarget } : {}),
    ...(modificationParams ? { modificationParams } : {}),
    ...(isPlainObject(raw.currentDietDraft)
      ? { currentDietDraft: raw.currentDietDraft as TrainerCopilotRequestContract['currentDietDraft'] }
      : {}),
    ...(isPlainObject(raw.currentWorkoutDraft)
      ? { currentWorkoutDraft: raw.currentWorkoutDraft as TrainerCopilotRequestContract['currentWorkoutDraft'] }
      : {}),
    ...(isPlainObject(raw.comparePlanA)
      ? { comparePlanA: raw.comparePlanA as TrainerCopilotRequestContract['comparePlanA'] }
      : {}),
    ...(isPlainObject(raw.comparePlanB)
      ? { comparePlanB: raw.comparePlanB as TrainerCopilotRequestContract['comparePlanB'] }
      : {}),
  });
}

export interface TrainerCopilotResponseContract {
  isAiGenerated: true;
  advisoryOnly: true;
  privateNotesExcluded: true;
  disclaimer: string;
  intent: import('../../types/calotrix.ts').TrainerCopilotIntent;
  reply: string;
  clientId?: string;
  clientName?: string;
  knownFactsUsed: string[];
  hiddenScopesNotice?: string;
  suggestedFollowUps: string[];
  draft: import('../../types/calotrix.ts').TrainerCopilotDraft | null;
}

export interface TrainerBulkPlanRequestContract {
  planKind: 'diet' | 'workout';
  clientIds: string[];
  instruction?: string;
  weeksCount?: number;
  mealsPerDay?: number;
  localDate?: string;
}

export function validateTrainerBulkPlanRequest(
  raw: unknown
): ValidationResult<TrainerBulkPlanRequestContract> {
  if (!isPlainObject(raw)) return fail('Bulk plan request must be an object.');
  const planKind = raw.planKind === 'workout' ? 'workout' : raw.planKind === 'diet' ? 'diet' : null;
  if (!planKind) {
    return fail('planKind must be either "diet" or "workout".');
  }
  const rawIds = Array.isArray(raw.clientIds) ? raw.clientIds : [];
  const clientIds = Array.from(
    new Set(
      rawIds
        .map((id) => clampString(id, 128))
        .filter((id) => isSafeFirestoreId(id))
    )
  ).slice(0, 15);
  if (clientIds.length === 0) {
    return fail('Select at least one active client for bulk personalized generation.');
  }

  return ok({
    planKind,
    clientIds,
    ...(typeof raw.instruction === 'string' && raw.instruction.trim()
      ? { instruction: clampString(raw.instruction, 800) }
      : {}),
    ...(raw.weeksCount !== undefined
      ? { weeksCount: clampInt(raw.weeksCount, 1, 16, 4) }
      : {}),
    ...(raw.mealsPerDay !== undefined
      ? { mealsPerDay: clampInt(raw.mealsPerDay, 2, 7, 4) }
      : {}),
    ...(isIsoDateString(raw.localDate) ? { localDate: raw.localDate } : {}),
  });
}

export interface TrainerBulkPlanResponseContract {
  isAiGenerated: true;
  advisoryOnly: true;
  privateNotesExcluded: true;
  disclaimer: string;
  batchId: string;
  planKind: 'diet' | 'workout';
  drafts: import('../../types/calotrix.ts').TrainerCopilotDraft[];
  errors: Array<{ clientId: string; error: string }>;
}

export interface WeeklyCoachingRunRequestContract {
  targetUserId?: string;
  triggerSource?: 'scheduled' | 'manual' | 'trainer_requested';
  localDate?: string;
  timezone?: string;
  forceRegenerate?: boolean;
  activityScheduleNote?: string;
  checkInOverride?: {
    weightKg?: number;
    waistCm?: number;
    energyLevel?: number;
    mood?: string;
    note?: string;
  };
}

export function validateWeeklyCoachingRunRequest(
  raw: unknown
): ValidationResult<WeeklyCoachingRunRequestContract> {
  if (raw !== undefined && raw !== null && !isPlainObject(raw)) {
    return fail('Weekly coaching run payload must be an object.');
  }
  const body = (raw || {}) as Record<string, unknown>;
  const targetUserId =
    typeof body.targetUserId === 'string' && body.targetUserId.trim()
      ? clampString(body.targetUserId, 128)
      : undefined;
  if (targetUserId && !isSafeFirestoreId(targetUserId)) {
    return fail('Invalid targetUserId.');
  }
  const triggerSource =
    body.triggerSource === 'scheduled' ||
    body.triggerSource === 'manual' ||
    body.triggerSource === 'trainer_requested'
      ? body.triggerSource
      : 'manual';

  const checkInRaw = isPlainObject(body.checkInOverride) ? body.checkInOverride : null;
  const checkInOverride = checkInRaw
    ? {
        ...(checkInRaw.weightKg !== undefined
          ? { weightKg: clampNumber(checkInRaw.weightKg, 25, 300, 70, 1) }
          : {}),
        ...(checkInRaw.waistCm !== undefined
          ? { waistCm: clampNumber(checkInRaw.waistCm, 40, 220, 80, 1) }
          : {}),
        ...(checkInRaw.energyLevel !== undefined
          ? { energyLevel: clampInt(checkInRaw.energyLevel, 1, 10, 7) }
          : {}),
        ...(typeof checkInRaw.mood === 'string' && checkInRaw.mood.trim()
          ? { mood: clampString(checkInRaw.mood, 40) }
          : {}),
        ...(typeof checkInRaw.note === 'string' && checkInRaw.note.trim()
          ? { note: clampString(checkInRaw.note, 500) }
          : {}),
      }
    : undefined;

  return ok({
    ...(targetUserId ? { targetUserId } : {}),
    triggerSource,
    ...(isIsoDateString(body.localDate) ? { localDate: body.localDate } : {}),
    ...(typeof body.timezone === 'string' && body.timezone.trim()
      ? { timezone: clampString(body.timezone, 64) }
      : {}),
    ...(typeof body.forceRegenerate === 'boolean' ? { forceRegenerate: body.forceRegenerate } : {}),
    ...(typeof body.activityScheduleNote === 'string' && body.activityScheduleNote.trim()
      ? { activityScheduleNote: clampString(body.activityScheduleNote, 300) }
      : {}),
    ...(checkInOverride ? { checkInOverride } : {}),
  });
}

export interface WeeklyCoachingDecideRequestContract {
  summaryId: string;
  action: 'accept' | 'edit' | 'reject';
  targetUserId?: string;
  rejectionReason?: string;
  edits?: {
    applyDiet?: boolean;
    applyWorkout?: boolean;
    targetKcal?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFat?: number;
    targetFiberG?: number;
    dietTitle?: string;
    workoutTitle?: string;
    daysPerWeek?: number;
    durationMin?: number;
    coachNote?: string;
    dietDays?: import('../../types/calotrix.ts').DietPlanDay[];
    workoutDays?: import('../../types/calotrix.ts').WorkoutPlanDay[];
  };
}

export function validateWeeklyCoachingDecideRequest(
  raw: unknown
): ValidationResult<WeeklyCoachingDecideRequestContract> {
  if (!isPlainObject(raw)) return fail('Decision payload must be an object.');
  const summaryId = clampString(raw.summaryId, 160);
  if (!summaryId || !isSafeFirestoreId(summaryId)) {
    return fail('Valid summaryId is required.');
  }
  const action =
    raw.action === 'accept' || raw.action === 'edit' || raw.action === 'reject'
      ? raw.action
      : null;
  if (!action) {
    return fail('Action must be accept, edit, or reject.');
  }

  const targetUserId =
    typeof raw.targetUserId === 'string' && raw.targetUserId.trim()
      ? clampString(raw.targetUserId, 128)
      : undefined;
  if (targetUserId && !isSafeFirestoreId(targetUserId)) {
    return fail('Invalid targetUserId.');
  }

  const editsRaw = isPlainObject(raw.edits) ? raw.edits : null;
  const edits = editsRaw
    ? {
        ...(typeof editsRaw.applyDiet === 'boolean' ? { applyDiet: editsRaw.applyDiet } : {}),
        ...(typeof editsRaw.applyWorkout === 'boolean' ? { applyWorkout: editsRaw.applyWorkout } : {}),
        ...(editsRaw.targetKcal !== undefined
          ? { targetKcal: clampInt(editsRaw.targetKcal, 1200, 6500, 2000) }
          : {}),
        ...(editsRaw.targetProtein !== undefined
          ? { targetProtein: clampInt(editsRaw.targetProtein, 30, 450, 130) }
          : {}),
        ...(editsRaw.targetCarbs !== undefined
          ? { targetCarbs: clampInt(editsRaw.targetCarbs, 20, 800, 210) }
          : {}),
        ...(editsRaw.targetFat !== undefined
          ? { targetFat: clampInt(editsRaw.targetFat, 20, 250, 65) }
          : {}),
        ...(editsRaw.targetFiberG !== undefined
          ? { targetFiberG: clampInt(editsRaw.targetFiberG, 15, 70, 28) }
          : {}),
        ...(typeof editsRaw.dietTitle === 'string' && editsRaw.dietTitle.trim()
          ? { dietTitle: clampString(editsRaw.dietTitle, 140) }
          : {}),
        ...(typeof editsRaw.workoutTitle === 'string' && editsRaw.workoutTitle.trim()
          ? { workoutTitle: clampString(editsRaw.workoutTitle, 140) }
          : {}),
        ...(editsRaw.daysPerWeek !== undefined
          ? { daysPerWeek: clampInt(editsRaw.daysPerWeek, 1, 7, 4) }
          : {}),
        ...(editsRaw.durationMin !== undefined
          ? { durationMin: clampInt(editsRaw.durationMin, 15, 180, 45) }
          : {}),
        ...(typeof editsRaw.coachNote === 'string' && editsRaw.coachNote.trim()
          ? { coachNote: clampString(editsRaw.coachNote, 300) }
          : {}),
        ...(Array.isArray(editsRaw.dietDays)
          ? { dietDays: editsRaw.dietDays.slice(0, 7) as import('../../types/calotrix.ts').DietPlanDay[] }
          : {}),
        ...(Array.isArray(editsRaw.workoutDays)
          ? { workoutDays: editsRaw.workoutDays.slice(0, 7) as import('../../types/calotrix.ts').WorkoutPlanDay[] }
          : {}),
      }
    : undefined;

  return ok({
    summaryId,
    action,
    ...(targetUserId ? { targetUserId } : {}),
    ...(typeof raw.rejectionReason === 'string' && raw.rejectionReason.trim()
      ? { rejectionReason: clampString(raw.rejectionReason, 300) }
      : {}),
    ...(edits ? { edits } : {}),
  });
}




