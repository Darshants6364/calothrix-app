import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_LEVEL_META,
  calculateDailyWaterIntake,
  calculateNutritionPlan,
  cmToFeetInches,
  feetInchesToCm,
  inferActivityLevel,
  kgToLbs,
  lbsToKg,
  validateGoalPreference,
} from './nutritionCalculator.ts';

describe('Scientific nutrition calculation engine', () => {
  it('computes Mifflin-St Jeor BMR accurately for male and female', () => {
    const male = calculateNutritionPlan({
      ageYears: 30,
      sex: 'male',
      heightCm: 178,
      weightKg: 80,
      goal: 'maintain',
      activityLevel: 'sedentary',
    });
    // 10*80 + 6.25*178 - 5*30 + 5 = 800 + 1112.5 - 150 + 5 = 1767.5 -> 1768
    expect(male.bmr).toBe(1768);
    expect(male.tdee).toBe(Math.round(1768 * 1.2));

    const female = calculateNutritionPlan({
      ageYears: 28,
      sex: 'female',
      heightCm: 165,
      weightKg: 62,
      goal: 'maintain',
      activityLevel: 'sedentary',
    });
    // 10*62 + 6.25*165 - 5*28 - 161 = 620 + 1031.25 - 140 - 161 = 1350.25 -> 1350
    expect(female.bmr).toBe(1350);
  });

  it('uses an estimated midpoint BMR constant (-78) and clarifies it is not a separately validated formula', () => {
    const res = calculateNutritionPlan({
      ageYears: 30,
      sex: 'other',
      heightCm: 170,
      weightKg: 70,
      goal: 'maintain',
      activityLevel: 'moderately_active',
    });
    // 10*70 + 6.25*170 - 5*30 - 78 = 700 + 1062.5 - 150 - 78 = 1534.5 -> 1535
    expect(res.bmr).toBe(1535);
    expect(res.sexAdjustmentNote).toMatch(/midpoint/i);
    expect(res.sexAdjustmentNote).toMatch(/not a separately validated/i);
  });

  it('applies each activity multiplier cleanly without double-counting workouts', () => {
    const levels = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extremely_active'] as const;
    const tdees = levels.map((lvl) =>
      calculateNutritionPlan({
        ageYears: 29,
        sex: 'male',
        heightCm: 175,
        weightKg: 75,
        goal: 'maintain',
        activityLevel: lvl,
        workoutsPerWeek: 5,
      })
    );
    tdees.forEach((plan, idx) => {
      expect(plan.activityMultiplier).toBe(ACTIVITY_LEVEL_META[levels[idx]].multiplier);
      expect(plan.tdee).toBe(Math.round(plan.bmr * plan.activityMultiplier));
      expect(plan.activityExplanation).toMatch(/double-counting/i);
    });
    const deskLifter = inferActivityLevel({
      trainingDaysPerWeek: 5,
      dailyStepsAvg: 3500,
      workoutDurationMin: 60,
    });
    const activeWalker = inferActivityLevel({
      trainingDaysPerWeek: 2,
      dailyStepsAvg: 11500,
      workoutDurationMin: 45,
    });
    expect(deskLifter).toBe('moderately_active');
    expect(activeWalker).toBe('moderately_active');
  });

  it('applies fat-loss deficits, +10% progressive muscle surplus, and mild recomposition adjustment', () => {
    const base = {
      ageYears: 27,
      sex: 'male' as const,
      heightCm: 176,
      weightKg: 76,
      activityLevel: 'moderately_active' as const,
    };

    const lose = calculateNutritionPlan({ ...base, goal: 'lose_fat', progressRate: 'moderate' });
    const gain = calculateNutritionPlan({ ...base, goal: 'build_muscle', progressRate: 'moderate' });
    const progGain = calculateNutritionPlan({ ...base, goal: 'build_muscle', progressRate: 'steady' });
    const recomp = calculateNutritionPlan({ ...base, goal: 'recomposition' });
    const maintain = calculateNutritionPlan({ ...base, goal: 'maintain' });

    expect(lose.calorieTarget).toBeLessThan(maintain.calorieTarget);
    expect(lose.calorieAdjustmentPct).toBeCloseTo(-15, 0);
    expect(gain.calorieTarget).toBeGreaterThan(maintain.calorieTarget);
    expect(gain.calorieAdjustmentPct).toBeGreaterThanOrEqual(7);
    expect(gain.calorieAdjustmentPct).toBeLessThanOrEqual(8);
    expect(progGain.calorieAdjustmentPct).toBe(10);
    expect(recomp.calorieTarget).toBeLessThanOrEqual(maintain.calorieTarget);
    expect(recomp.calorieTarget).toBeGreaterThan(lose.calorieTarget);
  });

  it('prevents deficits for underweight BMI (< 18.5), treats 1200/1350/1500 as warning thresholds, and flags >4500 kcal for review instead of capping', () => {
    const smallFemale = calculateNutritionPlan({
      ageYears: 32,
      sex: 'female',
      heightCm: 148,
      weightKg: 43,
      goal: 'lose_fat',
      progressRate: 'steady',
      activityLevel: 'sedentary',
    });
    expect(smallFemale.calorieTarget).toBeGreaterThanOrEqual(1200);
    expect(smallFemale.calorieWarningThreshold).toBe(1200);
    expect(smallFemale.lowCalorieWarningTriggered).toBe(true);
    expect(smallFemale.safetyNote).toMatch(/warning threshold/i);
    expect(smallFemale.safetyNote).toMatch(/not a guaranteed safe minimum/i);

    const underweightLose = calculateNutritionPlan({
      ageYears: 25,
      sex: 'female',
      heightCm: 170,
      weightKg: 50, // BMI 17.3
      goal: 'lose_fat',
      progressRate: 'steady',
      activityLevel: 'moderately_active',
    });
    expect(underweightLose.isUnderweight).toBe(true);
    expect(underweightLose.blockedAggressiveLoss).toBe(true);
    expect(underweightLose.calorieAdjustmentKcal).toBeGreaterThanOrEqual(-5);

    const highEnergyAthlete = calculateNutritionPlan({
      ageYears: 24,
      sex: 'male',
      heightCm: 195,
      weightKg: 112,
      bodyFatPct: 14,
      goal: 'build_muscle',
      progressRate: 'steady',
      activityLevel: 'extremely_active',
    });
    // Muscular 14% BF athlete is not treated as elevated adiposity -> gets full +10% surplus, >4500 kcal without silent cap
    expect(highEnergyAthlete.calorieAdjustmentPct).toBe(10);
    expect(highEnergyAthlete.calorieTarget).toBeGreaterThan(4500);
    expect(highEnergyAthlete.requiresCalorieReview).toBe(true);
    expect(highEnergyAthlete.safetyNote).toMatch(/review threshold/i);

    const minor = calculateNutritionPlan({
      ageYears: 16,
      sex: 'male',
      heightCm: 170,
      weightKg: 65,
      goal: 'lose_fat',
      progressRate: 'steady',
      activityLevel: 'lightly_active',
    });
    expect(minor.isMinor).toBe(true);
    expect(minor.blockedAggressiveLoss).toBe(true);
    expect(minor.calorieTarget).toBeGreaterThanOrEqual(1600);
    expect(minor.calorieTarget).toBeGreaterThanOrEqual(minor.tdee - 10);
  });

  it('adjusts reference body weight for elevated BMI/body-fat so protein is not over-prescribed', () => {
    const highWeight = calculateNutritionPlan({
      ageYears: 35,
      sex: 'male',
      heightCm: 175,
      weightKg: 130,
      goal: 'lose_fat',
      progressRate: 'moderate',
      activityLevel: 'lightly_active',
    });
    expect(highWeight.bmi).toBeGreaterThan(35);
    expect(highWeight.usedAdjustedReferenceWeight).toBe(true);
    expect(highWeight.referenceWeightKg).toBeLessThan(130);
    // Protein should be tied to reference weight (~2g/kg ref), not 260g total weight
    expect(highWeight.proteinTarget).toBeLessThan(230);
    expect(highWeight.proteinTarget).toBeGreaterThanOrEqual(140);
  });

  it('keeps macro energy consistent, meets fat minimum floor, computes fiber (~14g/1000 kcal) & hydration (30-35 ml/kg)', () => {
    const plan = calculateNutritionPlan({
      ageYears: 26,
      sex: 'female',
      heightCm: 164,
      weightKg: 60,
      goal: 'build_muscle',
      progressRate: 'moderate',
      activityLevel: 'moderately_active',
    });

    const macroEnergy = plan.proteinTarget * 4 + plan.carbsTarget * 4 + plan.fatTarget * 9;
    expect(Math.abs(macroEnergy - plan.calorieTarget)).toBeLessThanOrEqual(12);
    expect(plan.fatTarget).toBeGreaterThanOrEqual(Math.ceil(plan.referenceWeightKg * 0.6));
    expect(plan.macroPercentages.proteinPct + plan.macroPercentages.carbsPct + plan.macroPercentages.fatPct).toBe(100);

    // Fiber ~ 14g per 1000 kcal
    const expectedFiber = Math.round((plan.calorieTarget / 1000) * 14);
    expect(plan.fiberTargetG).toBe(expectedFiber);

    // Base = 60 kg × 35 ml = 2100 ml; Moderate (+350 ml) -> 2450 ml
    expect(plan.waterGoalMl).toBe(2450);
    expect(plan.hydrationLiters).toBe(2.5);
  });

  it('computes personalized daily water intake as body weight (kg) × 35 ml plus exact activity adjustments', () => {
    const sedentary = calculateDailyWaterIntake({ weightKg: 70, activityLevel: 'sedentary' });
    const light = calculateDailyWaterIntake({ weightKg: 70, activityLevel: 'lightly_active' });
    const moderate = calculateDailyWaterIntake({ weightKg: 70, activityLevel: 'moderately_active' });
    const active = calculateDailyWaterIntake({ weightKg: 70, activityLevel: 'very_active' });
    const veryActive = calculateDailyWaterIntake({ weightKg: 70, activityLevel: 'extremely_active' });

    expect(sedentary.baseWaterMl).toBe(2450);
    expect(sedentary.activityBonusMl).toBe(0);
    expect(sedentary.totalMl).toBe(2450);

    expect(light.activityBonusMl).toBe(250);
    expect(light.totalMl).toBe(2700);

    expect(moderate.activityBonusMl).toBe(350);
    expect(moderate.totalMl).toBe(2800);

    expect(active.activityBonusMl).toBe(500);
    expect(active.totalMl).toBe(2950);

    expect(veryActive.activityBonusMl).toBe(750);
    expect(veryActive.totalMl).toBe(3200);

    const plan = calculateNutritionPlan({
      ageYears: 28,
      sex: 'male',
      heightCm: 175,
      weightKg: 80,
      goal: 'maintain',
      activityLevel: 'very_active',
    });
    // 80 * 35 + 500 = 2800 + 500 = 3300 ml
    expect(plan.waterGoalMl).toBe(3300);
    expect(plan.hydrationLiters).toBe(3.3);
    expect(plan.hydrationNote).toContain('80 kg × 35 ml');
    expect(plan.hydrationNote).toContain('500 ml');
  });

  it('tunes targets by goal-specific preferences and recommends safer paces when metrics mismatch', () => {
    const base = {
      ageYears: 28,
      sex: 'male' as const,
      heightCm: 178,
      weightKg: 76,
      activityLevel: 'moderately_active' as const,
    };

    const leanGain = calculateNutritionPlan({ ...base, goal: 'build_muscle', progressRate: 'conservative' });
    const progGain = calculateNutritionPlan({ ...base, goal: 'build_muscle', progressRate: 'steady' });
    expect(progGain.calorieTarget).toBeGreaterThan(leanGain.calorieTarget);

    const maintWeight = calculateNutritionPlan({ ...base, goal: 'maintain', progressRate: 'conservative' });
    const maintPerf = calculateNutritionPlan({ ...base, goal: 'maintain', progressRate: 'moderate' });
    const maintComp = calculateNutritionPlan({ ...base, goal: 'maintain', progressRate: 'steady' });
    expect(maintPerf.carbsTarget).toBeGreaterThan(maintWeight.carbsTarget);
    expect(maintComp.proteinTarget).toBeGreaterThan(maintWeight.proteinTarget);
    expect(maintComp.calorieTarget).toBeLessThan(maintWeight.calorieTarget);

    const leanCheck = validateGoalPreference({
      ageYears: 25,
      sex: 'male',
      heightCm: 180,
      weightKg: 62, // BMI ~19.1
      goal: 'lose_fat',
      progressRate: 'steady',
      activityLevel: 'moderately_active',
    });
    expect(leanCheck.suitable).toBe(false);
    expect(leanCheck.recommendedRate).toBe('conservative');
  });

  it('converts imperial/metric units consistently', () => {
    expect(feetInchesToCm(5, 10)).toBe(178);
    expect(cmToFeetInches(178)).toEqual({ feet: 5, inches: 10 });
    expect(lbsToKg(154)).toBeCloseTo(69.9, 1);
    expect(kgToLbs(70)).toBeCloseTo(154.3, 1);
  });
});
