import {
  SAFETY_CALORIE_FLOORS,
  type ActivityLevel,
  type BiologicalSex,
  type FitnessGoal,
  type ProgressRate,
  type TrainingType,
} from '../types/calotrix.ts';

export const CALCULATION_VERSION = 'calotrix-mifflin-v5';
export const HIGH_CALORIE_REVIEW_THRESHOLD = 4500;

export interface WaterActivityAdjustmentMeta {
  label: string;
  bonusMl: number;
}

export const WATER_ACTIVITY_ADJUSTMENTS: Record<ActivityLevel, WaterActivityAdjustmentMeta> = {
  sedentary: { label: 'Sedentary', bonusMl: 0 },
  lightly_active: { label: 'Light', bonusMl: 250 },
  moderately_active: { label: 'Moderate', bonusMl: 350 },
  very_active: { label: 'Active', bonusMl: 500 },
  extremely_active: { label: 'Very Active', bonusMl: 750 },
};

export interface DailyWaterIntakeResult {
  weightKg: number;
  baseWaterMl: number;
  activityLevel: ActivityLevel;
  activityLabel: string;
  activityBonusMl: number;
  totalMl: number;
  liters: number;
}

export function calculateDailyWaterIntake(input: {
  weightKg: number;
  activityLevel: ActivityLevel;
}): DailyWaterIntakeResult {
  const safeWeightKg = Math.max(25, Math.min(250, Number(input.weightKg) || 70));
  const activityLevel: ActivityLevel = WATER_ACTIVITY_ADJUSTMENTS[input.activityLevel]
    ? input.activityLevel
    : 'moderately_active';
  const meta = WATER_ACTIVITY_ADJUSTMENTS[activityLevel];
  const baseWaterMl = Math.round(safeWeightKg * 35);
  const activityBonusMl = meta.bonusMl;
  const totalMl = Math.max(500, Math.min(8000, baseWaterMl + activityBonusMl));
  const liters = Math.round(totalMl / 100) / 10;

  return {
    weightKg: safeWeightKg,
    baseWaterMl,
    activityLevel,
    activityLabel: meta.label,
    activityBonusMl,
    totalMl,
    liters,
  };
}

export const ACTIVITY_LEVEL_META: Record<
  ActivityLevel,
  {
    label: string;
    multiplier: number;
    shortDesc: string;
    examples: string;
  }
> = {
  sedentary: {
    label: 'Sedentary',
    multiplier: 1.2,
    shortDesc: 'Mostly seated day with minimal exercise',
    examples: 'Desk job, under ~5,000 steps/day, little or no structured workouts',
  },
  lightly_active: {
    label: 'Lightly Active',
    multiplier: 1.375,
    shortDesc: 'Light daily movement or 1–3 light sessions/week',
    examples: '5,000–7,500 steps/day or 1–3 moderate workouts per week',
  },
  moderately_active: {
    label: 'Moderately Active',
    multiplier: 1.55,
    shortDesc: 'Active routine with 3–5 regular workouts/week',
    examples: '7,500–10,000 steps/day and consistent weekly training',
  },
  very_active: {
    label: 'Very Active',
    multiplier: 1.725,
    shortDesc: 'Physically demanding routine or 6–7 intense sessions/week',
    examples: '10,000+ steps/day, physical job, or hard training most days',
  },
  extremely_active: {
    label: 'Extremely Active',
    multiplier: 1.9,
    shortDesc: 'High-volume athletic training or heavy physical labor',
    examples: 'Twice-daily training, endurance prep, or intense manual work',
  },
};

export const FITNESS_GOAL_META: Record<
  FitnessGoal,
  {
    label: string;
    shortDesc: string;
    supportsRate: boolean;
  }
