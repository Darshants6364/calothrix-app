import type {
  ActivityLevel,
  AppView,
  BiologicalSex,
  FitnessGoal,
  InviteValidationResult,
  ProgressRate,
  TrainingType,
  WorkoutExperienceLevel,
} from '../types/calotrix.ts';
import type { NutritionPlanResult } from './nutritionCalculator.ts';

export const ONBOARDING_DRAFT_STORAGE_KEY = 'calotrix_onboarding_draft_v3';

export interface OnboardingDraft {
  entryPath: 'self' | 'trainer' | null;
  trainerAuthIntent: boolean;
  currentStep: AppView | null;
  units: 'metric' | 'imperial';
  ageYears: number;
  sex: BiologicalSex;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number;
  goal: FitnessGoal;
  progressRate: ProgressRate;
  goalConfirmed?: boolean;
  goalPreferences?: Partial<Record<FitnessGoal, ProgressRate>>;
  metricsEntered?: boolean;
  activityLevel: ActivityLevel;
  dailyStepsAvg?: number;
  workoutsPerWeek: number;
  workoutDurationMin: number;
  trainingType: TrainingType;
  experienceLevel: WorkoutExperienceLevel;
  calculatedPlan: NutritionPlanResult | null;
  customTargets: {
    calorieTarget?: number;
    proteinTarget?: number;
    carbsTarget?: number;
    fatTarget?: number;
  } | null;
  inviteRawInput: string;
  validatedInvite: InviteValidationResult | null;
  fitnessDataConsent: boolean;
  trainerSharing: {
    shareFood: boolean;
    shareWorkouts: boolean;
    shareWeight: boolean;
    sharePhotos: boolean;
  };
  updatedAt: number;
}

export function createDefaultOnboardingDraft(): OnboardingDraft {
  return {
    entryPath: null,
    trainerAuthIntent: false,
    currentStep: null,
    units: 'metric',
    ageYears: 28,
    sex: 'male',
    heightCm: 170,
    weightKg: 70,
    bodyFatPct: undefined,
    goal: 'maintain',
    progressRate: 'conservative',
    goalConfirmed: true,
    goalPreferences: { maintain: 'conservative' },
    metricsEntered: false,
    activityLevel: 'moderately_active',
    dailyStepsAvg: undefined,
    workoutsPerWeek: 4,
    workoutDurationMin: 45,
    trainingType: 'strength',
    experienceLevel: 'beginner',
    calculatedPlan: null,
    customTargets: null,
    inviteRawInput: '',
    validatedInvite: null,
    fitnessDataConsent: true,
    trainerSharing: {
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: false,
    },
    updatedAt: Date.now(),
  };
}

export function loadOnboardingDraft(): OnboardingDraft {
  const defaults = createDefaultOnboardingDraft();
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(ONBOARDING_DRAFT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft>;
    // Expire stale drafts older than 14 days
    if (parsed.updatedAt && Date.now() - parsed.updatedAt > 14 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
      return defaults;
    }
    return {
      ...defaults,
      ...parsed,
      trainerSharing: {
        ...defaults.trainerSharing,
        ...(parsed.trainerSharing || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveOnboardingDraft(patch: Partial<OnboardingDraft>): OnboardingDraft {
  const current = loadOnboardingDraft();
  const next: OnboardingDraft = {
    ...current,
    ...patch,
    trainerSharing: {
      ...current.trainerSharing,
      ...(patch.trainerSharing || {}),
    },
    updatedAt: Date.now(),
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ONBOARDING_DRAFT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function clearOnboardingDraft(): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}
