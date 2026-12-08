import { matchFoodInCatalog, VERIFIED_INDIAN_FOODS } from '../data/catalog.ts';
import { EXERCISE_LIBRARY_DATA } from '../data/exercises.ts';
import type {
  DietMealSlotItem,
  DietPlan,
  DietPlanDay,
  EquipmentProfile,
  ExerciseDef,
  FoodItem,
  FoodReliabilityLabel,
  MealLog,
  MealSlot,
  PlanExercise,
  TrainerClientIntelligenceReport,
  TrainerCopilotDraft,
  TrainerCopilotExerciseSubPayload,
  TrainerCopilotIntent,
  TrainerCopilotMealAlternativesPayload,
  TrainerCopilotPlanComparisonPayload,
  TrainerCopilotScreenContext,
  TrainerCopilotWeeklyReportPayload,
  TrainerLink,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutPlanDay,
  WorkoutSession,
} from '../types/calotrix.ts';
import {
  estimateFoodFiberG,
  findSmartMealSubstitutions,
  inferPreparationState,
  normalizeDietaryPreference,
  type UserNutritionPreferences,
} from './nutritionIntelligence.ts';
import {
  EXPERIENCE_PROGRAMMING_PROFILES,
  findCatalogMatchByNameOrId,
  findExerciseSubstitutions,
  isExerciseCompatibleWithEquipment,
  normalizeEquipmentProfile,
  normalizeExperienceMode,
} from './workoutIntelligence.ts';