> = {
  lose_fat: {
    label: 'Lose Body Fat',
    shortDesc: 'Get leaner while preserving muscle and strength.',
    supportsRate: true,
  },
  build_muscle: {
    label: 'Build Muscle',
    shortDesc: 'Build lean muscle, strength and size.',
    supportsRate: true,
  },
  maintain: {
    label: 'Maintain Weight',
    shortDesc: 'Maintain your weight while improving fitness and energy.',
    supportsRate: true,
  },
  recomposition: {
    label: 'Body Recomposition',
    shortDesc: 'Reduce body fat while building lean muscle.',
    supportsRate: true,
  },
  stay_fit: {
    label: 'Maintain Weight',
    shortDesc: 'Maintain current weight while building everyday consistency.',
    supportsRate: false,
  },
  eat_better: {
    label: 'Balanced Nutrition',
    shortDesc: 'Fuel daily energy with cleaner balanced nutrition.',
    supportsRate: false,
  },
};

export interface GoalPreferenceOption {
  id: ProgressRate;
  label: string;
  sub?: string;
}

export interface GoalPreferenceConfig {
  heading: string;
  options: GoalPreferenceOption[];
}

export const GOAL_PREFERENCE_META: Record<
  'lose_fat' | 'build_muscle' | 'maintain' | 'recomposition',
  GoalPreferenceConfig
> = {
  lose_fat: {
    heading: 'Preferred Fat-Loss Pace',
    options: [
      { id: 'conservative', label: 'Gentle', sub: '~0.25 kg/week' },
      { id: 'moderate', label: 'Balanced', sub: '~0.45 kg/week' },
      { id: 'steady', label: 'Steady', sub: '~0.65 kg/week' },
    ],
  },
  build_muscle: {
    heading: 'Muscle-Gain Approach',
    options: [
      { id: 'conservative', label: 'Lean & Gradual' },
      { id: 'moderate', label: 'Balanced Growth' },
      { id: 'steady', label: 'Progressive Growth' },
    ],
  },
  maintain: {
    heading: 'Your Maintenance Preference',
    options: [
      { id: 'conservative', label: 'Maintain Current Weight' },
      { id: 'moderate', label: 'Improve Fitness & Performance' },
      { id: 'steady', label: 'Improve Body Composition' },
    ],
  },
  recomposition: {
    heading: 'Your Recomposition Approach',
    options: [
      { id: 'conservative', label: 'Gradual Transformation' },
      { id: 'moderate', label: 'Balanced Recomposition' },
      { id: 'steady', label: 'Performance Focus' },
    ],
  },
};

export const TRAINING_TYPE_META: Record<TrainingType, { label: string; shortDesc: string }> = {
  strength: { label: 'Gym / Weights', shortDesc: 'Strength training' },
  cardio: { label: 'Cardio / Running', shortDesc: 'Running, cycling, walking' },
  mixed: { label: 'Mixed Training', shortDesc: 'Weights + cardio' },
  sports: { label: 'Sports', shortDesc: 'Court, field & athletic drills' },
  yoga: { label: 'Yoga / Mobility', shortDesc: 'Flexibility & bodyweight flow' },
  other: { label: 'Other', shortDesc: 'Swimming, classes & active movement' },
};

export function getGoalPreferenceLabel(goal: FitnessGoal, rate: ProgressRate): string {
  const cfg =
    goal === 'lose_fat' || goal === 'build_muscle' || goal === 'maintain' || goal === 'recomposition'
      ? GOAL_PREFERENCE_META[goal]
      : null;
  const match = cfg?.options.find((o) => o.id === rate);
  if (!match) return '';
  return match.sub ? `${match.label} (${match.sub})` : match.label;
}

export interface GoalPreferenceValidation {
  suitable: boolean;
  recommendedGoal?: FitnessGoal;
  recommendedRate?: ProgressRate;
  reason?: string;
}

