import { Type } from '@google/genai';
import { EXERCISE_LIBRARY_DATA } from '../../src/data/exercises.ts';
import { VERIFIED_INDIAN_FOODS_DATA } from '../../src/data/indianFoods.ts';
import {
  CONTRACT_GOALS,
  CONTRACT_PROGRESS_RATES,
  fail,
  isPlainObject,
  ok,
  validateAiAssistantChatRequest,
  validateAiAssistantChatResponse,
} from '../../src/shared/contracts/index.ts';
import {
  SAFETY_CALORIE_FLOORS,
  type ActivityLevel,
  type AiAssistantContextSummary,
  type AiAssistantDraft,
  type AiAssistantDraftType,
  type BiologicalSex,
  type DietPlan,
  type FitnessGoal,
  type MealLog,
  type ProgressLog,
  type ProgressRate,
  type TrainingType,
  type UserProfile,
  type WaterLog,
  type WeeklyCheckIn,
  type WorkoutPlan,
  type WorkoutSession,
} from '../../src/types/calotrix.ts';
import {
  calculateNutritionPlan,
  FITNESS_GOAL_META,
  TRAINING_TYPE_META,
} from '../../src/utils/nutritionCalculator.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildAssistantChatPrompt } from '../ai/prompts.ts';
import {
  decodeFirestoreFields,
  fetchFirestoreDocRest,
  runFirestoreQueryRest,
  type FirestoreFields,
} from '../config/firebaseRest.ts';
import { matchCatalogExercise } from './workoutService.ts';

function isoDateShift(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function toSafeString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback;
}

function toSafeNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function timestampSortVal(v: unknown): number {
  if (typeof v === 'string' && v) {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

export interface PersonalContextSnapshot {
  profile: Partial<UserProfile>;
  localDate: string;
  isMinor: boolean;
  isUnderweight: boolean;
  bmi: number | null;
  calorieFloorApplied: number;
  contextSummary: AiAssistantContextSummary;
  profileBlock: string;
  todayNutritionBlock: string;
  activeDietPlanBlock: string;
  activeWorkoutPlanBlock: string;
  workoutHistoryBlock: string;
  progressTrendsBlock: string;
  weeklyComparisonBlock: string;
  missingFields: string[];
}

export interface RawUserContextDocs {
  profileDoc: Record<string, unknown> | null;
  mealLogs: Array<Record<string, unknown>>;
  waterLogs: Array<Record<string, unknown>>;
  dietPlans: Array<Record<string, unknown>>;
  workoutPlans: Array<Record<string, unknown>>;
  workoutSessions: Array<Record<string, unknown>>;
  progressLogs: Array<Record<string, unknown>>;
  weeklyCheckIns: Array<Record<string, unknown>>;
  localDate?: string;
}

export function buildPersonalContextFromDocs(input: RawUserContextDocs): PersonalContextSnapshot {
  const p = input.profileDoc || {};
  const today =
    input.localDate && /^\d{4}-\d{2}-\d{2}$/.test(input.localDate)
      ? input.localDate
      : new Date().toISOString().slice(0, 10);

  const sexRaw = toSafeString(p.sex, 'other');
  const sex: BiologicalSex = sexRaw === 'male' || sexRaw === 'female' ? sexRaw : 'other';
  const birthYear = toSafeNum(p.birthYear);
  const currentYear = new Date().getFullYear();
  const age = birthYear && birthYear >= 1920 && birthYear <= currentYear ? currentYear - birthYear : null;
  const isMinor = age !== null && age < 18;

  const weightKgProfile = toSafeNum(p.weightKg);
  const heightCm = toSafeNum(p.heightCm);
  const targetWeightKg = toSafeNum(p.targetWeightKg);

  // Progress logs sorted newest first
  const progressLogs = ([...input.progressLogs] as Array<Partial<ProgressLog>>)
    .filter((l) => typeof l.logDate === 'string' && typeof l.weightKg === 'number')
    .sort((a, b) => String(b.logDate || '').localeCompare(String(a.logDate || '')));

  const latestProgress = progressLogs[0];
  const latestWeightKg = toSafeNum(latestProgress?.weightKg) ?? weightKgProfile;

  const bmi =
    latestWeightKg && heightCm && heightCm > 0
      ? Number((latestWeightKg / Math.pow(heightCm / 100, 2)).toFixed(1))
      : null;
  const isUnderweight = bmi !== null && bmi < 18.5;

  const baseFloor = SAFETY_CALORIE_FLOORS[sex] ?? SAFETY_CALORIE_FLOORS.other;
  const calorieFloorApplied = isMinor ? Math.max(baseFloor, 1600) : baseFloor;

  const goalRaw = toSafeString(p.goal, 'maintain') as FitnessGoal;
  const goalLabel = FITNESS_GOAL_META[goalRaw]?.label || toSafeString(p.goal, 'Not set');
  const progressRate = toSafeString(p.progressRate, 'moderate') as ProgressRate;
  const activityLevel = toSafeString(p.activityLevel, 'moderately_active') as ActivityLevel;
  const trainingType = toSafeString(p.trainingType, 'strength') as TrainingType;
  const trainingLabel = TRAINING_TYPE_META[trainingType]?.label || trainingType;

  const calorieTarget = Math.max(
    calorieFloorApplied,
    Math.round(toSafeNum(p.calorieTarget) ?? 2000)
  );
  const proteinTarget = Math.round(toSafeNum(p.proteinTarget) ?? 130);
  const carbsTarget = Math.round(toSafeNum(p.carbsTarget) ?? 220);
  const fatTarget = Math.round(toSafeNum(p.fatTarget) ?? 65);
  const fiberTargetG = Math.round(toSafeNum(p.fiberTargetG) ?? 28);
  const waterGoalMl = Math.round(toSafeNum(p.waterGoalMl) ?? 2500);

  // Filter mealLogs excluding 'planned'
  const mealLogs = ([...input.mealLogs] as Array<Partial<MealLog>>)
    .filter((m) => m.status !== 'planned' && typeof m.logDate === 'string')
    .sort((a, b) => String(b.logDate || '').localeCompare(String(a.logDate || '')));

  const todayMeals = mealLogs.filter((m) => m.logDate === today);
  const todayCalories = Math.round(todayMeals.reduce((s, m) => s + (Number(m.calories) || 0), 0));
  const todayProtein = Number(todayMeals.reduce((s, m) => s + (Number(m.protein) || 0), 0).toFixed(1));
  const todayCarbs = Number(todayMeals.reduce((s, m) => s + (Number(m.carbs) || 0), 0).toFixed(1));
  const todayFat = Number(todayMeals.reduce((s, m) => s + (Number(m.fat) || 0), 0).toFixed(1));

  const remainingCalories = Math.max(0, calorieTarget - todayCalories);
  const remainingProtein = Math.max(0, Math.round(proteinTarget - todayProtein));

  const waterLogs = input.waterLogs as Array<Partial<WaterLog>>;
  const todayWater = waterLogs.find((w) => w.logDate === today);
  const todayWaterMl = Math.round(Number(todayWater?.amountMl) || 0);

  // This 7d vs previous 7d
  const weekStart = isoDateShift(today, -6);
  const prevWeekStart = isoDateShift(today, -13);
  const prevWeekEnd = isoDateShift(today, -7);

  const summarizeFoodWindow = (startIso: string, endIso: string) => {
    const inRange = mealLogs.filter((m) => {
      const d = String(m.logDate || '');
      return d >= startIso && d <= endIso;
    });
    const byDate = new Map<string, { kcal: number; protein: number }>();
    for (const m of inRange) {
      const d = String(m.logDate || '');
      const cur = byDate.get(d) || { kcal: 0, protein: 0 };
      cur.kcal += Number(m.calories) || 0;
      cur.protein += Number(m.protein) || 0;
      byDate.set(d, cur);
    }
    const loggedDays = Array.from(byDate.values()).filter((x) => x.kcal > 0);
    const daysCount = loggedDays.length;
    const avgKcal = daysCount
      ? Math.round(loggedDays.reduce((s, x) => s + x.kcal, 0) / daysCount)
      : 0;
    const avgProtein = daysCount
      ? Math.round(loggedDays.reduce((s, x) => s + x.protein, 0) / daysCount)
      : 0;
    const proteinHitDays = loggedDays.filter((x) => x.protein >= proteinTarget * 0.9).length;
    return { daysCount, avgKcal, avgProtein, proteinHitDays };
  };

  const thisWeekFood = summarizeFoodWindow(weekStart, today);
  const prevWeekFood = summarizeFoodWindow(prevWeekStart, prevWeekEnd);

  // Workout sessions
  const workoutSessions = ([...input.workoutSessions] as Array<Partial<WorkoutSession>>)
    .filter((s) => typeof s.sessionDate === 'string')
    .sort((a, b) => String(b.sessionDate || '').localeCompare(String(a.sessionDate || '')));

  const thisWeekWorkouts = workoutSessions.filter(
    (s) => String(s.sessionDate || '') >= weekStart && String(s.sessionDate || '') <= today
  );
  const prevWeekWorkouts = workoutSessions.filter(
    (s) => String(s.sessionDate || '') >= prevWeekStart && String(s.sessionDate || '') <= prevWeekEnd
  );

  const thisWeekVolumeKg = Math.round(
    thisWeekWorkouts.reduce((s, w) => s + (Number(w.totalVolumeKg) || 0), 0)
  );
  const prevWeekVolumeKg = Math.round(
    prevWeekWorkouts.reduce((s, w) => s + (Number(w.totalVolumeKg) || 0), 0)
  );

  // Weight delta across recent logs
  const cutoff14 = isoDateShift(today, -14);
  const recentWeightWindow = progressLogs.filter((l) => String(l.logDate || '') >= cutoff14);
  let weightDeltaKg: number | undefined;
  if (recentWeightWindow.length >= 2) {
    const newest = Number(recentWeightWindow[0].weightKg);
    const oldest = Number(recentWeightWindow[recentWeightWindow.length - 1].weightKg);
    if (Number.isFinite(newest) && Number.isFinite(oldest)) {
      weightDeltaKg = Number((newest - oldest).toFixed(1));
    }
  } else if (progressLogs.length >= 2) {
    const newest = Number(progressLogs[0].weightKg);
    const oldest = Number(progressLogs[progressLogs.length - 1].weightKg);
    if (Number.isFinite(newest) && Number.isFinite(oldest)) {
      weightDeltaKg = Number((newest - oldest).toFixed(1));
    }
  }

  // Active diet & workout plans
  const activeDiet = ([...input.dietPlans] as Array<Partial<DietPlan>>)
    .filter((d) => !d.isTemplate && d.status === 'active')
    .sort((a, b) => timestampSortVal(b.updatedAt) - timestampSortVal(a.updatedAt))[0];

  const activeWorkout = ([...input.workoutPlans] as Array<Partial<WorkoutPlan>>)
    .filter((w) => !w.isTemplate && w.status === 'active')
    .sort((a, b) => timestampSortVal(b.updatedAt) - timestampSortVal(a.updatedAt))[0];

  const weeklyCheckIns = ([...input.weeklyCheckIns] as Array<Partial<WeeklyCheckIn>>).sort(
    (a, b) => (Number(b.weekNumber) || 0) - (Number(a.weekNumber) || 0)
  );

  const missingFields: string[] = [];
  if (!toSafeNum(p.birthYear)) missingFields.push('birthYear/age');
  if (!toSafeString(p.sex)) missingFields.push('biological sex');
  if (!heightCm) missingFields.push('height');
  if (!latestWeightKg) missingFields.push('current weight');
  if (!toSafeNum(p.calorieTarget)) missingFields.push('calorie target');
  if (!activeWorkout) missingFields.push('active workout plan');
  if (!activeDiet) missingFields.push('active diet plan');
  if (mealLogs.length === 0) missingFields.push('recent food logs');
  if (workoutSessions.length === 0) missingFields.push('recent workout history');
  if (progressLogs.length === 0) missingFields.push('weight/measurement history');

  const mealSlots = Array.isArray(p.mealSlots)
    ? (p.mealSlots as Array<{ label?: string; timeLabel?: string }>)
        .map((s) => `${s.label || 'Meal'} (${s.timeLabel || ''})`)
        .join(', ')
    : 'Default slots';

  const profileBlock = [
    `- Name: ${toSafeString(p.displayName, 'Member')}`,
    `- Age / Sex: ${age !== null ? `${age} yrs` : 'Not provided'} / ${sex}`,
    `- Height / Current Weight / Target Weight: ${heightCm ? `${heightCm} cm` : 'Not set'} / ${latestWeightKg ? `${latestWeightKg} kg` : 'Not set'} / ${targetWeightKg ? `${targetWeightKg} kg` : 'Not set'}${bmi ? ` (BMI ~${bmi})` : ''}`,
    `- Goal & Rate: ${goalLabel} (${progressRate})`,
    `- Activity & Training: ${activityLevel}, ${trainingLabel}, ${toSafeNum(p.trainingDaysPerWeek) ?? 'Not set'} days/week, ${toSafeNum(p.workoutDurationMin) ?? 'Not set'} min/session, place: ${toSafeString(p.trainingPlace, 'Not set')}`,
    `- Daily Steps Avg: ${toSafeNum(p.dailyStepsAvg) ?? 'Not set'} | Body Fat %: ${toSafeNum(p.bodyFatPct) ?? 'Not set'}`,
    `- Diet Type / Restrictions: ${toSafeString(p.dietType, 'Not specified')}`,
    `- Injuries / Limitations: ${toSafeString(p.injuries, 'None specified')}`,
    `- Meal Schedule: ${mealSlots}`,
  ].join('\n');

  const todayMealsSummary =
    todayMeals.length > 0
      ? todayMeals
          .slice(0, 12)
          .map(
            (m) =>
              `  * [${m.mealSlot || 'meal'}] ${m.foodName || 'Food'} (${m.servingLabel || '1 serving'}): ${Math.round(Number(m.calories) || 0)} kcal, P ${m.protein || 0}g / C ${m.carbs || 0}g / F ${m.fat || 0}g`
          )
          .join('\n')
      : '  * No meals logged yet today.';

  const recentMealsSample = mealLogs
    .filter((m) => m.logDate !== today)
    .slice(0, 10)
    .map((m) => `${m.logDate}: ${m.foodName} (${m.calories} kcal, ${m.protein}g P)`)
    .join(' | ');

  const todayNutritionBlock = [
    `- Local Date: ${today}`,
    `- Targets: ${calorieTarget} kcal | Protein ${proteinTarget}g | Carbs ${carbsTarget}g | Fat ${fatTarget}g | Fiber ${fiberTargetG}g | Water ${waterGoalMl} ml (safety floor ${calorieFloorApplied} kcal)`,
    `- Logged Today: ${todayCalories} kcal (${remainingCalories} kcal left) | Protein ${todayProtein}g (${remainingProtein}g left) | Carbs ${todayCarbs}g | Fat ${todayFat}g | Water ${todayWaterMl} ml`,
    `- Today's Logged Items:\n${todayMealsSummary}`,
    `- Recent Prior Food Logs: ${recentMealsSample || 'None logged'}`,
  ].join('\n');

  const activeDietPlanBlock = activeDiet
    ? [
        `- Title: ${activeDiet.title || 'Active Diet Plan'} (Target ${activeDiet.targetKcal || calorieTarget} kcal, Veg: ${activeDiet.isVegetarian ? 'Yes' : 'No'})`,
        ...(Array.isArray(activeDiet.days)
          ? activeDiet.days.slice(0, 3).map((d) => {
              const mealsStr = Array.isArray(d.meals)
                ? d.meals
                    .slice(0, 6)
                    .map((m) => `${m.slotLabel || m.slot}: ${m.summary} (${m.calories} kcal, ${m.protein}g P)`)
                    .join(' ; ')
                : 'No meals listed';
              return `  * ${d.label || `Day ${(d.dayIndex ?? 0) + 1}`}: ${mealsStr}`;
            })
          : []),
      ].join('\n')
    : '- No active diet plan assigned or created yet.';

  const activeWorkoutPlanBlock = activeWorkout
    ? [
        `- Title: ${activeWorkout.title || 'Active Workout Plan'} (${activeWorkout.goalTag || 'Fitness'}, ${activeWorkout.level || 'Intermediate'}, ${activeWorkout.days?.length || 0} days)`,
        ...(Array.isArray(activeWorkout.days)
          ? activeWorkout.days.slice(0, 7).map((d, idx) => {
              const exStr = Array.isArray(d.exercises)
                ? d.exercises
                    .slice(0, 8)
                    .map((ex) => `${ex.name} (${ex.sets}x${ex.reps}, rest ${ex.restSec}s)`)
                    .join(', ')
                : 'No exercises';
              return `  * DayIndex ${idx} (${d.label} - ${d.focus}, ${d.durationMin} min): ${exStr}`;
            })
          : []),
      ].join('\n')
    : '- No active workout plan yet.';

  const recentSessionLines =
    workoutSessions.length > 0
      ? workoutSessions.slice(0, 6).map((s) => {
          const topEx = Array.isArray(s.exercises)
            ? s.exercises
                .slice(0, 4)
                .map((ex) => {
                  const bestSet = Array.isArray(ex.sets)
                    ? ex.sets.reduce(
                        (best, st) =>
                          st.completed && Number(st.weightKg) > best.w
                            ? { w: Number(st.weightKg), r: Number(st.reps) }
                            : best,
                        { w: 0, r: 0 }
                      )
                    : { w: 0, r: 0 };
                  return bestSet.w > 0 ? `${ex.name} ${bestSet.w}kg×${bestSet.r}` : ex.name;
                })
                .join(', ')
            : '';
          return `  * ${s.sessionDate}: ${s.title || 'Workout'} (${Math.round((Number(s.durationSec) || 0) / 60)} min, ${Math.round(Number(s.totalVolumeKg) || 0)} kg volume${topEx ? ` · ${topEx}` : ''})`;
        })
      : ['  * No workout sessions logged yet.'];

  const workoutHistoryBlock = [
    `- Total Recent Sessions Analyzed: ${workoutSessions.length}`,
    ...recentSessionLines,
  ].join('\n');

  const latestMeasLog = progressLogs.find((l) => l.waistCm || l.chestCm || l.armsCm);
  const progressTrendsBlock = [
    `- Weight Logs (${progressLogs.length} entries): ${
      progressLogs.length > 0
        ? progressLogs
            .slice(0, 8)
            .map((l) => `${l.logDate}: ${l.weightKg} kg`)
            .join(' | ')
        : 'No weight logs recorded yet (using onboarding weight if present).'
    }`,
    `- Recent Weight Delta (~14d): ${
      weightDeltaKg !== undefined ? `${weightDeltaKg >= 0 ? '+' : ''}${weightDeltaKg} kg` : 'Insufficient weight history'
    }`,
    `- Body Measurements: ${
      latestMeasLog
        ? `Date ${latestMeasLog.logDate} — Waist: ${latestMeasLog.waistCm ?? 'N/A'} cm, Chest: ${latestMeasLog.chestCm ?? 'N/A'} cm, Arms: ${latestMeasLog.armsCm ?? 'N/A'} cm`
        : 'Not logged'
    }`,
    `- Weekly Check-Ins: ${
      weeklyCheckIns.length > 0
        ? weeklyCheckIns
            .slice(0, 3)
            .map(
              (c) =>
                `Week ${c.weekNumber}: ${c.weightKg} kg, Energy ${c.energyLevel}/10, Mood "${c.mood}"${c.note ? `, Note: "${c.note}"` : ''}`
            )
            .join(' | ')
        : 'None submitted'
    }`,
  ].join('\n');

  const weeklyComparisonBlock = [
    `- Last 7 Days (${weekStart} to ${today}): Food logged ${thisWeekFood.daysCount}/7 days | Avg ${thisWeekFood.avgKcal} kcal/day, ${thisWeekFood.avgProtein}g protein/day | Protein hit ${thisWeekFood.proteinHitDays}/7 days | Workouts ${thisWeekWorkouts.length} (${thisWeekVolumeKg} kg volume)`,
    `- Previous Week (${prevWeekStart} to ${prevWeekEnd}): Food logged ${prevWeekFood.daysCount}/7 days | Avg ${prevWeekFood.avgKcal} kcal/day, ${prevWeekFood.avgProtein}g protein/day | Protein hit ${prevWeekFood.proteinHitDays}/7 days | Workouts ${prevWeekWorkouts.length} (${prevWeekVolumeKg} kg volume)`,
  ].join('\n');

  const profileTyped: Partial<UserProfile> = {
    uid: toSafeString(p.uid),
    displayName: toSafeString(p.displayName, 'Member'),
    goal: goalRaw,
    progressRate,
    activityLevel,
    trainingType,
    trainingDaysPerWeek: toSafeNum(p.trainingDaysPerWeek),
    workoutDurationMin: toSafeNum(p.workoutDurationMin),
    dailyStepsAvg: toSafeNum(p.dailyStepsAvg),
    bodyFatPct: toSafeNum(p.bodyFatPct),
    birthYear,
    sex,
    heightCm,
    weightKg: latestWeightKg,
    targetWeightKg,
    dietType: toSafeString(p.dietType),
    trainingPlace: toSafeString(p.trainingPlace),
    injuries: toSafeString(p.injuries),
    calorieTarget,
    proteinTarget,
    carbsTarget,
    fatTarget,
    fiberTargetG,
    waterGoalMl,
  };

  return {
    profile: profileTyped,
    localDate: today,
    isMinor,
    isUnderweight,
    bmi,
    calorieFloorApplied,
    contextSummary: {
      goalLabel,
      calorieTarget,
      proteinTarget,
      todayCalories,
      todayProtein,
      remainingCalories,
      remainingProtein,
      workoutsLast7Days: thisWeekWorkouts.length,
      foodDaysLogged7d: thisWeekFood.daysCount,
      ...(latestWeightKg !== undefined ? { latestWeightKg } : {}),
      ...(weightDeltaKg !== undefined ? { weightDeltaKg } : {}),
      ...(activeWorkout?.title ? { activeWorkoutTitle: activeWorkout.title } : {}),
      ...(activeDiet?.title ? { activeDietTitle: activeDiet.title } : {}),
      missingFields,
    },
    profileBlock,
    todayNutritionBlock,
    activeDietPlanBlock,
    activeWorkoutPlanBlock,
    workoutHistoryBlock,
    progressTrendsBlock,
    weeklyComparisonBlock,
    missingFields,
  };
}

async function queryUserOwnedCollectionRest(
  collectionId: string,
  fieldPath: string,
  uid: string,
  limit: number,
  authHeader?: string
): Promise<Array<Record<string, unknown>>> {
  if (!authHeader) return [];
  try {
    const rows = await runFirestoreQueryRest(
      {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        limit,
      },
      authHeader
    );
    return rows
      .filter((r) => Boolean(r.document?.fields))
      .map((r) => {
        const docName = r.document?.name || '';
        const id = docName.split('/').pop() || '';
        return {
          id,
          ...decodeFirestoreFields(r.document?.fields as FirestoreFields),
        };
      });
  } catch {
    return [];
  }
}

export async function fetchAuthenticatedUserContext(
  uid: string,
  authHeader?: string,
  localDate?: string
): Promise<PersonalContextSnapshot> {
  const [
    userDoc,
    mealLogs,
    waterLogs,
    ownDietPlans,
    assignedDietPlans,
    ownWorkoutPlans,
    assignedWorkoutPlans,
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
  ] = await Promise.all([
    authHeader ? fetchFirestoreDocRest('users', uid, authHeader).catch(() => ({ exists: false, fields: {} })) : Promise.resolve({ exists: false, fields: {} }),
    queryUserOwnedCollectionRest('mealLogs', 'userId', uid, 250, authHeader),
    queryUserOwnedCollectionRest('waterLogs', 'userId', uid, 30, authHeader),
    queryUserOwnedCollectionRest('dietPlans', 'ownerId', uid, 30, authHeader),
    queryUserOwnedCollectionRest('dietPlans', 'clientId', uid, 30, authHeader),
    queryUserOwnedCollectionRest('workoutPlans', 'ownerId', uid, 30, authHeader),
    queryUserOwnedCollectionRest('workoutPlans', 'clientId', uid, 30, authHeader),
    queryUserOwnedCollectionRest('workoutSessions', 'userId', uid, 80, authHeader),
    queryUserOwnedCollectionRest('progressLogs', 'userId', uid, 80, authHeader),
    queryUserOwnedCollectionRest('weeklyCheckIns', 'userId', uid, 20, authHeader),
  ]);

  const dedupeById = (items: Array<Record<string, unknown>>) => {
    const map = new Map<string, Record<string, unknown>>();
    items.forEach((item, idx) => {
      const id = toSafeString(item.id, `row_${idx}`);
      map.set(id, item);
    });
    return Array.from(map.values());
  };

  return buildPersonalContextFromDocs({
    profileDoc: userDoc.exists ? decodeFirestoreFields(userDoc.fields) : null,
    mealLogs,
    waterLogs,
    dietPlans: dedupeById([...ownDietPlans, ...assignedDietPlans]),
    workoutPlans: dedupeById([...ownWorkoutPlans, ...assignedWorkoutPlans]),
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
    localDate,
  });
}

function enrichPlanExercisesWithCatalog(rawExercises: unknown): unknown {
  if (!Array.isArray(rawExercises)) return [];
  return rawExercises.slice(0, 10).map((item) => {
    if (!isPlainObject(item)) return item;
    const matched = matchCatalogExercise(
      typeof item.exerciseId === 'string' ? item.exerciseId : undefined,
      typeof item.name === 'string' ? item.name : undefined
    );
    return {
      ...item,
        ...(matched
          ? {
              exerciseId: matched.id,
              name: matched.name,
              muscleGroup: matched.muscleGroup,
              ...(matched.category ? { category: matched.category } : {}),
              ...(matched.movementPattern ? { movementPattern: matched.movementPattern } : {}),
              ...(!item.whySelected
                ? {
                    whySelected: `Targets ${matched.primaryMuscle || matched.muscleGroup} using ${matched.equipment}.`,
                  }
                : {}),
              ...(matched.clipId ? { videoSource: 'calotrix_3d' } : {}),
            }
          : {}),
    };
  });
}

export function normalizeAndHardenDraft(
  rawDraftWrapper: unknown,
  ctx: PersonalContextSnapshot
): AiAssistantDraft | null {
  if (!isPlainObject(rawDraftWrapper)) return null;
  const rawType = toSafeString(rawDraftWrapper.draftType);
  if (!rawType || rawType === 'none') return null;

  let payloadCandidate: Record<string, unknown> = {};
  if (rawType === 'meal_suggestion' && isPlainObject(rawDraftWrapper.mealSuggestionPayload)) {
    payloadCandidate = { ...rawDraftWrapper.mealSuggestionPayload };
  } else if (rawType === 'diet_plan' && isPlainObject(rawDraftWrapper.dietPlanPayload)) {
    const dp = { ...rawDraftWrapper.dietPlanPayload };
    const rawKcal = toSafeNum(dp.targetKcal) ?? ctx.contextSummary.calorieTarget;
    dp.targetKcal = Math.max(ctx.calorieFloorApplied, Math.round(rawKcal));
    payloadCandidate = dp;
  } else if (rawType === 'workout_plan' && isPlainObject(rawDraftWrapper.workoutPlanPayload)) {
    const wp = { ...rawDraftWrapper.workoutPlanPayload };
    if (Array.isArray(wp.days)) {
      wp.days = wp.days.map((d) =>
        isPlainObject(d) ? { ...d, exercises: enrichPlanExercisesWithCatalog(d.exercises) } : d
      );
    }
    payloadCandidate = wp;
  } else if (
    rawType === 'exercise_substitution' &&
    isPlainObject(rawDraftWrapper.exerciseSubstitutionPayload)
  ) {
    const es = { ...rawDraftWrapper.exerciseSubstitutionPayload };
    es.alternatives = enrichPlanExercisesWithCatalog(es.alternatives);
    payloadCandidate = es;
  } else if (
    rawType === 'goal_adjustment' &&
    isPlainObject(rawDraftWrapper.goalAdjustmentPayload)
  ) {
    const ga = rawDraftWrapper.goalAdjustmentPayload;
    const requestedGoal = (CONTRACT_GOALS.includes(toSafeString(ga.recommendedGoal) as FitnessGoal)
      ? toSafeString(ga.recommendedGoal)
      : ctx.profile.goal || 'maintain') as FitnessGoal;
    const requestedRate = (CONTRACT_PROGRESS_RATES.includes(
      toSafeString(ga.recommendedRate) as ProgressRate
    )
      ? toSafeString(ga.recommendedRate)
      : ctx.profile.progressRate || 'moderate') as ProgressRate;

    const currentYear = new Date().getFullYear();
    const ageYears = ctx.profile.birthYear ? currentYear - ctx.profile.birthYear : 26;
    const calc = calculateNutritionPlan({
      sex: (ctx.profile.sex as BiologicalSex) || 'other',
      weightKg: ctx.profile.weightKg || 70,
      heightCm: ctx.profile.heightCm || 170,
      ageYears,
      activityLevel: (ctx.profile.activityLevel as ActivityLevel) || 'moderately_active',
      trainingType: (ctx.profile.trainingType as TrainingType) || 'strength',
      workoutDurationMin: ctx.profile.workoutDurationMin || 45,
      dailyStepsAvg: ctx.profile.dailyStepsAvg || 7000,
      bodyFatPct: ctx.profile.bodyFatPct,
      goal: requestedGoal,
      progressRate: requestedRate,
    });

    const isMinorBlocked =
      calc.isMinor && (requestedGoal === 'lose_fat' || requestedGoal === 'build_muscle');
    const recommendedGoal: FitnessGoal = isMinorBlocked
      ? 'maintain'
      : calc.blockedAggressiveLoss && requestedGoal === 'lose_fat'
        ? 'maintain'
        : requestedGoal;
    const proposedWeight = toSafeNum(ga.proposedWeightTargetKg) ?? ctx.profile.targetWeightKg;
    payloadCandidate = {
      recommendedGoal,
      recommendedRate: requestedRate,
      ...(proposedWeight !== undefined ? { proposedWeightTargetKg: proposedWeight } : {}),
      calorieTarget: Math.max(ctx.calorieFloorApplied, calc.calorieTarget),
      proteinTarget: calc.proteinTarget,
      carbsTarget: calc.carbsTarget,
      fatTarget: calc.fatTarget,
      fiberTargetG: calc.fiberTargetG,
      bmr: calc.bmr,
      tdee: calc.tdee,
      calorieFloorApplied: calc.calorieFloorApplied,
      ...(isMinorBlocked ? { isMinorBlocked: true } : {}),
      safetyNote: calc.safetyNote || 'Calculated with CALOTHRIX calorie floors.',
      ...(calc.requiresCalorieReview ? { requiresReview: true } : {}),
    };
  } else if (
    rawType === 'weekly_action_plan' &&
    isPlainObject(rawDraftWrapper.weeklyActionPlanPayload)
  ) {
    const wap = { ...rawDraftWrapper.weeklyActionPlanPayload };
    const rawKcal = toSafeNum(wap.calorieTarget) ?? ctx.contextSummary.calorieTarget;
    wap.calorieTarget = Math.max(ctx.calorieFloorApplied, Math.round(rawKcal));
    payloadCandidate = wap;
  } else if (isPlainObject(rawDraftWrapper.payload)) {
    payloadCandidate = rawDraftWrapper.payload;
  }

  const normalizedWrapper = {
    id:
      typeof rawDraftWrapper.id === 'string' && rawDraftWrapper.id.trim()
        ? rawDraftWrapper.id
        : `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    draftType: rawType as AiAssistantDraftType,
    title: rawDraftWrapper.title,
    summary: rawDraftWrapper.summary,
    rationale: rawDraftWrapper.rationale,
    requiresConfirmation: true,
    status: 'pending',
    payload: payloadCandidate,
  };

  const validated = validateAiAssistantChatResponse({
    reply: 'ok',
    draft: normalizedWrapper,
  });
  return validated.ok ? validated.data.draft || null : null;
}

export async function chatWithPersonalAssistant(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateAiAssistantChatRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }
  const reqData = reqVal.data;

  const personalCtx = await fetchAuthenticatedUserContext(
    params.uid,
    params.authHeader,
    reqData.localDate
  );

  const exerciseCatalogIndex = EXERCISE_LIBRARY_DATA.map(
    (ex) =>
      `${ex.id}|${ex.name}|${ex.category || ex.muscleGroup}|${ex.movementPattern || ''}|${ex.equipment}|${ex.difficulty}${ex.clipId ? '|3D' : ''}`
  ).join('\n');

  const sampleFoodsIndex = VERIFIED_INDIAN_FOODS_DATA.slice(0, 40)
    .map(
      (f) =>
        `${f.name} (${f.servingLabel}: ${f.calories} kcal, P ${f.protein}g / C ${f.carbs}g / F ${f.fat}g)`
    )
    .join('\n');

  const prompt = buildAssistantChatPrompt({
    topicFocus: reqData.topicFocus,
    userMessage: reqData.message,
    recentHistory: reqData.recentHistory,
    contextExerciseName: reqData.contextExerciseName,
    contextDayIndex: reqData.contextDayIndex,
    isMinor: personalCtx.isMinor,
    isUnderweight: personalCtx.isUnderweight,
    calorieFloorApplied: personalCtx.calorieFloorApplied,
    profileBlock: personalCtx.profileBlock,
    todayNutritionBlock: personalCtx.todayNutritionBlock,
    activeDietPlanBlock: personalCtx.activeDietPlanBlock,
    activeWorkoutPlanBlock: personalCtx.activeWorkoutPlanBlock,
    workoutHistoryBlock: personalCtx.workoutHistoryBlock,
    progressTrendsBlock: personalCtx.progressTrendsBlock,
    weeklyComparisonBlock: personalCtx.weeklyComparisonBlock,
    missingFields: personalCtx.missingFields,
    exerciseCatalogIndex,
    sampleFoodsIndex,
  });

  const exerciseSchema = {
    type: Type.OBJECT,
    properties: {
      exerciseId: { type: Type.STRING },
      name: { type: Type.STRING },
      muscleGroup: { type: Type.STRING },
      sets: { type: Type.NUMBER },
      reps: { type: Type.STRING },
      restSec: { type: Type.NUMBER },
      notes: { type: Type.STRING },
    },
    required: ['name', 'muscleGroup', 'sets', 'reps', 'restSec'],
  };

  const result = await executeStructuredAiTask({
    task: 'assistant_chat',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: prompt.promptVersion,
    rateLimit: {
      bucketPrefix: 'assistant_ai',
      maxRequests: 25,
      windowMs: 60_000,
      limitMessage: (sec) =>
        `Please wait ${sec}s before sending another message to your AI Coach.`,
    },
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited AI Coach conversations.`,
    fallbackErrorMessage: 'AI Fitness Coach could not respond right now. Please try again.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: prompt.text }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              knownFactsUsed: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              estimatesNote: { type: Type.STRING },
              missingInfoQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              suggestedFollowUps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              draft: {
                type: Type.OBJECT,
                properties: {
                  draftType: {
                    type: Type.STRING,
                    enum: [
                      'none',
                      'diet_plan',
                      'workout_plan',
                      'meal_suggestion',
                      'exercise_substitution',
                      'goal_adjustment',
                      'weekly_action_plan',
                    ],
                  },
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                  mealSuggestionPayload: {
                    type: Type.OBJECT,
                    properties: {
                      slot: { type: Type.STRING },
                      slotLabel: { type: Type.STRING },
                      foodName: { type: Type.STRING },
                      servingLabel: { type: Type.STRING },
                      calories: { type: Type.NUMBER },
                      protein: { type: Type.NUMBER },
                      carbs: { type: Type.NUMBER },
                      fat: { type: Type.NUMBER },
                      isEstimate: { type: Type.BOOLEAN },
                    },
                    required: ['slot', 'slotLabel', 'foodName', 'servingLabel', 'calories', 'protein', 'carbs', 'fat'],
                  },
                  dietPlanPayload: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      targetKcal: { type: Type.NUMBER },
                      targetProtein: { type: Type.NUMBER },
                      targetCarbs: { type: Type.NUMBER },
                      targetFat: { type: Type.NUMBER },
                      isVegetarian: { type: Type.BOOLEAN },
                      days: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            dayIndex: { type: Type.NUMBER },
                            label: { type: Type.STRING },
                            meals: {
                              type: Type.ARRAY,
                              items: {
                                type: Type.OBJECT,
                                properties: {
                                  slot: { type: Type.STRING },
                                  slotLabel: { type: Type.STRING },
                                  timeLabel: { type: Type.STRING },
                                  summary: { type: Type.STRING },
                                  calories: { type: Type.NUMBER },
                                  protein: { type: Type.NUMBER },
                                  carbs: { type: Type.NUMBER },
                                  fat: { type: Type.NUMBER },
                                  alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
                                },
                                required: ['slot', 'timeLabel', 'summary', 'calories', 'protein', 'carbs', 'fat'],
                              },
                            },
                          },
                          required: ['dayIndex', 'label', 'meals'],
                        },
                      },
                    },
                    required: ['title', 'targetKcal', 'targetProtein', 'targetCarbs', 'targetFat', 'isVegetarian', 'days'],
                  },
                  workoutPlanPayload: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      goalTag: { type: Type.STRING },
                      level: { type: Type.STRING },
                      weeksCount: { type: Type.NUMBER },
                      days: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            dayIndex: { type: Type.NUMBER },
                            label: { type: Type.STRING },
                            focus: { type: Type.STRING },
                            durationMin: { type: Type.NUMBER },
                            exercises: { type: Type.ARRAY, items: exerciseSchema },
                          },
                          required: ['dayIndex', 'label', 'focus', 'durationMin', 'exercises'],
                        },
                      },
                    },
                    required: ['title', 'goalTag', 'level', 'weeksCount', 'days'],
                  },
                  exerciseSubstitutionPayload: {
                    type: Type.OBJECT,
                    properties: {
                      targetExerciseName: { type: Type.STRING },
                      dayIndex: { type: Type.NUMBER },
                      reason: { type: Type.STRING },
                      alternatives: { type: Type.ARRAY, items: exerciseSchema },
                    },
                    required: ['targetExerciseName', 'dayIndex', 'reason', 'alternatives'],
                  },
                  goalAdjustmentPayload: {
                    type: Type.OBJECT,
                    properties: {
                      recommendedGoal: {
                        type: Type.STRING,
                        enum: ['lose_fat', 'build_muscle', 'maintain', 'recomposition', 'stay_fit', 'eat_better'],
                      },
                      recommendedRate: {
                        type: Type.STRING,
                        enum: ['conservative', 'moderate', 'steady'],
                      },
                      proposedWeightTargetKg: { type: Type.NUMBER },
                      safetyNote: { type: Type.STRING },
                    },
                    required: ['recommendedGoal', 'recommendedRate'],
                  },
                  weeklyActionPlanPayload: {
                    type: Type.OBJECT,
                    properties: {
                      weekLabel: { type: Type.STRING },
                      focusAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
                      dailyHabits: { type: Type.ARRAY, items: { type: Type.STRING } },
                      targetSessions: { type: Type.NUMBER },
                      proteinTargetG: { type: Type.NUMBER },
                      calorieTarget: { type: Type.NUMBER },
                    },
                    required: ['weekLabel', 'focusAreas', 'dailyHabits', 'targetSessions', 'proteinTargetG', 'calorieTarget'],
                  },
                },
                required: ['draftType', 'title', 'summary', 'rationale'],
              },
            },
            required: ['reply', 'knownFactsUsed', 'missingInfoQuestions', 'suggestedFollowUps'],
          },
        },
      }),
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed)) {
        return fail('AI assistant returned an invalid response structure.');
      }
      const hardenedDraft = normalizeAndHardenDraft(rawParsed.draft, personalCtx);
      const baseValidated = validateAiAssistantChatResponse({
        reply: rawParsed.reply,
        knownFactsUsed: rawParsed.knownFactsUsed,
        estimatesNote: rawParsed.estimatesNote,
        missingInfoQuestions: rawParsed.missingInfoQuestions,
        suggestedFollowUps: rawParsed.suggestedFollowUps,
        draft: null,
      });
      if (!baseValidated.ok) return baseValidated;

      return ok({
        isAiGenerated: true as const,
        disclaimer: 'AI-generated, not medical advice',
        ...baseValidated.data,
        draft: hardenedDraft,
        contextSummary: personalCtx.contextSummary,
      });
    },
  });

  return {
    statusCode: 200,
    body: {
      ...result.data,
      usage: result.usage,
      limits: result.limits,
    },
  };
}