export function createCopilotId(prefix = 'cp'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function inferTrainerCopilotIntent(params: {
  prompt: string;
  explicitIntent?: TrainerCopilotIntent;
  hasClientSelected: boolean;
  screenContext: TrainerCopilotScreenContext;
}): TrainerCopilotIntent {
  if (params.explicitIntent) return params.explicitIntent;
  const p = params.prompt.toLowerCase();

  if (
    p.includes('all my clients') ||
    p.includes('all clients') ||
    p.includes('need attention today') ||
    p.includes('needs attention') ||
    p.includes('roster')
  ) {
    return 'roster_analysis';
  }
  if (p.includes('compare') && (p.includes('plan') || p.includes('workout'))) {
    return 'compare_workout_plans';
  }
  if (p.includes('weekly') && p.includes('report')) {
    return 'weekly_report';
  }
  if (
    (p.includes('message') || p.includes('reply') || p.includes('whatsapp') || p.includes('check-in text')) &&
    (p.includes('draft') || p.includes('write') || p.includes('send') || p.includes('prepare'))
  ) {
    return 'client_message';
  }
  if (
    (p.includes('exercise') || p.includes('lift') || p.includes('squat') || p.includes('press')) &&
    (p.includes('substitut') || p.includes('replace') || p.includes('swap') || p.includes('alternative'))
  ) {
    return 'exercise_substitution';
  }
  if (p.includes('volume') && (p.includes('adjust') || p.includes('increase') || p.includes('reduce') || p.includes('set'))) {
    return 'workout_volume_adjust';
  }
  if (p.includes('replace ingredient') || p.includes('swap ingredient')) {
    return 'diet_ingredient_replace';
  }
  if ((p.includes('adjust') || p.includes('change') || p.includes('raise') || p.includes('lower')) && (p.includes('macro') || p.includes('protein') || p.includes('calorie'))) {
    return 'diet_macro_adjust';
  }
  if (p.includes('meal alternative') || p.includes('alternative meal') || p.includes('swap meal')) {
    return 'diet_meal_alternatives';
  }
  if (p.includes('regenerate') && (p.includes('day') || p.includes('workout'))) {
    return 'workout_section_regen';
  }
  if (p.includes('regenerate') && (p.includes('meal') || p.includes('breakfast') || p.includes('lunch') || p.includes('dinner') || p.includes('diet'))) {
    return 'diet_section_regen';
  }
  if ((p.includes('modify') || p.includes('update')) && (p.includes('meal') || p.includes('breakfast') || p.includes('lunch') || p.includes('dinner'))) {
    return 'diet_meal_modify';
  }
  if (
    p.includes('diet') ||
    p.includes('nutrition plan') ||
    p.includes('meal plan') ||
    params.screenContext === 'diet_builder' && (p.includes('create') || p.includes('build') || p.includes('generate'))
  ) {
    return 'diet_plan';
  }
  if (
    p.includes('workout plan') ||
    p.includes('training plan') ||
    p.includes('split') ||
    p.includes('mesocycle') ||
    (p.includes('update') && p.includes('workout')) ||
    (params.screenContext === 'workout_builder' && (p.includes('create') || p.includes('build') || p.includes('generate')))
  ) {
    return 'workout_plan';
  }
  if (
    p.includes('28 days') ||
    p.includes('not progressing') ||
    p.includes('progress') ||
    p.includes('why is') ||
    p.includes('analyze this client') ||
    p.includes('analyze')
  ) {
    return params.hasClientSelected ? 'client_analysis' : 'roster_analysis';
  }
  if (p.includes('update an existing plan') || p.includes('update existing plan') || p.includes('update plan')) {
    return params.screenContext === 'diet_builder' ? 'diet_plan' : 'workout_plan';
  }
  return params.hasClientSelected ? 'client_analysis' : 'assistant_chat';
}

export function matchWorkoutExerciseWith3d(rawId?: string, rawName?: string): ExerciseDef | null {
  return findCatalogMatchByNameOrId(rawId, rawName, EXERCISE_LIBRARY_DATA);
}

export function attach3dExerciseDemosToDays(days: WorkoutPlanDay[]): {
  days: WorkoutPlanDay[];
  unmatchedExercises: string[];
} {
  const unmatched: string[] = [];
  const nextDays = days.map((day, dIdx) => ({
    ...day,
    dayIndex: Number.isFinite(day.dayIndex) ? day.dayIndex : dIdx,
    exercises: (day.exercises || []).map((ex) => {
      const matched = matchWorkoutExerciseWith3d(ex.exerciseId, ex.name);
      if (!matched) {
        unmatched.push(ex.name);
        return {
          ...ex,
          videoSource: ex.videoSource === 'trainer' ? 'trainer' : 'calotrix_3d',
        } as PlanExercise;
      }
      return {
        ...ex,
        exerciseId: matched.id,
        name: matched.name,
        muscleGroup: matched.muscleGroup || ex.muscleGroup,
        ...(matched.category ? { category: matched.category } : {}),
        ...(matched.movementPattern || ex.movementPattern
          ? { movementPattern: ex.movementPattern || matched.movementPattern }
          : {}),
        ...(ex.whySelected
          ? { whySelected: ex.whySelected }
          : {
              whySelected: `Selected for ${matched.primaryMuscle || matched.targetMuscles[0] || matched.muscleGroup} using ${matched.equipment}.`,
            }),
        videoSource: matched.clipId ? ('calotrix_3d' as const) : ('trainer' as const),
      };
    }),
  }));
  return {
    days: nextDays,
    unmatchedExercises: Array.from(new Set(unmatched)),
  };
}

export function recalculateDietDayTotals(day: DietPlanDay): {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
} {
  return (day.meals || []).reduce(
    (acc, m) => ({
      calories: acc.calories + Math.round(Number(m.calories) || 0),
      protein: Number((acc.protein + (Number(m.protein) || 0)).toFixed(1)),
      carbs: Number((acc.carbs + (Number(m.carbs) || 0)).toFixed(1)),
      fat: Number((acc.fat + (Number(m.fat) || 0)).toFixed(1)),
      fiber: Number((acc.fiber + (Number(m.fiber) || 0)).toFixed(1)),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
  );
}

export function adjustDietPlanMacrosDeterministic(params: {
  days: DietPlanDay[];
  currentTargets: {
    targetKcal: number;
    targetProtein: number;
    targetCarbs: number;
    targetFat: number;
    targetFiberG: number;
  };
  nextTargets: {
    targetKcal?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFat?: number;
    targetFiberG?: number;
  };
  calorieFloor?: number;
}): {
  days: DietPlanDay[];
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  summaryNote: string;
} {
  const floor = Math.max(1200, params.calorieFloor || 1350);
  const nextProtein = Math.max(45, Math.round(params.nextTargets.targetProtein ?? params.currentTargets.targetProtein));
  const nextCarbs = Math.max(40, Math.round(params.nextTargets.targetCarbs ?? params.currentTargets.targetCarbs));
  const nextFat = Math.max(25, Math.round(params.nextTargets.targetFat ?? params.currentTargets.targetFat));
  const macroKcal = nextProtein * 4 + nextCarbs * 4 + nextFat * 9;
  const rawNextKcal = params.nextTargets.targetKcal ?? macroKcal;
  const targetKcal = Math.max(floor, Math.round(rawNextKcal));
  const targetFiberG = Math.max(18, Math.round(params.nextTargets.targetFiberG ?? params.currentTargets.targetFiberG));

  const nextDays = params.days.map((day) => {
    const totals = recalculateDietDayTotals(day);
    const pRatio = totals.protein > 0 ? nextProtein / totals.protein : 1;
    const cRatio = totals.carbs > 0 ? nextCarbs / totals.carbs : 1;
    const fRatio = totals.fat > 0 ? nextFat / totals.fat : 1;

    const scaledMeals: DietMealSlotItem[] = (day.meals || []).map((m) => {
      const protein = Math.max(2, Math.round((Number(m.protein) || 0) * pRatio));
      const carbs = Math.max(2, Math.round((Number(m.carbs) || 0) * cRatio));
      const fat = Math.max(1, Math.round((Number(m.fat) || 0) * fRatio));
      const calories = Math.max(60, Math.round(protein * 4 + carbs * 4 + fat * 9));
      const portionScale = totals.calories > 0 ? Number((targetKcal / totals.calories).toFixed(2)) : 1;
      const coachNote =
        Math.abs(portionScale - 1) >= 0.08
          ? `Portions calibrated (~${portionScale}×) to hit ${targetKcal} kcal / ${nextProtein}g protein.`
          : m.coachNote;
      return {
        ...m,
        calories,
        protein,
        carbs,
        fat,
        ...(coachNote ? { coachNote } : {}),
      };
    });

    return {
      ...day,
      meals: scaledMeals,
    };
  });

  return {
    days: nextDays,
    targetKcal,
    targetProtein: nextProtein,
    targetCarbs: nextCarbs,
    targetFat: nextFat,
    targetFiberG,
    summaryNote: `Adjusted daily plan macros deterministically to ~${targetKcal} kcal (${nextProtein}g P · ${nextCarbs}g C · ${nextFat}g F).`,
  };
}

export function replaceIngredientInDietDraftDeterministic(params: {
  days: DietPlanDay[];
  dayIndex: number;
  mealIndex?: number;
  replaceFrom: string;
  replaceTo?: string;
  preferences?: UserNutritionPreferences;
  catalogFoods?: FoodItem[];
}): {
  days: DietPlanDay[];
  replacedCount: number;
  replacementName: string;
} {
  const foods = params.catalogFoods?.length ? params.catalogFoods : VERIFIED_INDIAN_FOODS;
  const fromLower = params.replaceFrom.trim().toLowerCase();
  const targetDayIdx = Math.max(0, Math.min(params.days.length - 1, params.dayIndex));
  let replacedCount = 0;
  let chosenReplacementName = params.replaceTo?.trim() || '';

  const matchTarget = chosenReplacementName
    ? matchFoodInCatalog(chosenReplacementName, foods).food
    : undefined;

  const nextDays = params.days.map((day, dIdx) => {
    if (dIdx !== targetDayIdx) return day;
    return {
      ...day,
      meals: day.meals.map((meal, mIdx) => {
        const shouldInspect =
          params.mealIndex !== undefined
            ? mIdx === params.mealIndex
            : fromLower
              ? meal.summary.toLowerCase().includes(fromLower)
              : mIdx === 0;
        if (!shouldInspect) return meal;

        let candidate = matchTarget;
        if (!candidate) {
          const subs = findSmartMealSubstitutions({
            sourceName: meal.summary,
            targetCalories: meal.calories,
            targetProtein: meal.protein,
            targetCarbs: meal.carbs,
            targetFat: meal.fat,
            targetFiber: meal.fiber ?? 4,
            slot: meal.slot,
            catalogFoods: foods,
            preferences: {
              ...(params.preferences || {}),
              dislikedFoods: [
                ...((params.preferences?.dislikedFoods || [])),
                ...(fromLower ? [fromLower] : []),
              ],
            },
            limit: 2,
          });
          if (subs[0]?.foodId) {
            candidate = foods.find((f) => f.id === subs[0].foodId);
          }
          if (!candidate && subs[0]) {
            chosenReplacementName = subs[0].name;
            replacedCount += 1;
            return {
              ...meal,
              summary: `${subs[0].name} (${subs[0].servingLabel})`,
              calories: subs[0].calories,
              protein: subs[0].protein,
              carbs: subs[0].carbs,
              fat: subs[0].fat,
              fiber: subs[0].fiber,
              preparationState: subs[0].preparationState,
              reliabilityLabel: subs[0].reliabilityLabel,
              isEstimate: subs[0].isEstimate,
              coachNote: `Swapped "${params.replaceFrom}" → "${subs[0].name}".`,
            };
          }
        }

        if (candidate) {
          chosenReplacementName = `${candidate.name} (${candidate.servingLabel})`;
          replacedCount += 1;
          return {
            ...meal,
            summary: chosenReplacementName,
            calories: candidate.calories,
            protein: candidate.protein,
            carbs: candidate.carbs,
            fat: candidate.fat,
            fiber: estimateFoodFiberG(candidate),
            matchedFoodId: candidate.id,
            preparationState: inferPreparationState(candidate.name, candidate.category),
            reliabilityLabel: (candidate.verified
              ? 'verified_catalog'
              : 'deterministic_estimate') as FoodReliabilityLabel,
            isEstimate: !candidate.verified,
            coachNote: `Replaced "${params.replaceFrom}" with catalog-verified ${candidate.name}.`,
          };
        }

        const nextSummary =
          chosenReplacementName && fromLower
            ? meal.summary.replace(new RegExp(params.replaceFrom, 'ig'), chosenReplacementName)
            : chosenReplacementName || meal.summary;
        replacedCount += 1;
        return {
          ...meal,
          summary: nextSummary,
          coachNote: `Updated ingredient: ${chosenReplacementName || 'modified'}.`,
        };
      }),
    };
  });

  return {
    days: nextDays,
    replacedCount,
    replacementName: chosenReplacementName || 'Matched catalog alternative',
  };
}

export function buildDietMealAlternativesDeterministic(params: {
  dayIndex: number;
  mealIndex: number;
  meal: DietMealSlotItem;
  preferences?: UserNutritionPreferences;
  catalogFoods?: FoodItem[];
}): TrainerCopilotMealAlternativesPayload {
  const foods = params.catalogFoods?.length ? params.catalogFoods : VERIFIED_INDIAN_FOODS;
  const alternatives = findSmartMealSubstitutions({
    sourceName: params.meal.summary,
    targetCalories: params.meal.calories,
    targetProtein: params.meal.protein,
    targetCarbs: params.meal.carbs,
    targetFat: params.meal.fat,
    targetFiber: params.meal.fiber ?? 4,
    slot: params.meal.slot,
    catalogFoods: foods,
    preferences: params.preferences || {},
    limit: 4,
  });

  return {
    dayIndex: params.dayIndex,
    mealIndex: params.mealIndex,
    slot: params.meal.slot,
    sourceMealSummary: params.meal.summary,
    alternatives,
  };
}

export function compareTwoWorkoutPlans(params: {
  planA: { title: string; days: WorkoutPlanDay[] };
  planB: { title: string; days: WorkoutPlanDay[] };
}): TrainerCopilotPlanComparisonPayload {
  const summarizeSets = (days: WorkoutPlanDay[]) => {
    const byMuscle = new Map<string, number>();
    const exerciseNames = new Set<string>();
    let totalSets = 0;
    days.forEach((d) =>
      (d.exercises || []).forEach((ex) => {
        const sets = Math.max(1, Math.round(Number(ex.sets) || 3));
        totalSets += sets;
        const mg = ex.muscleGroup || 'General';
        byMuscle.set(mg, (byMuscle.get(mg) || 0) + sets);
        exerciseNames.add(ex.name);
      })
    );
    return { byMuscle, exerciseNames, totalSets };
  };

  const a = summarizeSets(params.planA.days || []);
  const b = summarizeSets(params.planB.days || []);

  const allMuscles = Array.from(new Set([...a.byMuscle.keys(), ...b.byMuscle.keys()]));
  const muscleGroupDelta = allMuscles
    .map((muscleGroup) => {
      const planASets = a.byMuscle.get(muscleGroup) || 0;
      const planBSets = b.byMuscle.get(muscleGroup) || 0;
      return {
        muscleGroup,
        planASets,
        planBSets,
        deltaSets: planBSets - planASets,
      };
    })
    .sort((x, y) => Math.abs(y.deltaSets) - Math.abs(x.deltaSets));

  const addedExercises = Array.from(b.exerciseNames).filter((name) => !a.exerciseNames.has(name));
  const removedExercises = Array.from(a.exerciseNames).filter((name) => !b.exerciseNames.has(name));
  const weeklyVolumeDiffSets = b.totalSets - a.totalSets;
  const daysCompare = `${params.planA.days.length} days/wk (${a.totalSets} sets) vs ${params.planB.days.length} days/wk (${b.totalSets} sets)`;

  const topShift = muscleGroupDelta[0];
  const recommendations: string[] = [];
  if (weeklyVolumeDiffSets > 12) {
    recommendations.push(
      `Plan B adds +${weeklyVolumeDiffSets} weekly working sets — verify sleep & soreness recovery before transitioning.`
    );
  } else if (weeklyVolumeDiffSets < -10) {
    recommendations.push(
      `Plan B trims ${Math.abs(weeklyVolumeDiffSets)} weekly sets — suitable for a fat-loss cut or deload block.`
    );
  } else {
    recommendations.push(
      `Weekly volume stays closely matched (${weeklyVolumeDiffSets >= 0 ? '+' : ''}${weeklyVolumeDiffSets} sets) for smooth progression.`
    );
  }
  if (topShift && topShift.deltaSets !== 0) {
    recommendations.push(
      `Largest muscle focus change: ${topShift.muscleGroup} (${topShift.planASets} → ${topShift.planBSets} sets).`
    );
  }
  if (addedExercises.length > 0) {
    recommendations.push(`Introduces ${addedExercises.slice(0, 4).join(', ')} — verify client technique in Week 1.`);
  }

  return {
    planATitle: params.planA.title,
    planBTitle: params.planB.title,
    summary: `Compared "${params.planA.title}" vs "${params.planB.title}": ${daysCompare} (net ${weeklyVolumeDiffSets >= 0 ? '+' : ''}${weeklyVolumeDiffSets} weekly sets).`,
    daysCompare,
    weeklyVolumeDiffSets,
    muscleGroupDelta,
    addedExercises,
    removedExercises,
    recommendations,
  };
}

export function adjustWorkoutWeeklyVolumeDeterministic(params: {
  days: WorkoutPlanDay[];
  deltaPct: number;
  experienceMode?: WorkoutExperienceLevel;
}): {
  days: WorkoutPlanDay[];
  beforeTotalSets: number;
  afterTotalSets: number;
  summaryNote: string;
} {
  const mode = params.experienceMode || 'intermediate';
  const profile = EXPERIENCE_PROGRAMMING_PROFILES[mode];
  const factor = Math.max(0.55, Math.min(1.5, 1 + params.deltaPct / 100));

  let beforeTotalSets = 0;
  let afterTotalSets = 0;

  const nextDays = params.days.map((day) => ({
    ...day,
    exercises: day.exercises.map((ex) => {
      const origSets = Math.max(1, Math.round(Number(ex.sets) || 3));
      beforeTotalSets += origSets;
      const rawNext = Math.round(origSets * factor);
      const bounded = Math.max(
        Math.max(1, profile.setsPerExerciseRange[0]),
        Math.min(Math.max(5, profile.setsPerExerciseRange[1] + 1), rawNext)
      );
      const adjusted =
        params.deltaPct > 0 && bounded === origSets && origSets < 6
          ? origSets + 1
          : params.deltaPct < 0 && bounded === origSets && origSets > 2
            ? origSets - 1
            : bounded;
      afterTotalSets += adjusted;
      return {
        ...ex,
        sets: adjusted,
      };
    }),
  }));

  return {
    days: nextDays,
    beforeTotalSets,
    afterTotalSets,
    summaryNote: `Adjusted weekly volume from ${beforeTotalSets} to ${afterTotalSets} sets (${params.deltaPct >= 0 ? '+' : ''}${params.deltaPct}% target).`,
  };
}

export function buildCopilotExerciseSubstitutionPayload(params: {
  targetExerciseName: string;
  dayIndex: number;
  muscleGroup?: string;
  equipmentProfile?: EquipmentProfile;
  experienceMode?: WorkoutExperienceLevel;
  injuries?: string;
  reason?: string;
}): TrainerCopilotExerciseSubPayload {
  const matched = matchWorkoutExerciseWith3d(undefined, params.targetExerciseName);
  const subs = findExerciseSubstitutions({
    targetExercise: {
      exerciseId: matched?.id,
      name: matched?.name || params.targetExerciseName,
      muscleGroup: matched?.muscleGroup || params.muscleGroup || 'Chest',
      sets: 3,
      reps: '8-12',
      restSec: 90,
    },
    equipmentProfile: params.equipmentProfile || 'full_gym',
    experienceMode: params.experienceMode || 'intermediate',
    injuries: params.injuries,
    limit: 4,
  });

  const alternatives: PlanExercise[] = subs.map((s) => ({
    exerciseId: s.exercise.id,
    name: s.exercise.name,
    muscleGroup: s.exercise.muscleGroup,
    sets: 3,
    reps: '8-12',
    restSec: 90,
    movementPattern: s.movementPattern,
    videoSource: s.exercise.clipId ? 'calotrix_3d' : 'trainer',
    notes: s.reason,
  }));

  if (alternatives.length === 0) {
    const fallbackEx = EXERCISE_LIBRARY_DATA[0];
    alternatives.push({
      exerciseId: fallbackEx.id,
      name: fallbackEx.name,
      muscleGroup: fallbackEx.muscleGroup,
      sets: 3,
      reps: '10-12',
      restSec: 90,
      videoSource: fallbackEx.clipId ? 'calotrix_3d' : 'trainer',
    });
  }

  return {
    targetExerciseName: matched?.name || params.targetExerciseName,
    dayIndex: Math.max(0, params.dayIndex),
    reason: params.reason || 'Biomechanically aligned catalog replacement with 3D form demo.',
    selectedAlternativeIndex: 0,
    alternatives,
  };
}

export function buildWeeklyClientReportFromIntelligence(params: {
  report: TrainerClientIntelligenceReport;
}): TrainerCopilotWeeklyReportPayload {
  const { report } = params;
  const wk = report.comparisons.thisWeekVsLastWeek;
  const s = report.sections;

  const wins =
    s.positiveDevelopments.items.length > 0
      ? s.positiveDevelopments.items.slice(0, 4)
      : [s.currentStatus.summary];
  const watchItems =
    s.potentialProblems.items.length > 0
      ? s.potentialProblems.items.slice(0, 4)
      : ['No critical adherence alerts in shared data this week.'];
  const nextWeekPlan =
    s.suggestedCoachingActions.items.length > 0
      ? s.suggestedCoachingActions.items.slice(0, 4)
      : ['Maintain scheduled sessions and verify weekly check-in completion.'];

  const workoutsLine =
    wk.workoutsCurrent !== null
      ? `${wk.workoutsCurrent} workouts completed (${wk.volumeCurrentKg?.toLocaleString() ?? 0} kg)`
      : 'Workouts sharing disabled by client';
  const foodLine =
    wk.wellLoggedDaysCurrent !== null
      ? `${wk.wellLoggedDaysCurrent}/7 complete food days (${wk.avgCaloriesCurrent ?? '—'} kcal avg · ${wk.avgProteinCurrent ?? '—'}g protein)`
      : 'Food sharing disabled by client';

  const summary = `${report.clientName} (${report.clientGoal}) · Period ${wk.periodCurrentLabel}. ${workoutsLine}. ${foodLine}. ${s.weightMeasurementTrends.summary}`;
  const headline = `${report.clientName} Weekly Coaching Report (${wk.periodCurrentLabel})`;

  const shareableSummaryText = [
    headline,
    `Workouts: ${workoutsLine}`,
    `Nutrition: ${foodLine}`,
    `Wins: ${wins.join('; ')}`,
    `Focus Next Week: ${nextWeekPlan.join('; ')}`,
  ].join('\n');

  return {
    clientId: report.clientId,
    clientName: report.clientName,
    periodLabel: wk.periodCurrentLabel,
    headline,
    summary,
    wins,
    watchItems,
    missingDataNotices: report.missingDataSummary,
    nextWeekPlan,
    shareableSummaryText,
  };
}

export interface ClientPersonalizationProfile {
  clientId: string;
  clientName: string;
  goal: string;
  dietType: string;
  isVegetarian: boolean;
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  customizationLevel: 'beginner' | 'advanced';
  experienceMode: WorkoutExperienceLevel;
  equipmentProfile: EquipmentProfile;
  daysPerWeek: number;
  workoutDurationMin: number;
  musclePriorities: string[];
  deloadRecommended: boolean;
  stalledExercises: string[];
  sharedScopesUsed: string[];
  hiddenScopes: string[];
  personalizationFingerprint: string;
}

export function deriveClientPersonalizationProfile(params: {
  link: TrainerLink;
  report?: TrainerClientIntelligenceReport | null;
  activeDietPlan?: DietPlan | null;
  activeWorkoutPlan?: WorkoutPlan | null;
  sharedMeals?: MealLog[];
  sharedWorkouts?: WorkoutSession[];
  instruction?: string;
}): ClientPersonalizationProfile {
  const { link, report, activeDietPlan, activeWorkoutPlan, sharedMeals = [], sharedWorkouts = [] } = params;
  const goalRaw = (link.clientGoal || 'maintain').toLowerCase();
  const goal =
    goalRaw.includes('fat') || goalRaw.includes('lose') || goalRaw.includes('cut')
      ? 'lose_fat'
      : goalRaw.includes('muscle') || goalRaw.includes('bulk') || goalRaw.includes('gain')
        ? 'build_muscle'
        : goalRaw.includes('recomp')
          ? 'recomposition'
          : 'maintain';

  // Derive calorie/macro baseline from active plan or goal heuristics (respecting sharing scopes)
  let targetKcal = activeDietPlan?.targetKcal || (goal === 'lose_fat' ? 1750 : goal === 'build_muscle' ? 2450 : goal === 'recomposition' ? 2050 : 2100);
  if (report?.comparisons.weightAndMeasurements.goalAlignment === 'stalled' && goal === 'lose_fat') {
    targetKcal = Math.max(1450, targetKcal - 150);
  } else if (report?.comparisons.weightAndMeasurements.goalAlignment === 'stalled' && goal === 'build_muscle') {
    targetKcal = Math.min(3400, targetKcal + 200);
  }

  const targetProtein =
    activeDietPlan?.targetProtein ||
    (goal === 'build_muscle' ? 165 : goal === 'recomposition' ? 155 : goal === 'lose_fat' ? 145 : 130);
  const targetFat = activeDietPlan?.targetFat || Math.round((targetKcal * 0.27) / 9);
  const targetCarbs =
    activeDietPlan?.targetCarbs || Math.max(80, Math.round((targetKcal - targetProtein * 4 - targetFat * 9) / 4));
  const targetFiberG = activeDietPlan?.targetFiberG || Math.max(26, Math.round((targetKcal / 1000) * 14));

  // Infer vegetarian preference ONLY from authorized active diet or shared food logs
  let isVegetarian = Boolean(activeDietPlan?.isVegetarian);
  let dietType = activeDietPlan?.intelligenceMeta?.dietType || (isVegetarian ? 'vegetarian' : 'mixed');
  if (link.shareFood && sharedMeals.length > 0 && !activeDietPlan) {
    const hasMeat = sharedMeals.some((m) =>
      /\b(chicken|fish|mutton|prawn|salmon|tuna|turkey)\b/i.test(m.foodName)
    );
    const hasEgg = sharedMeals.some((m) => /\b(egg|omelette|anda)\b/i.test(m.foodName));
    if (!hasMeat && !hasEgg) {
      isVegetarian = true;
      dietType = 'vegetarian';
    } else if (!hasMeat && hasEgg) {
      dietType = 'eggetarian';
    }
  }
  if (params.instruction) {
    const instLower = params.instruction.toLowerCase();
    if (instLower.includes('vegetarian') && !instLower.includes('non')) {
      isVegetarian = true;
      dietType = 'vegetarian';
    }
  }

  // Derive workout experience & days/week ONLY from authorized active workout or shared sessions
  const sharedSessionsCount = link.shareWorkouts ? sharedWorkouts.length : 0;
  const experienceMode: WorkoutExperienceLevel = activeWorkoutPlan?.intelligenceMeta?.experienceMode
    ? activeWorkoutPlan.intelligenceMeta.experienceMode
    : normalizeExperienceMode(
        activeWorkoutPlan?.level || (sharedSessionsCount >= 12 ? 'intermediate' : 'beginner')
      );
  const equipmentProfile: EquipmentProfile = activeWorkoutPlan?.intelligenceMeta?.equipmentProfile
    ? activeWorkoutPlan.intelligenceMeta.equipmentProfile
    : normalizeEquipmentProfile(undefined, goalRaw.includes('home') ? 'home dumbbells' : 'full gym');

  const daysPerWeek = Math.max(
    3,
    Math.min(
      6,
      activeWorkoutPlan?.days?.length || (experienceMode === 'beginner' ? 3 : experienceMode === 'advanced' ? 5 : 4)
    )
  );
  const workoutDurationMin = activeWorkoutPlan?.days?.[0]?.durationMin || (daysPerWeek <= 3 ? 45 : 55);

  const musclePriorities: string[] =
    goal === 'build_muscle'
      ? ['Chest', 'Back', 'Legs']
      : goal === 'lose_fat'
        ? ['Full Body', 'Legs', 'Core']
        : ['Back', 'Shoulders', 'Legs'];

  const deloadRecommended = Boolean(link.shareWorkouts && report?.progressionHighlights.deloadRecommended);
  const stalledExercises = link.shareWorkouts
    ? (report?.progressionHighlights.stalledExercises || []).map((s) => s.exerciseName)
    : [];

  const sharedScopesUsed = [
    link.shareFood && 'food',
    link.shareWorkouts && 'workouts',
    link.shareWeight && 'weight',
    link.sharePhotos && 'photos',
  ].filter(Boolean) as string[];
  const hiddenScopes = [
    !link.shareFood && 'food',
    !link.shareWorkouts && 'workouts',
    !link.shareWeight && 'weight',
    !link.sharePhotos && 'photos',
  ].filter(Boolean) as string[];

  const customizationLevel: 'beginner' | 'advanced' =
    experienceMode === 'advanced' || experienceMode === 'intermediate' ? 'advanced' : 'beginner';

  return {
    clientId: link.clientId,
    clientName: link.clientName,
    goal,
    dietType: normalizeDietaryPreference(dietType),
    isVegetarian,
    targetKcal,
    targetProtein,
    targetCarbs,
    targetFat,
    targetFiberG,
    customizationLevel,
    experienceMode,
    equipmentProfile,
    daysPerWeek,
    workoutDurationMin,
    musclePriorities,
    deloadRecommended,
    stalledExercises,
    sharedScopesUsed,
    hiddenScopes,
    personalizationFingerprint: `${link.clientId}:${goal}:${dietType}:${targetKcal}kcal:${experienceMode}:${daysPerWeek}d`,
  };
}

export function buildRosterAttentionSummary(params: {
  clients: Array<{
    link: TrainerLink;
    report: TrainerClientIntelligenceReport;
  }>;
}): {
  reply: string;
  knownFactsUsed: string[];
} {
  if (params.clients.length === 0) {
    return {
      reply: 'You have no active linked clients yet. Invite clients from Clients or Invite Client to begin coaching.',
      knownFactsUsed: ['Active roster count: 0'],
    };
  }

  const ranked = [...params.clients].sort((a, b) => {
    const scoreA = a.report.attentionSignals.reduce((s, x) => s + x.priorityScore, 0);
    const scoreB = b.report.attentionSignals.reduce((s, x) => s + x.priorityScore, 0);
    return scoreB - scoreA;
  });

  const needingAttention = ranked.filter((c) => c.report.attentionSignals.length > 0);
  const lines = ranked.slice(0, 8).map((c) => {
    const topSig = c.report.attentionSignals[0];
    const hiddenNote =
      c.report.hiddenScopes.length > 0
        ? ` (hidden scopes: ${c.report.hiddenScopes.join(', ')})`
        : '';
    return topSig
      ? `• ${c.link.clientName} (${c.link.clientGoal || 'fitness'}): ${topSig.title} — ${topSig.detail} [${topSig.periodLabel}]${hiddenNote}`
      : `• ${c.link.clientName} (${c.link.clientGoal || 'fitness'}): On track across shared logs${hiddenNote}`;
  });

  const reply = [
    `Analyzed ${params.clients.length} active client${params.clients.length > 1 ? 's' : ''} (${needingAttention.length} flagged for attention today; private notes excluded):`,
    ...lines,
  ].join('\n');

  return {
    reply,
    knownFactsUsed: ranked.slice(0, 6).map(
      (c) => `${c.link.clientName}: ${c.report.attentionSignals.length} signal(s)`
    ),
  };
}

export function buildDeterministicClientDietPlanFallback(params: {
  profile: ClientPersonalizationProfile;
  mealsPerDay?: number;
  basedOnPlan?: DietPlan | null;
}): DietPlanDay[] {
  const count = Math.max(3, Math.min(6, params.mealsPerDay || 4));
  const slotDefs: Array<{ slot: MealSlot; slotLabel: string; timeLabel: string; share: number }> =
    count === 3
      ? [
          { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am', share: 0.28 },
          { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm', share: 0.38 },
          { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:00 pm', share: 0.34 },
        ]
      : count === 5
        ? [
            { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:00 am', share: 0.22 },
            { slot: 'mid_morning', slotLabel: 'Mid-Morning', timeLabel: '11:00 am', share: 0.14 },
            { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm', share: 0.28 },
            { slot: 'snack', slotLabel: 'Snack', timeLabel: '5:00 pm', share: 0.14 },
            { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:30 pm', share: 0.22 },
          ]
        : [
            { slot: 'breakfast', slotLabel: 'Breakfast', timeLabel: '8:30 am', share: 0.25 },
            { slot: 'lunch', slotLabel: 'Lunch', timeLabel: '1:30 pm', share: 0.33 },
            { slot: 'snack', slotLabel: 'Snack', timeLabel: '5:00 pm', share: 0.15 },
            { slot: 'dinner', slotLabel: 'Dinner', timeLabel: '8:30 pm', share: 0.27 },
          ];

  const prefs: UserNutritionPreferences = {
    dietType: params.profile.dietType,
  };

  const meals: DietMealSlotItem[] = slotDefs.map((s, idx) => {
    const tCal = Math.round(params.profile.targetKcal * s.share);
    const tProt = Math.round(params.profile.targetProtein * s.share);
    const tCarb = Math.round(params.profile.targetCarbs * s.share);
    const tFat = Math.round(params.profile.targetFat * s.share);
    const tFib = Math.round(params.profile.targetFiberG * s.share);

    const candidate = findSmartMealSubstitutions({
      sourceName: `${params.profile.clientId}-${params.profile.goal}-${s.slot}-${idx}`,
      targetCalories: tCal,
      targetProtein: tProt,
      targetCarbs: tCarb,
      targetFat: tFat,
      targetFiber: tFib,
      slot: s.slot,
      catalogFoods: VERIFIED_INDIAN_FOODS,
      preferences: prefs,
      limit: 2,
    });

    const primary = candidate[0];
    const alt = candidate[1];
    return {
      slot: s.slot,
      slotLabel: s.slotLabel,
      timeLabel: s.timeLabel,
      summary: primary ? `${primary.name} (${primary.servingLabel})` : `${s.slotLabel} Balanced Plate`,
      calories: primary?.calories ?? tCal,
      protein: primary?.protein ?? tProt,
      carbs: primary?.carbs ?? tCarb,
      fat: primary?.fat ?? tFat,
      fiber: primary?.fiber ?? tFib,
      ...(primary?.foodId ? { matchedFoodId: primary.foodId } : {}),
      preparationState: primary?.preparationState || 'cooked',
      reliabilityLabel: primary?.reliabilityLabel || 'verified_catalog',
      isEstimate: primary ? primary.isEstimate : false,
      ...(alt ? { alternatives: [`${alt.name} (${alt.servingLabel})`] } : {}),
    };
  });

  const adjusted = adjustDietPlanMacrosDeterministic({
    days: [{ dayIndex: 0, label: `Day 1 · ${params.profile.clientName}`, meals }],
    currentTargets: {
      targetKcal: params.profile.targetKcal,
      targetProtein: params.profile.targetProtein,
      targetCarbs: params.profile.targetCarbs,
      targetFat: params.profile.targetFat,
      targetFiberG: params.profile.targetFiberG,
    },
    nextTargets: {
      targetKcal: params.profile.targetKcal,
      targetProtein: params.profile.targetProtein,
      targetCarbs: params.profile.targetCarbs,
      targetFat: params.profile.targetFat,
      targetFiberG: params.profile.targetFiberG,
    },
  });

  return adjusted.days;
}

export function buildDeterministicClientWorkoutPlanFallback(params: {
  profile: ClientPersonalizationProfile;
  weeksCount?: number;
}): WorkoutPlanDay[] {
  const { profile } = params;
  const splitTemplates: Array<{ label: string; focus: string; muscles: string[] }> =
    profile.daysPerWeek <= 3
      ? [
          { label: 'Day 1 · Full Body A', focus: 'Chest, Back & Quads', muscles: ['Chest', 'Back', 'Legs'] },
          { label: 'Day 2 · Full Body B', focus: 'Shoulders, Posterior Chain & Core', muscles: ['Shoulders', 'Legs', 'Core'] },
          { label: 'Day 3 · Full Body C', focus: 'Hypertrophy & Arms', muscles: ['Chest', 'Back', 'Arms'] },
        ]
      : [
          { label: 'Day 1 · Upper Push', focus: 'Chest & Shoulders', muscles: ['Chest', 'Shoulders', 'Arms'] },
          { label: 'Day 2 · Lower Strength', focus: 'Quads & Posterior Chain', muscles: ['Legs', 'Core'] },
          { label: 'Day 3 · Upper Pull', focus: 'Back & Biceps', muscles: ['Back', 'Arms'] },
          { label: 'Day 4 · Conditioning & Hypertrophy', focus: profile.musclePriorities.join(', '), muscles: ['Legs', 'Shoulders', 'Core'] },
          { label: 'Day 5 · Priority Volume', focus: profile.musclePriorities[0] || 'Upper Body', muscles: ['Chest', 'Back', 'Arms'] },
        ];

  const days = splitTemplates.slice(0, profile.daysPerWeek).map((tpl, dIdx) => {
    const setsBase = profile.deloadRecommended
      ? 2
      : profile.experienceMode === 'beginner'
        ? 3
        : profile.experienceMode === 'advanced'
          ? 4
          : 3;
    const picked: PlanExercise[] = [];
    for (const mg of tpl.muscles) {
      const candidate =
        EXERCISE_LIBRARY_DATA.find(
          (ex) =>
            ex.muscleGroup === mg &&
            isExerciseCompatibleWithEquipment(ex, profile.equipmentProfile) &&
            (profile.experienceMode !== 'beginner' || ex.difficulty !== 'Advanced') &&
            !picked.some((p) => p.name === ex.name) &&
            !profile.stalledExercises.some((st) => st.toLowerCase() === ex.name.toLowerCase())
        ) ||
        EXERCISE_LIBRARY_DATA.find(
          (ex) =>
            ex.muscleGroup === mg &&
            isExerciseCompatibleWithEquipment(ex, profile.equipmentProfile) &&
            !picked.some((p) => p.name === ex.name)
        ) ||
        EXERCISE_LIBRARY_DATA.find((ex) => ex.muscleGroup === mg && !picked.some((p) => p.name === ex.name));
      if (candidate) {
        picked.push({
          exerciseId: candidate.id,
          name: candidate.name,
          muscleGroup: candidate.muscleGroup,
          ...(candidate.category ? { category: candidate.category } : {}),
          sets: setsBase,
          reps: profile.goal === 'build_muscle' ? '8-10' : '10-12',
          restSec: profile.goal === 'lose_fat' ? 60 : 90,
          whySelected: `Selected for ${candidate.primaryMuscle || candidate.muscleGroup} (${candidate.equipment}) tuned to ${profile.experienceMode} recovery capacity.`,
          videoSource: candidate.clipId ? 'calotrix_3d' : 'trainer',
        });
      }
    }
    return {
      dayIndex: dIdx,
      label: tpl.label,
      focus: tpl.focus,
      durationMin: profile.workoutDurationMin,
      exercises: picked,
    };
  });

  return attach3dExerciseDemosToDays(days).days;
}