export function validateGoalPreference(input: {
  ageYears: number;
  sex: BiologicalSex;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number;
  goal: FitnessGoal;
  progressRate?: ProgressRate;
  activityLevel: ActivityLevel;
  calorieFloors?: Partial<Record<BiologicalSex, number>>;
}): GoalPreferenceValidation {
  const ageYears = Math.max(13, Math.min(100, Math.round(Number(input.ageYears) || 28)));
  const heightCm = Math.max(120, Math.min(240, Number(input.heightCm) || 170));
  const weightKg = Math.max(35, Math.min(250, Number(input.weightKg) || 70));
  const sex: BiologicalSex =
    input.sex === 'male' || input.sex === 'female' || input.sex === 'other' ? input.sex : 'other';
  const rate: ProgressRate = input.progressRate || 'moderate';
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  const bf =
    typeof input.bodyFatPct === 'number' && Number.isFinite(input.bodyFatPct) && input.bodyFatPct >= 4 && input.bodyFatPct <= 65
      ? Number(input.bodyFatPct)
      : undefined;

  if (ageYears < 18 && (input.goal === 'lose_fat' || input.goal === 'build_muscle')) {
    return {
      suitable: false,
      recommendedGoal: 'maintain',
      recommendedRate: 'moderate',
      reason:
        'For ages under 18, balanced maintenance with Improve Fitness & Performance is recommended over structured deficits or surpluses.',
    };
  }

  const activityMeta = ACTIVITY_LEVEL_META[input.activityLevel] || ACTIVITY_LEVEL_META.moderately_active;
  const sexOffset = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const tdee = Math.round((10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexOffset) * activityMeta.multiplier);
  const floors: Record<BiologicalSex, number> = {
    ...SAFETY_CALORIE_FLOORS,
    ...(input.calorieFloors || {}),
  };
  const floor = floors[sex] ?? SAFETY_CALORIE_FLOORS.other;

  if (input.goal === 'lose_fat') {
    if (bmi < 18.5) {
      return {
        suitable: false,
        recommendedGoal: 'maintain',
        recommendedRate: 'conservative',
        reason:
          'Your current BMI is below 18.5 (underweight)—calorie deficits are prevented, and weight maintenance is recommended.',
      };
    }

    const leanBfThreshold = sex === 'male' ? 12 : sex === 'female' ? 20 : 16;
    const isLeanFrame = bf !== undefined ? bf < leanBfThreshold || bmi < 19.5 : bmi < 21;
    if (isLeanFrame && rate === 'steady') {
      return {
        suitable: false,
        recommendedGoal: 'lose_fat',
        recommendedRate: 'conservative',
        reason:
          'Your body composition/frame is already relatively lean—Gentle (~0.25 kg/week) better preserves strength and muscle.',
      };
    }

    const paceAdj = rate === 'steady' ? -0.2 : rate === 'moderate' ? -0.15 : -0.1;
    if (Math.round(tdee * (1 + paceAdj)) < floor && rate !== 'conservative') {
      const moderateSafe = Math.round(tdee * 0.85) >= floor;
      return {
        suitable: false,
        recommendedGoal: 'lose_fat',
        recommendedRate: moderateSafe && rate === 'steady' ? 'moderate' : 'conservative',
        reason: `A ${rate === 'steady' ? 'Steady' : 'Balanced'} deficit drops below the ${floor.toLocaleString()} kcal low-calorie warning threshold (not a guaranteed safe minimum)—${moderateSafe && rate === 'steady' ? 'Balanced (~0.45 kg/week)' : 'Gentle (~0.25 kg/week)'} is recommended.`,
      };
    }
  }

  if (input.goal === 'build_muscle') {
    const highBfThreshold = sex === 'male' ? 27 : sex === 'female' ? 35 : 31;
    const hasElevatedAdiposity = bf !== undefined ? bf > highBfThreshold : bmi >= 30;
    if (hasElevatedAdiposity && rate === 'steady') {
      return {
        suitable: false,
        recommendedGoal: 'build_muscle',
        recommendedRate: 'conservative',
        reason:
          'Lean & Gradual (+5% or Body Recomposition) is recommended so you build strength without excess fat gain.',
      };
    }
  }

  if (input.goal === 'maintain' && bmi < 18.5 && rate === 'steady') {
    return {
      suitable: false,
      recommendedGoal: 'maintain',
      recommendedRate: 'conservative',
      reason:
        'Because your current BMI is below 18.5 (underweight), Maintain Current Weight without a deficit is recommended.',
    };
  }

  if (input.goal === 'recomposition' && bmi < 18.5 && rate !== 'steady') {
    return {
      suitable: false,
      recommendedGoal: 'recomposition',
      recommendedRate: 'steady',
      reason:
        'Performance Focus (full maintenance calories with high protein, no deficit) is recommended when BMI is below 18.5.',
    };
  }

  return { suitable: true };
}

export function feetInchesToCm(feet: number, inches: number): number {
  const safeFeet = Math.max(3, Math.min(8, Number(feet) || 0));
  const safeInches = Math.max(0, Math.min(11, Number(inches) || 0));
  return Math.round((safeFeet * 12 + safeInches) * 2.54);
}

export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = Math.round((Number(cm) || 170) / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return { feet, inches };
}

export function lbsToKg(lbs: number): number {
  return Math.round((Number(lbs) || 0) * 0.45359237 * 10) / 10;
}

export function kgToLbs(kg: number): number {
  return Math.round((Number(kg) || 0) * 2.20462262 * 10) / 10;
}

export function inferActivityLevel(params: {
  activityLevel?: ActivityLevel;
  trainingDaysPerWeek?: number;
  dailyStepsAvg?: number;
  workoutDurationMin?: number;
}): ActivityLevel {
  if (params.activityLevel && ACTIVITY_LEVEL_META[params.activityLevel]) {
    return params.activityLevel;
  }

  const days = Math.max(0, Math.min(14, Number(params.trainingDaysPerWeek) || 0));
  const durationMin = Math.max(20, Math.min(180, Number(params.workoutDurationMin) || 45));
  const weeklyWorkoutHours = (days * durationMin) / 60;

  const exerciseScore =
    days <= 0
      ? 0
      : weeklyWorkoutHours < 2.2
        ? 1
        : weeklyWorkoutHours < 4.5
          ? 2
          : weeklyWorkoutHours < 7
            ? 3
            : 4;

  if (typeof params.dailyStepsAvg === 'number' && Number.isFinite(params.dailyStepsAvg)) {
    const steps = Math.max(0, params.dailyStepsAvg);
    const stepsScore =
      steps < 5000 ? 0 : steps < 7500 ? 1 : steps < 10000 ? 2 : steps < 13000 ? 3 : 4;
    const combined = Math.round((stepsScore + exerciseScore) / 2);
    const tiers: ActivityLevel[] = [
      'sedentary',
      'lightly_active',
      'moderately_active',
      'very_active',
      'extremely_active',
    ];
    return tiers[Math.max(0, Math.min(4, combined))];
  }

  if (days <= 0) return 'sedentary';
  if (days <= 2) return 'lightly_active';
  if (days <= 4) return 'moderately_active';
  if (days <= 6) return 'very_active';
  return 'extremely_active';
}

export function inferActivityLevelFromDays(
  trainingDaysPerWeek?: number,
  dailyStepsAvg?: number,
  workoutDurationMin?: number
): ActivityLevel {
  return inferActivityLevel({ trainingDaysPerWeek, dailyStepsAvg, workoutDurationMin });
}

export interface NutritionPlanInput {
  ageYears: number;
  sex: BiologicalSex;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number;
  goal: FitnessGoal;
  progressRate?: ProgressRate;
  activityLevel: ActivityLevel;
  dailyStepsAvg?: number;
  workoutsPerWeek?: number;
  workoutDurationMin?: number;
  trainingType?: TrainingType;
  calorieFloors?: Partial<Record<BiologicalSex, number>>;
}

export interface NutritionPlanResult {
  bmr: number;
  tdee: number;
  calorieTarget: number;
  calorieAdjustmentKcal: number;
  calorieAdjustmentPct: number;
  proteinTarget: number;
  carbsTarget: number;
  fatTarget: number;
  fiberTargetG: number;
  waterGoalMl: number;
  hydrationLiters: number;
  macroCaloriesTotal: number;
  macroPercentages: {
    proteinPct: number;
    carbsPct: number;
    fatPct: number;
  };
  bmi: number;
  referenceWeightKg: number;
  usedAdjustedReferenceWeight: boolean;
  activityLevel: ActivityLevel;
  activityLabel: string;
  activityMultiplier: number;
  calorieFloorApplied: number;
  calorieWarningThreshold: number;
  lowCalorieWarningTriggered: boolean;
  highCalorieReviewThreshold: number;
  requiresCalorieReview: boolean;
  isUnderweight: boolean;
  isMinor: boolean;
  blockedAggressiveLoss: boolean;
  safetyNote?: string;
  sexAdjustmentNote?: string;
  expectedWeeklyPaceLabel: string;
  hydrationNote: string;
  activityExplanation: string;
  calculationVersion: string;
  disclaimer: string;
}

export function calculateNutritionPlan(input: NutritionPlanInput): NutritionPlanResult {
  const ageYears = Math.max(13, Math.min(100, Math.round(Number(input.ageYears) || 28)));
  const heightCm = Math.max(120, Math.min(240, Number(input.heightCm) || 170));
  const weightKg = Math.max(35, Math.min(250, Number(input.weightKg) || 70));
  const sex: BiologicalSex =
    input.sex === 'male' || input.sex === 'female' || input.sex === 'other' ? input.sex : 'other';
  const bodyFatPct =
    typeof input.bodyFatPct === 'number' && Number.isFinite(input.bodyFatPct) && input.bodyFatPct >= 4 && input.bodyFatPct <= 65
      ? Number(input.bodyFatPct)
      : undefined;

  const isMinor = ageYears < 18;
  const resolvedActivityLevel = inferActivityLevel({
    activityLevel: input.activityLevel,
    trainingDaysPerWeek: input.workoutsPerWeek,
    dailyStepsAvg: input.dailyStepsAvg,
    workoutDurationMin: input.workoutDurationMin,
  });
  const activityMeta = ACTIVITY_LEVEL_META[resolvedActivityLevel] || ACTIVITY_LEVEL_META.moderately_active;

  // 1. Mifflin-St Jeor BMR
  const sexOffset = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const bmrRaw = 10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexOffset;
  const bmr = Math.round(bmrRaw);

  const sexAdjustmentNote =
    sex === 'other'
      ? 'Uses an estimated midpoint constant (-78, halfway between +5 and -161), not a separately validated formula, because metabolic sex was set to Prefer not to say.'
      : undefined;

  // 2. TDEE (activity factor represents daily lifestyle, steps, and structured exercise together — never double-counted)
  const tdee = Math.round(bmr * activityMeta.multiplier);

  // 3. Body metrics & suitability validation
  const heightM = heightCm / 100;
  const bmi = Number((weightKg / (heightM * heightM)).toFixed(1));
  const isUnderweight = bmi < 18.5;
  const floors: Record<BiologicalSex, number> = {
    ...SAFETY_CALORIE_FLOORS,
    ...(input.calorieFloors || {}),
  };
  const baseWarningThreshold = floors[sex] ?? SAFETY_CALORIE_FLOORS.other;
  const effectiveWarningThreshold = isMinor ? Math.max(baseWarningThreshold, 1600) : baseWarningThreshold;

  const rate: ProgressRate = input.progressRate || 'moderate';
  const validation = validateGoalPreference({
    ageYears,
    sex,
    heightCm,
    weightKg,
    bodyFatPct,
    goal: input.goal,
    progressRate: rate,
    activityLevel: resolvedActivityLevel,
    calorieFloors: input.calorieFloors,
  });

  let adjPct = 0;
  let blockedAggressiveLoss = false;
  let safetyNote: string | undefined;

  if (isMinor) {
    adjPct = 0;
    if (input.goal === 'lose_fat') {
      blockedAggressiveLoss = true;
      safetyNote =
        'Calorie deficits are disabled for users under 18. Your plan uses balanced maintenance calories to support healthy growth and activity.';
    } else if (input.goal === 'build_muscle') {
      safetyNote =
        'Under-18 plans stay at balanced maintenance targets rather than structured calorie surpluses. Consult a qualified clinician for individual needs.';
    }
  } else {
    if (input.goal === 'lose_fat') {
      if (isUnderweight) {
        adjPct = 0;
        blockedAggressiveLoss = true;
        safetyNote = validation.reason;
      } else {
        const leanBfThreshold = sex === 'male' ? 12 : sex === 'female' ? 20 : 16;
        const isLeanFrame = bodyFatPct !== undefined ? bodyFatPct < leanBfThreshold || bmi < 19.5 : bmi < 21;
        if (isLeanFrame && rate === 'steady') {
          adjPct = -0.12;
          safetyNote = validation.reason;
        } else {
          adjPct = rate === 'conservative' ? -0.1 : rate === 'steady' ? -0.2 : -0.15;
        }
      }
    } else if (input.goal === 'build_muscle') {
      const highBfThreshold = sex === 'male' ? 27 : sex === 'female' ? 35 : 31;
      const hasElevatedAdiposity = bodyFatPct !== undefined ? bodyFatPct > highBfThreshold : bmi >= 30;
      if (hasElevatedAdiposity && rate === 'steady') {
        adjPct = 0.05;
        safetyNote = validation.reason;
      } else {
        adjPct = rate === 'conservative' ? 0.05 : rate === 'steady' ? 0.1 : 0.075;
      }
    } else if (input.goal === 'maintain') {
      if (rate === 'steady' && !isUnderweight) {
        adjPct = -0.03;
      } else {
        adjPct = 0;
        if (rate === 'steady' && isUnderweight) {
          safetyNote = validation.reason;
        }
      }
    } else if (input.goal === 'recomposition') {
      if (isUnderweight) {
        adjPct = 0;
        if (rate !== 'steady') safetyNote = validation.reason;
      } else {
        adjPct = rate === 'conservative' ? -0.03 : rate === 'steady' ? 0 : -0.05;
      }
    } else {
      adjPct = 0;
    }
  }

  // Final safety guard: prevent any calorie deficit when BMI < 18.5
  if (isUnderweight && adjPct < 0) {
    adjPct = 0;
    blockedAggressiveLoss = true;
  }

  const rawTarget = tdee * (1 + adjPct);
  const roundedTarget = Math.round(rawTarget / 10) * 10;
  const lowCalorieWarningTriggered = roundedTarget < effectiveWarningThreshold;
  const calorieTarget = Math.max(effectiveWarningThreshold, roundedTarget);
  const requiresCalorieReview = calorieTarget > HIGH_CALORIE_REVIEW_THRESHOLD;

  if (lowCalorieWarningTriggered) {
    const lowCalMsg = `Low-calorie warning threshold reached (${effectiveWarningThreshold.toLocaleString()} kcal/day). This threshold is a warning guardrail, not a guaranteed safe minimum for every individual—consider a gentler pace or professional guidance.`;
    safetyNote = safetyNote ? `${safetyNote} ${lowCalMsg}` : lowCalMsg;
  } else if (requiresCalorieReview) {
    const reviewMsg = `Calculated target (${calorieTarget.toLocaleString()} kcal/day) exceeds the ${HIGH_CALORIE_REVIEW_THRESHOLD.toLocaleString()} kcal/day review threshold. Double-check your body measurements and activity level, or review this target with a qualified coach or clinician.`;
    safetyNote = safetyNote ? `${safetyNote} ${reviewMsg}` : reviewMsg;
  }

  const calorieAdjustmentKcal = calorieTarget - tdee;
  const calorieAdjustmentPct = tdee > 0 ? Math.round((calorieAdjustmentKcal / tdee) * 100) : 0;

  // 4. Reference body weight for protein calculation (prevents over-prescribing when BMI >= 30 or BF% elevated)
  let referenceWeightKg = weightKg;
  let usedAdjustedReferenceWeight = false;

  if (bodyFatPct !== undefined) {
    const highBfThreshold = sex === 'male' ? 28 : sex === 'female' ? 36 : 32;
    if (bodyFatPct > highBfThreshold) {
      const leanMass = weightKg * (1 - bodyFatPct / 100);
      const targetFatRatio = sex === 'male' ? 0.2 : sex === 'female' ? 0.28 : 0.24;
      referenceWeightKg = Number(Math.min(weightKg, leanMass / (1 - targetFatRatio)).toFixed(1));
      usedAdjustedReferenceWeight = referenceWeightKg < weightKg - 0.5;
    }
  } else if (bmi >= 30) {
    const upperHealthyWeight = 24.9 * heightM * heightM;
    referenceWeightKg = Number((upperHealthyWeight + 0.35 * (weightKg - upperHealthyWeight)).toFixed(1));
    usedAdjustedReferenceWeight = referenceWeightKg < weightKg - 0.5;
  }

  // 5. Protein (1.7 - 2.1 g/kg of reference weight tuned by goal & selected approach)
  const proteinPerKg =
    input.goal === 'lose_fat'
      ? rate === 'steady'
        ? 2.1
        : 2.0
      : input.goal === 'recomposition'
        ? rate === 'steady'
          ? 2.1
          : rate === 'moderate'
            ? 2.05
            : 2.0
        : input.goal === 'build_muscle'
          ? rate === 'steady'
            ? 2.0
            : 1.9
          : input.goal === 'maintain'
            ? rate === 'steady'
              ? 1.95
              : rate === 'moderate'
                ? 1.8
                : 1.7
            : 1.7;

  const maxProteinFromCalBudget = Math.floor((calorieTarget * 0.4) / 4);
  const proteinTarget = Math.max(
    45,
    Math.min(maxProteinFromCalBudget, Math.round(referenceWeightKg * proteinPerKg))
  );

  // 6. Fat (20% - 35% of calories, minimum >= 0.6 g/kg reference weight)
  const targetFatPct =
    input.goal === 'lose_fat'
      ? 0.25
      : input.goal === 'recomposition'
        ? rate === 'steady'
          ? 0.24
          : 0.26
        : input.goal === 'maintain' && rate === 'moderate'
          ? 0.24
          : 0.27;
  const minFatGrams = Math.max(Math.ceil((calorieTarget * 0.2) / 9), Math.ceil(referenceWeightKg * 0.6));
  const maxFatGrams = Math.floor((calorieTarget * 0.35) / 9);
  const desiredFatGrams = Math.round((calorieTarget * targetFatPct) / 9);
  const fatTarget = Math.max(minFatGrams, Math.min(maxFatGrams, desiredFatGrams));

  // 7. Carbohydrates from remaining energy, reconciled to total calories
  const remainingKcalForCarbs = Math.max(200, calorieTarget - proteinTarget * 4 - fatTarget * 9);
  const carbsTarget = Math.max(50, Math.round(remainingKcalForCarbs / 4));
  const macroCaloriesTotal = proteinTarget * 4 + carbsTarget * 4 + fatTarget * 9;

  const proteinPct = Math.round(((proteinTarget * 4) / Math.max(1, macroCaloriesTotal)) * 100);
  const fatPct = Math.round(((fatTarget * 9) / Math.max(1, macroCaloriesTotal)) * 100);
  const carbsPct = Math.max(0, 100 - proteinPct - fatPct);

  // 8. Dietary fiber (~14 g per 1,000 kcal)
  const fiberTargetG = Math.max(18, Math.min(55, Math.round((calorieTarget / 1000) * 14)));

  // 9. Daily hydration: Base (weight kg × 35 ml) + activity adjustment
  const waterPlan = calculateDailyWaterIntake({
    weightKg,
    activityLevel: input.activityLevel,
  });
  const waterGoalMl = waterPlan.totalMl;
  const hydrationLiters = waterPlan.liters;

  // 10. Pace & explanatory copy
  let expectedWeeklyPaceLabel = 'Weight maintenance (~0 kg/week)';
  if (!isMinor && input.goal === 'lose_fat') {
    const weeklyKg = Number((Math.max(0, (tdee - calorieTarget) * 7) / 7700).toFixed(2));
    expectedWeeklyPaceLabel =
      weeklyKg > 0.05
        ? `Realistic fat-loss pace: ~${Math.max(0.2, weeklyKg)} kg/week`
        : 'Weight maintenance (~0 kg/week)';
  } else if (!isMinor && input.goal === 'build_muscle') {
    const weeklyKg = Number((((calorieTarget - tdee) * 7) / 7700).toFixed(2));
    const approachLabel =
      rate === 'conservative'
        ? 'Lean & gradual surplus'
        : rate === 'steady'
          ? 'Progressive growth surplus'
          : 'Balanced growth surplus';
    expectedWeeklyPaceLabel = `${approachLabel}: +${Math.max(100, calorieAdjustmentKcal)} kcal/day (~${weeklyKg} kg/week)`;
  } else if (!isMinor && input.goal === 'recomposition') {
    expectedWeeklyPaceLabel =
      rate === 'steady'
        ? 'Performance-focused recomposition at maintenance with high protein'
        : rate === 'conservative'
          ? 'Gradual recomposition near maintenance with high protein'
          : 'Balanced recomposition with mild deficit and high protein';
  } else if (!isMinor && input.goal === 'maintain') {
    expectedWeeklyPaceLabel =
      rate === 'moderate'
        ? 'Performance-fueled maintenance with higher carbohydrates'
        : rate === 'steady'
          ? 'Body-composition maintenance with elevated protein'
          : 'Steady weight maintenance (~0 kg/week)';
  }

  return {
    bmr,
    tdee,
    calorieTarget,
    calorieAdjustmentKcal,
    calorieAdjustmentPct,
    proteinTarget,
    carbsTarget,
    fatTarget,
    fiberTargetG,
    waterGoalMl,
    hydrationLiters,
    macroCaloriesTotal,
    macroPercentages: { proteinPct, carbsPct, fatPct },
    bmi,
    referenceWeightKg,
    usedAdjustedReferenceWeight,
    activityLevel: resolvedActivityLevel,
    activityLabel: activityMeta.label,
    activityMultiplier: activityMeta.multiplier,
    calorieFloorApplied: effectiveWarningThreshold,
    calorieWarningThreshold: effectiveWarningThreshold,
    lowCalorieWarningTriggered,
    highCalorieReviewThreshold: HIGH_CALORIE_REVIEW_THRESHOLD,
    requiresCalorieReview,
    isUnderweight,
    isMinor,
    blockedAggressiveLoss,
    safetyNote,
    sexAdjustmentNote,
    expectedWeeklyPaceLabel,
    hydrationNote: `Base intake: ${waterPlan.weightKg} kg × 35 ml (${waterPlan.baseWaterMl} ml) + ${waterPlan.activityBonusMl} ml (${waterPlan.activityLabel}) = ${waterPlan.totalMl} ml/day.`,
    activityExplanation:
      'Your selected activity multiplier reflects your overall daily lifestyle, steps, and structured exercise together—workouts are not added separately to avoid double-counting.',
    calculationVersion: CALCULATION_VERSION,
    disclaimer:
      'These targets are starting estimates based on your information. Your actual requirements may vary.',
  };
}
