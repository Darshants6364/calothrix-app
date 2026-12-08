import type {
  ChatThread,
  DailyAdherence,
  DietPlan,
  MealLog,
  NutritionIntelligenceReport,
  ProgressLog,
  TrainerAttentionCategory,
  TrainerAttentionSignal,
  TrainerClientComparison,
  TrainerClientIntelligenceReport,
  TrainerInsightSection,
  TrainerLink,
  TrainerPeriodComparisonWindow,
  TrainerPriorityConfig,
  TrainerRecommendationItem,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../types/calotrix.ts';
import { DEFAULT_TRAINER_PRIORITY_CONFIG } from '../types/calotrix.ts';
import { isoDateOffsetFrom } from './adherence.ts';
import { analyzeNutritionIntelligence } from './nutritionIntelligence.ts';
import { analyzeWorkoutProgression } from './workoutIntelligence.ts';

export const TRAINER_ATTENTION_CATEGORY_LABELS: Record<TrainerAttentionCategory, string> = {
  unanswered_messages: 'Unanswered messages',
  concerning_progress: 'Concerning progress trends',
  missed_workouts: 'Missed scheduled workouts',
  incomplete_checkins: 'Incomplete or overdue check-ins',
  low_nutrition_adherence: 'Low nutrition adherence',
  inactive_logging: 'Inactive / missing data',
};

export interface SanitizedClientDataScope {
  link: TrainerLink;
  meals: MealLog[];
  workouts: WorkoutSession[];
  progressLogs: ProgressLog[];
  checkIns: WeeklyCheckIn[];
  adherence: DailyAdherence[];
  workoutPlans: WorkoutPlan[];
  dietPlans: DietPlan[];
  chatThread: ChatThread | null;
  hiddenScopes: string[];
  sharedScopesList: string[];
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso}T12:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function timestampToIsoDate(ts: unknown): string {
  if (!ts) return '';
  if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ts)) {
    return ts.slice(0, 10);
  }
  if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
    return ts.toISOString().slice(0, 10);
  }
  const obj = ts as { seconds?: number; toDate?: () => Date };
  if (typeof obj?.toDate === 'function') {
    const dt = obj.toDate();
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  if (typeof obj?.seconds === 'number' && Number.isFinite(obj.seconds)) {
    return new Date(obj.seconds * 1000).toISOString().slice(0, 10);
  }
  return '';
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function sumPlanSets(plan?: WorkoutPlan | null): number {
  if (!plan) return 0;
  return (plan.days || []).reduce(
    (sum, d) => sum + (d.exercises || []).reduce((s, ex) => s + (ex.sets || 0), 0),
    0
  );
}

function extractPlanExerciseNames(plan?: WorkoutPlan | null): string[] {
  if (!plan) return [];
  const names = new Set<string>();
  for (const day of plan.days || []) {
    for (const ex of day.exercises || []) {
      const clean = ex.name?.trim();
      if (clean) names.add(clean);
    }
  }
  return Array.from(names);
}

export function normalizeTrainerPriorityConfig(
  raw?: Partial<Record<TrainerAttentionCategory, unknown>> | null
): TrainerPriorityConfig {
  const out: TrainerPriorityConfig = { ...DEFAULT_TRAINER_PRIORITY_CONFIG };
  if (!raw || typeof raw !== 'object') return out;
  (Object.keys(DEFAULT_TRAINER_PRIORITY_CONFIG) as TrainerAttentionCategory[]).forEach((key) => {
    const val = Number(raw[key]);
    if (Number.isFinite(val)) {
      out[key] = Math.max(1, Math.min(5, Math.round(val)));
    }
  });
  return out;
}

/**
 * Enforces individual client sharing flags at the earliest point in trainer intelligence.
 * Never accepts or processes private trainerNotes.
 */
export function sanitizeSharedClientScope(params: {
  link: TrainerLink;
  meals?: MealLog[];
  workouts?: WorkoutSession[];
  progressLogs?: ProgressLog[];
  checkIns?: WeeklyCheckIn[];
  adherence?: DailyAdherence[];
  workoutPlans?: WorkoutPlan[];
  dietPlans?: DietPlan[];
  chatThreads?: ChatThread[];
}): SanitizedClientDataScope {
  const { link } = params;
  const cid = link.clientId;
  const tid = link.trainerId;

  const hiddenScopes: string[] = [];
  const sharedScopesList: string[] = [];

  if (link.shareFood) sharedScopesList.push('food');
  else hiddenScopes.push('food');

  if (link.shareWorkouts) sharedScopesList.push('workouts');
  else hiddenScopes.push('workouts');

  if (link.shareWeight) sharedScopesList.push('weight');
  else hiddenScopes.push('weight');

  if (link.sharePhotos) sharedScopesList.push('photos');
  else hiddenScopes.push('photos');

  const meals = link.shareFood
    ? (params.meals || []).filter((m) => m.userId === cid && m.sharedWithTrainer !== false)
    : [];

  const workouts = link.shareWorkouts
    ? (params.workouts || []).filter((w) => w.userId === cid && w.sharedWithTrainer !== false)
    : [];

  const progressLogs = link.shareWeight
    ? (params.progressLogs || []).filter((p) => p.userId === cid && p.sharedWithTrainer !== false)
    : [];

  const allowCheckInDocs = Boolean(link.shareWeight || link.sharePhotos);
  const checkIns = allowCheckInDocs
    ? (params.checkIns || [])
        .filter((ci) => ci.userId === cid && ci.sharedWithTrainer !== false)
        .map((ci) => ({
          ...ci,
          weightKg: link.shareWeight ? ci.weightKg : 0,
          waistCm: link.shareWeight ? ci.waistCm : undefined,
          frontPhotoId: link.sharePhotos ? ci.frontPhotoId : '',
          sidePhotoId: link.sharePhotos ? ci.sidePhotoId : '',
          backPhotoId: link.sharePhotos ? ci.backPhotoId : '',
        }))
    : [];

  const adherence = (params.adherence || [])
    .filter((a) => a.userId === cid && a.sharedWithTrainer !== false)
    .map((a) => ({
      ...a,
      foodLogged: link.shareFood ? Boolean(a.foodLogged) : false,
      calorieHit: link.shareFood ? Boolean(a.calorieHit) : false,
      proteinHit: link.shareFood ? Boolean(a.proteinHit) : false,
      caloriesConsumed: link.shareFood ? a.caloriesConsumed : undefined,
      proteinConsumed: link.shareFood ? a.proteinConsumed : undefined,
      workoutDone: link.shareWorkouts ? Boolean(a.workoutDone) : false,
      weightLogged: link.shareWeight ? Boolean(a.weightLogged) : false,
    }));

  const workoutPlans = (params.workoutPlans || []).filter(
    (p) => !p.isTemplate && p.clientId === cid && (!p.trainerId || p.trainerId === tid)
  );

  const dietPlans = (params.dietPlans || []).filter(
    (p) => !p.isTemplate && p.clientId === cid && (!p.trainerId || p.trainerId === tid)
  );

  const chatThread =
    (params.chatThreads || []).find((t) => t.clientId === cid && t.trainerId === tid) || null;

  return {
    link,
    meals,
    workouts,
    progressLogs,
    checkIns,
    adherence,
    workoutPlans,
    dietPlans,
    chatThread,
    hiddenScopes,
    sharedScopesList,
  };
}

function summarizeWindowMetrics(params: {
  scope: SanitizedClientDataScope;
  startIso: string;
  endIso: string;
  calorieTarget: number;
  proteinTarget: number;
}): {
  workoutsCount: number | null;
  volumeKg: number | null;
  foodLoggedDays: number | null;
  wellLoggedDays: number | null;
  avgCalories: number | null;
  avgProtein: number | null;
  adherencePct: number | null;
  weightDeltaKg: number | null;
  waistDeltaCm: number | null;
  hasAnyData: boolean;
} {
  const { scope, startIso, endIso, calorieTarget, proteinTarget } = params;
  const { link, meals, workouts, progressLogs, adherence } = scope;
  const inRange = (d: string) => d >= startIso && d <= endIso;

  const wIn = link.shareWorkouts ? workouts.filter((w) => inRange(w.sessionDate)) : [];
  const workoutsCount = link.shareWorkouts ? wIn.length : null;
  const volumeKg = link.shareWorkouts
    ? Math.round(wIn.reduce((s, w) => s + (w.totalVolumeKg || 0), 0))
    : null;

  let foodLoggedDays: number | null = null;
  let wellLoggedDays: number | null = null;
  let avgCalories: number | null = null;
  let avgProtein: number | null = null;

  if (link.shareFood) {
    const dayTotals = new Map<string, { calories: number; protein: number; entries: number }>();
    for (const m of meals) {
      if (m.status === 'skipped' || !inRange(m.logDate)) continue;
      const prev = dayTotals.get(m.logDate) || { calories: 0, protein: 0, entries: 0 };
      prev.calories += m.calories || 0;
      prev.protein += m.protein || 0;
      prev.entries += 1;
      dayTotals.set(m.logDate, prev);
    }
    for (const row of adherence) {
      if (!inRange(row.date) || !row.foodLogged) continue;
      if (!dayTotals.has(row.date) && (row.caloriesConsumed || 0) > 0) {
        dayTotals.set(row.date, {
          calories: row.caloriesConsumed || 0,
          protein: row.proteinConsumed || 0,
          entries: 2,
        });
      }
    }

    const days = Array.from(dayTotals.values());
    foodLoggedDays = days.length;
    const minCompleteKcal = Math.max(550, Math.round(calorieTarget * 0.35));
    const completeDays = days.filter((d) => d.entries >= 2 || d.calories >= minCompleteKcal);
    wellLoggedDays = completeDays.length;

    if (completeDays.length > 0) {
      avgCalories = Math.round(
        completeDays.reduce((s, d) => s + d.calories, 0) / completeDays.length
      );
      avgProtein = Math.round(
        completeDays.reduce((s, d) => s + d.protein, 0) / completeDays.length
      );
    } else if (days.length > 0) {
      avgCalories = Math.round(days.reduce((s, d) => s + d.calories, 0) / days.length);
      avgProtein = Math.round(days.reduce((s, d) => s + d.protein, 0) / days.length);
    }
  }

  let adherencePct: number | null = null;
  const totalDays = Math.max(1, daysBetweenIso(startIso, endIso) + 1);
  if (link.shareFood || link.shareWorkouts) {
    const adherenceMap = new Map(adherence.filter((a) => inRange(a.date)).map((a) => [a.date, a]));
    const workoutDates = new Set(wIn.map((w) => w.sessionDate));
    const mealByDate = new Map<string, { calories: number; protein: number }>();
    if (link.shareFood) {
      for (const m of meals) {
        if (m.status === 'skipped' || !inRange(m.logDate)) continue;
        const cur = mealByDate.get(m.logDate) || { calories: 0, protein: 0 };
        cur.calories += m.calories || 0;
        cur.protein += m.protein || 0;
        mealByDate.set(m.logDate, cur);
      }
    }

    let scoreSum = 0;
    for (let i = 0; i < totalDays; i += 1) {
      const iso = isoDateOffsetFrom(startIso, i);
      const adh = adherenceMap.get(iso);
      const mTotals = mealByDate.get(iso);
      let pts = 0;
      let denom = 0;
      if (link.shareFood) {
        denom += 2;
        const logged = Boolean(adh?.foodLogged || mTotals);
        const protHit = Boolean(
          adh?.proteinHit || (mTotals && proteinTarget > 0 && mTotals.protein >= proteinTarget * 0.85)
        );
        if (logged) pts += 1;
        if (protHit) pts += 1;
      }
      if (link.shareWorkouts) {
        denom += 1;
        if (adh?.workoutDone || workoutDates.has(iso)) pts += 1;
      }
      scoreSum += denom > 0 ? pts / denom : 0;
    }
    adherencePct = Math.round((scoreSum / totalDays) * 100);
  }

  let weightDeltaKg: number | null = null;
  let waistDeltaCm: number | null = null;
  let pInCount = 0;
  if (link.shareWeight) {
    const pIn = progressLogs
      .filter((p) => inRange(p.logDate))
      .sort((a, b) => a.logDate.localeCompare(b.logDate));
    pInCount = pIn.length;
    if (pIn.length >= 2) {
      weightDeltaKg = round1(pIn[pIn.length - 1].weightKg - pIn[0].weightKg);
      const waistPoints = pIn.filter((p) => typeof p.waistCm === 'number' && p.waistCm > 0);
      if (waistPoints.length >= 2) {
        waistDeltaCm = round1(
          (waistPoints[waistPoints.length - 1].waistCm || 0) - (waistPoints[0].waistCm || 0)
        );
      }
    }
  }

  const hasAnyData =
    (workoutsCount || 0) > 0 || (foodLoggedDays || 0) > 0 || pInCount > 0;

  return {
    workoutsCount,
    volumeKg,
    foodLoggedDays,
    wellLoggedDays,
    avgCalories,
    avgProtein,
    adherencePct,
    weightDeltaKg,
    waistDeltaCm,
    hasAnyData,
  };
}

export function computeClientComparisons(params: {
  scope: SanitizedClientDataScope;
  todayIso: string;
}): TrainerClientComparison {
  const { scope, todayIso } = params;
  const { link, meals, workouts, progressLogs, workoutPlans, dietPlans } = scope;

  const sortedDietPlans = [...dietPlans].sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  const activeDietPlan = sortedDietPlans[0] || null;
  const targetKcal = activeDietPlan?.targetKcal || 2000;
  const targetProtein = activeDietPlan?.targetProtein || 130;
  const targetFiberG = activeDietPlan?.targetFiberG || 28;
  const targetSource = activeDietPlan
    ? `Active diet plan (${activeDietPlan.title})`
    : 'Estimated default baseline (no active diet plan assigned)';

  const cur7Start = isoDateOffsetFrom(todayIso, -6);
  const prev7Start = isoDateOffsetFrom(todayIso, -13);
  const prev7End = isoDateOffsetFrom(todayIso, -7);

  const cur7 = summarizeWindowMetrics({
    scope,
    startIso: cur7Start,
    endIso: todayIso,
    calorieTarget: targetKcal,
    proteinTarget: targetProtein,
  });
  const prev7 = summarizeWindowMetrics({
    scope,
    startIso: prev7Start,
    endIso: prev7End,
    calorieTarget: targetKcal,
    proteinTarget: targetProtein,
  });

  const thisWeekVsLastWeek: TrainerPeriodComparisonWindow = {
    periodCurrentLabel: `${cur7Start} to ${todayIso}`,
    periodPreviousLabel: `${prev7Start} to ${prev7End}`,
    hasPriorBaseline: prev7.hasAnyData,
    workoutsCurrent: cur7.workoutsCount,
    workoutsPrevious: prev7.workoutsCount,
    volumeCurrentKg: cur7.volumeKg,
    volumePreviousKg: prev7.volumeKg,
    foodLoggedDaysCurrent: cur7.foodLoggedDays,
    foodLoggedDaysPrevious: prev7.foodLoggedDays,
    wellLoggedDaysCurrent: cur7.wellLoggedDays,
    wellLoggedDaysPrevious: prev7.wellLoggedDays,
    avgCaloriesCurrent: cur7.avgCalories,
    avgCaloriesPrevious: prev7.avgCalories,
    avgProteinCurrent: cur7.avgProtein,
    avgProteinPrevious: prev7.avgProtein,
    adherencePctCurrent: cur7.adherencePct,
    adherencePctPrevious: prev7.adherencePct,
    weightDeltaCurrentKg: cur7.weightDeltaKg,
    weightDeltaPreviousKg: prev7.weightDeltaKg,
    waistDeltaCurrentCm: cur7.waistDeltaCm,
    waistDeltaPreviousCm: prev7.waistDeltaCm,
  };

  const cur28Start = isoDateOffsetFrom(todayIso, -27);
  const prev28Start = isoDateOffsetFrom(todayIso, -55);
  const prev28End = isoDateOffsetFrom(todayIso, -28);

  const cur28 = summarizeWindowMetrics({
    scope,
    startIso: cur28Start,
    endIso: todayIso,
    calorieTarget: targetKcal,
    proteinTarget: targetProtein,
  });
  const prev28 = summarizeWindowMetrics({
    scope,
    startIso: prev28Start,
    endIso: prev28End,
    calorieTarget: targetKcal,
    proteinTarget: targetProtein,
  });

  const last28VsPrevious28: TrainerPeriodComparisonWindow = {
    periodCurrentLabel: `${cur28Start} to ${todayIso}`,
    periodPreviousLabel: `${prev28Start} to ${prev28End}`,
    hasPriorBaseline: prev28.hasAnyData,
    workoutsCurrent: cur28.workoutsCount,
    workoutsPrevious: prev28.workoutsCount,
    volumeCurrentKg: cur28.volumeKg,
    volumePreviousKg: prev28.volumeKg,
    foodLoggedDaysCurrent: cur28.foodLoggedDays,
    foodLoggedDaysPrevious: prev28.foodLoggedDays,
    wellLoggedDaysCurrent: cur28.wellLoggedDays,
    wellLoggedDaysPrevious: prev28.wellLoggedDays,
    avgCaloriesCurrent: cur28.avgCalories,
    avgCaloriesPrevious: prev28.avgCalories,
    avgProteinCurrent: cur28.avgProtein,
    avgProteinPrevious: prev28.avgProtein,
    adherencePctCurrent: cur28.adherencePct,
    adherencePctPrevious: cur28.adherencePct,
    weightDeltaCurrentKg: cur28.weightDeltaKg,
    weightDeltaPreviousKg: prev28.weightDeltaKg,
    waistDeltaCurrentCm: cur28.waistDeltaCm,
    waistDeltaPreviousCm: prev28.waistDeltaCm,
  };

  // Current workout plan vs previous workout plan
  const sortedWorkoutPlans = [...workoutPlans].sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  const currentPlan = sortedWorkoutPlans[0] || null;
  const previousPlan = sortedWorkoutPlans[1] || null;

  const curExercises = extractPlanExerciseNames(currentPlan);
  const prevExercises = extractPlanExerciseNames(previousPlan);
  const prevSet = new Set(prevExercises.map((e) => e.toLowerCase()));
  const curSet = new Set(curExercises.map((e) => e.toLowerCase()));

  const addedExercises = previousPlan
    ? curExercises.filter((e) => !prevSet.has(e.toLowerCase()))
    : [];
  const removedExercises = previousPlan
    ? prevExercises.filter((e) => !curSet.has(e.toLowerCase()))
    : [];
  const retainedExercises = previousPlan
    ? curExercises.filter((e) => prevSet.has(e.toLowerCase()))
    : [];

  const curSets = sumPlanSets(currentPlan);
  const prevSets = previousPlan ? sumPlanSets(previousPlan) : undefined;
  const workoutPlanComparison = {
    hasCurrentPlan: Boolean(currentPlan),
    currentPlanTitle: currentPlan?.title || 'No workout plan assigned',
    ...(previousPlan ? { previousPlanTitle: previousPlan.title } : {}),
    currentDaysPerWeek: currentPlan?.days.length || 0,
    ...(previousPlan ? { previousDaysPerWeek: previousPlan.days.length } : {}),
    currentWeeklySets: curSets,
    ...(prevSets !== undefined ? { previousWeeklySets: prevSets } : {}),
    addedExercises: addedExercises.slice(0, 6),
    removedExercises: removedExercises.slice(0, 6),
    retainedExercises: retainedExercises.slice(0, 6),
    summary: !currentPlan
      ? 'No workout plan assigned to this client yet.'
      : !previousPlan
        ? `Current plan "${currentPlan.title}" schedules ${currentPlan.days.length} days/wk (${curSets} sets). No prior plan on record for comparison.`
        : `"${currentPlan.title}" (${currentPlan.days.length}d, ${curSets} sets) vs "${previousPlan.title}" (${previousPlan.days.length}d, ${prevSets} sets): ${addedExercises.length} added, ${removedExercises.length} replaced.`,
  };

  // Current nutrition vs prescribed targets (Last 7 days)
  let nutritionVsTargets: TrainerClientComparison['nutritionVsTargets'];
  if (!link.shareFood) {
    nutritionVsTargets = {
      scopeAvailable: false,
      sufficientData: false,
      targetSource,
      targetKcal: activeDietPlan ? targetKcal : undefined,
      targetProtein: activeDietPlan ? targetProtein : undefined,
      targetFiberG: activeDietPlan ? targetFiberG : undefined,
      wellLoggedDays: 0,
      sparseLoggedDays: 0,
      unloggedDays: 7,
      periodLabel: `${cur7Start} to ${todayIso}`,
      summary: 'Nutrition comparison paused because food log sharing is disabled by client.',
    };
  } else {
    const intel = analyzeNutritionIntelligence({
      mealLogs: meals,
      profile: {
        calorieTarget: targetKcal,
        proteinTarget: targetProtein,
        fiberTargetG: targetFiberG,
      },
      activeDietPlan,
      referenceDates: Array.from({ length: 7 }, (_, i) => isoDateOffsetFrom(todayIso, -6 + i)),
      windowDays: 7,
    });
    const sufficientData = intel.wellLoggedDays >= 2;
    const calorieDeltaPct =
      sufficientData && targetKcal > 0
        ? Math.round(((intel.avgCaloriesCompleteDays - targetKcal) / targetKcal) * 100)
        : undefined;
    const proteinDeltaPct =
      sufficientData && targetProtein > 0
        ? Math.round(((intel.avgProteinCompleteDays - targetProtein) / targetProtein) * 100)
        : undefined;

    nutritionVsTargets = {
      scopeAvailable: true,
      sufficientData,
      targetSource,
      targetKcal,
      targetProtein,
      targetFiberG,
      actualAvgKcal: intel.avgCaloriesCompleteDays,
      actualAvgProtein: intel.avgProteinCompleteDays,
      actualAvgFiberG: intel.avgFiberCompleteDays,
      calorieDeltaPct,
      proteinDeltaPct,
      wellLoggedDays: intel.wellLoggedDays,
      sparseLoggedDays: intel.sparseLoggedDays,
      unloggedDays: intel.unloggedDays,
      periodLabel: `${cur7Start} to ${todayIso}`,
      summary: sufficientData
        ? `Across ${intel.wellLoggedDays} well-logged days (${cur7Start} to ${todayIso}): avg ${intel.avgCaloriesCompleteDays} kcal vs ${targetKcal} kcal target (${calorieDeltaPct! >= 0 ? '+' : ''}${calorieDeltaPct}%), protein ${intel.avgProteinCompleteDays}g vs ${targetProtein}g, fiber ${intel.avgFiberCompleteDays}g vs ${targetFiberG}g.`
        : `Only ${intel.wellLoggedDays} well-logged day(s) in ${cur7Start} to ${todayIso} (${intel.sparseLoggedDays} sparse, ${intel.unloggedDays} unlogged) — insufficient data to confirm macro adherence against ${targetKcal} kcal / ${targetProtein}g target.`,
    };
  }

  // Weight & measurements trend (Last 28 days or available history)
  let weightAndMeasurements: TrainerClientComparison['weightAndMeasurements'];
  if (!link.shareWeight) {
    weightAndMeasurements = {
      scopeAvailable: false,
      periodLabel: `${cur28Start} to ${todayIso}`,
      checkpointsCount: 0,
      goalAlignment: 'insufficient_data',
      summary: 'Body weight and measurement trends are hidden by client privacy settings.',
    };
  } else {
    const ordered = [...progressLogs]
      .filter((p) => p.logDate <= todayIso)
      .sort((a, b) => a.logDate.localeCompare(b.logDate));
    const recent28 = ordered.filter((p) => p.logDate >= cur28Start);
    const activeSet = recent28.length >= 2 ? recent28 : ordered;
    const spanLabel =
      activeSet.length >= 2
        ? `${activeSet[0].logDate} to ${activeSet[activeSet.length - 1].logDate}`
        : `${cur28Start} to ${todayIso}`;

    if (activeSet.length < 2) {
      weightAndMeasurements = {
        scopeAvailable: true,
        periodLabel: spanLabel,
        checkpointsCount: ordered.length,
        latestWeightKg: ordered[ordered.length - 1]?.weightKg,
        goalAlignment: 'insufficient_data',
        summary:
          ordered.length === 1
            ? `Only 1 shared weight entry (${ordered[0].weightKg} kg on ${ordered[0].logDate}). Log at least 2 checkpoints to measure trend velocity.`
            : 'No shared body weight entries logged yet.',
      };
    } else {
      const first = activeSet[0];
      const latest = activeSet[activeSet.length - 1];
      const spanDays = Math.max(1, daysBetweenIso(first.logDate, latest.logDate));
      const weightDeltaKg = round1(latest.weightKg - first.weightKg);
      const weeklyRateKg = round1((weightDeltaKg / spanDays) * 7);

      const waistPts = activeSet.filter((p) => typeof p.waistCm === 'number' && p.waistCm > 0);
      const chestPts = activeSet.filter((p) => typeof p.chestCm === 'number' && p.chestCm > 0);
      const armsPts = activeSet.filter((p) => typeof p.armsCm === 'number' && p.armsCm > 0);

      const waistDeltaCm =
        waistPts.length >= 2
          ? round1((waistPts[waistPts.length - 1].waistCm || 0) - (waistPts[0].waistCm || 0))
          : undefined;
      const chestDeltaCm =
        chestPts.length >= 2
          ? round1((chestPts[chestPts.length - 1].chestCm || 0) - (chestPts[0].chestCm || 0))
          : undefined;
      const armsDeltaCm =
        armsPts.length >= 2
          ? round1((armsPts[armsPts.length - 1].armsCm || 0) - (armsPts[0].armsCm || 0))
          : undefined;

      const goalLower = (link.clientGoal || '').toLowerCase();
      let goalAlignment: 'aligned' | 'stalled' | 'concerning' | 'insufficient_data' = 'aligned';

      if (spanDays < 5) {
        goalAlignment = 'insufficient_data';
      } else if (goalLower.includes('fat') || goalLower.includes('lose') || goalLower.includes('cut')) {
        if (weeklyRateKg > 0.35 || weeklyRateKg < -1.1) {
          goalAlignment = 'concerning';
        } else if (Math.abs(weightDeltaKg) < 0.15 && (waistDeltaCm === undefined || waistDeltaCm >= 0)) {
          goalAlignment = 'stalled';
        }
      } else if (goalLower.includes('muscle') || goalLower.includes('bulk') || goalLower.includes('gain')) {
        if (weeklyRateKg < -0.3) {
          goalAlignment = 'concerning';
        } else if (weeklyRateKg < 0.05) {
          goalAlignment = 'stalled';
        }
      } else if (goalLower.includes('maint')) {
        if (Math.abs(weeklyRateKg) > 0.6) {
          goalAlignment = 'concerning';
        }
      }

      const measurementBits: string[] = [];
      if (waistDeltaCm !== undefined) {
        measurementBits.push(`waist ${waistDeltaCm >= 0 ? '+' : ''}${waistDeltaCm} cm`);
      }
      if (chestDeltaCm !== undefined) {
        measurementBits.push(`chest ${chestDeltaCm >= 0 ? '+' : ''}${chestDeltaCm} cm`);
      }
      if (armsDeltaCm !== undefined) {
        measurementBits.push(`arms ${armsDeltaCm >= 0 ? '+' : ''}${armsDeltaCm} cm`);
      }

      weightAndMeasurements = {
        scopeAvailable: true,
        periodLabel: spanLabel,
        checkpointsCount: activeSet.length,
        latestWeightKg: latest.weightKg,
        baselineWeightKg: first.weightKg,
        weightDeltaKg,
        weeklyRateKg,
        ...(waistDeltaCm !== undefined ? { waistDeltaCm } : {}),
        ...(chestDeltaCm !== undefined ? { chestDeltaCm } : {}),
        ...(armsDeltaCm !== undefined ? { armsDeltaCm } : {}),
        goalAlignment,
        summary: `From ${first.weightKg} kg (${first.logDate}) to ${latest.weightKg} kg (${latest.logDate}): ${weightDeltaKg >= 0 ? '+' : ''}${weightDeltaKg} kg (${weeklyRateKg >= 0 ? '+' : ''}${weeklyRateKg} kg/wk across ${activeSet.length} entries)${measurementBits.length ? `; ${measurementBits.join(', ')}` : ''}.`,
      };
    }
  }

  return {
    thisWeekVsLastWeek,
    last28VsPrevious28,
    workoutPlanComparison,
    nutritionVsTargets,
    weightAndMeasurements,
  };
}

function buildPriorityScore(
  category: TrainerAttentionCategory,
  severity: 'high' | 'medium' | 'low',
  priorityConfig: TrainerPriorityConfig
): number {
  const weight = priorityConfig[category] ?? DEFAULT_TRAINER_PRIORITY_CONFIG[category];
  const severityBonus = severity === 'high' ? 3 : severity === 'medium' ? 2 : 1;
  return weight * 10 + severityBonus;
}

export function buildTrainerClientIntelligence(params: {
  link: TrainerLink;
  meals?: MealLog[];
  workouts?: WorkoutSession[];
  adherence?: DailyAdherence[];
  progressLogs?: ProgressLog[];
  checkIns?: WeeklyCheckIn[];
  workoutPlans?: WorkoutPlan[];
  dietPlans?: DietPlan[];
  chatThreads?: ChatThread[];
  priorityConfig?: Partial<Record<TrainerAttentionCategory, unknown>> | null;
  todayIso: string;
}): TrainerClientIntelligenceReport {
  const todayIso = params.todayIso;
  const priorityConfig = normalizeTrainerPriorityConfig(params.priorityConfig);
  const scope = sanitizeSharedClientScope(params);
  const { link, meals, workouts, progressLogs, checkIns, adherence, workoutPlans, dietPlans, chatThread } =
    scope;

  const cur7Start = isoDateOffsetFrom(todayIso, -6);
  const cur14Start = isoDateOffsetFrom(todayIso, -13);
  const cur28Start = isoDateOffsetFrom(todayIso, -27);
  const dismissed = new Set(link.dismissedAlerts || []);

  const sortedWorkoutPlans = [...workoutPlans].sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  const activeWorkoutPlan = sortedWorkoutPlans[0] || null;
  const sortedDietPlans = [...dietPlans].sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  const activeDietPlan = sortedDietPlans[0] || null;

  const targetKcal = activeDietPlan?.targetKcal || 2000;
  const targetProtein = activeDietPlan?.targetProtein || 130;
  const targetFiberG = activeDietPlan?.targetFiberG || 28;
  const targetWorkoutDays = activeWorkoutPlan?.days?.length || 3;

  const comparisons = computeClientComparisons({ scope, todayIso });

  // Workout progression analysis (respects shareWorkouts)
  const progressionAnalysis = link.shareWorkouts
    ? analyzeWorkoutProgression({
        workoutSessions: workouts,
        activeWorkoutPlan,
        weeklyCheckIns: checkIns,
      })
    : null;

  // Nutrition intelligence (respects shareFood)
  const nutritionSnapshot: NutritionIntelligenceReport | null = link.shareFood
    ? analyzeNutritionIntelligence({
        mealLogs: meals,
        profile: {
          calorieTarget: targetKcal,
          proteinTarget: targetProtein,
          fiberTargetG: targetFiberG,
        },
        activeDietPlan,
        referenceDates: Array.from({ length: 7 }, (_, i) => isoDateOffsetFrom(todayIso, -6 + i)),
        windowDays: 7,
      })
    : null;

  // Gather dates of most recent shared activity
  const latestDatesByScope: Array<{ scope: string; date: string }> = [];
  if (link.shareWorkouts) {
    const latestW = [...workouts].sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))[0]?.sessionDate;
    const latestAdhW = [...adherence]
      .filter((a) => a.workoutDone)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
    const bestW = [latestW, latestAdhW].filter(Boolean).sort().pop();
    if (bestW) latestDatesByScope.push({ scope: 'workouts', date: bestW });
  }
  if (link.shareFood) {
    const latestM = [...meals]
      .filter((m) => m.status !== 'skipped')
      .sort((a, b) => b.logDate.localeCompare(a.logDate))[0]?.logDate;
    const latestAdhF = [...adherence]
      .filter((a) => a.foodLogged)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
    const bestF = [latestM, latestAdhF].filter(Boolean).sort().pop();
    if (bestF) latestDatesByScope.push({ scope: 'food', date: bestF });
  }
  if (link.shareWeight) {
    const latestP = [...progressLogs].sort((a, b) => b.logDate.localeCompare(a.logDate))[0]?.logDate;
    if (latestP) latestDatesByScope.push({ scope: 'weight', date: latestP });
  }

  const orderedCheckIns = [...checkIns]
    .map((ci) => ({
      ci,
      dateIso: timestampToIsoDate(ci.createdAt) || '',
    }))
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.ci.weekNumber - a.ci.weekNumber);
  const latestCheckInEntry = orderedCheckIns[0] || null;
  if (latestCheckInEntry?.dateIso) {
    latestDatesByScope.push({ scope: 'check-in', date: latestCheckInEntry.dateIso });
  }

  const mostRecentActivityDate =
    latestDatesByScope.map((x) => x.date).sort().pop() || '';
  const daysSinceAnyActivity = mostRecentActivityDate
    ? daysBetweenIso(mostRecentActivityDate, todayIso)
    : null;

  // Build attention signals (strictly separating missing data from confirmed issues)
  const attentionSignals: TrainerAttentionSignal[] = [];

  // 1. Unanswered messages
  if (chatThread && (chatThread.unreadForTrainer || 0) > 0) {
    const msgDate = timestampToIsoDate(chatThread.lastMessageAt) || todayIso;
    const alertId = `unanswered_messages:${link.clientId}:${chatThread.unreadForTrainer}:${msgDate}`;
    if (!dismissed.has(alertId)) {
      const severity: 'high' | 'medium' = (chatThread.unreadForTrainer || 0) >= 2 ? 'high' : 'medium';
      attentionSignals.push({
        id: alertId,
        clientId: link.clientId,
        clientName: link.clientName,
        category: 'unanswered_messages',
        severity,
        priorityScore: buildPriorityScore('unanswered_messages', severity, priorityConfig),
        title: `${link.clientName} sent ${chatThread.unreadForTrainer} unread message${chatThread.unreadForTrainer > 1 ? 's' : ''}`,
        detail: chatThread.lastMessage
          ? `Latest client message (${msgDate}): "${chatThread.lastMessage.slice(0, 120)}"`
          : `Client thread has ${chatThread.unreadForTrainer} pending message(s) awaiting coach reply.`,
        periodLabel: `As of ${msgDate}`,
        supportingData: `${chatThread.unreadForTrainer} unread message(s) in client chat thread`,
        isMissingData: false,
        recommendedTab: 'chat',
      });
    }
  }

  // 2. Missed scheduled workouts (only when shareWorkouts is true)
  const workouts7dCount = comparisons.thisWeekVsLastWeek.workoutsCurrent ?? 0;
  const recentWorkoutDateSet = new Set(workouts.map((w) => w.sessionDate));
  for (const row of adherence) {
    if (row.workoutDone) recentWorkoutDateSet.add(row.date);
  }
  const trainedLast3Days =
    recentWorkoutDateSet.has(todayIso) ||
    recentWorkoutDateSet.has(isoDateOffsetFrom(todayIso, -1)) ||
    recentWorkoutDateSet.has(isoDateOffsetFrom(todayIso, -2));

  if (link.shareWorkouts && !trainedLast3Days && workouts7dCount < targetWorkoutDays) {
    const alertId = `missed_workouts:${link.clientId}:${todayIso}`;
    if (!dismissed.has(alertId)) {
      const deficit = Math.max(1, targetWorkoutDays - workouts7dCount);
      const severity: 'high' | 'medium' = workouts7dCount === 0 ? 'high' : 'medium';
      attentionSignals.push({
        id: alertId,
        clientId: link.clientId,
        clientName: link.clientName,
        category: 'missed_workouts',
        severity,
        priorityScore: buildPriorityScore('missed_workouts', severity, priorityConfig),
        title: `${link.clientName} missed scheduled workouts`,
        detail: `${workouts7dCount} of ${targetWorkoutDays} scheduled workout(s) completed in the last 7 days (${cur7Start} to ${todayIso}), with 0 sessions in the past 3 days.`,
        periodLabel: `${cur7Start} to ${todayIso}`,
        supportingData: `${workouts7dCount}/${targetWorkoutDays} target sessions · 0 workouts in last 3 days (${deficit} behind pace)`,
        isMissingData: false,
        recommendedTab: 'workouts',
      });
    }
  }

  // 3. Low nutrition adherence (ONLY when confirmed via >= 2 well-logged days; NEVER on sparse logs!)
  if (link.shareFood && nutritionSnapshot && nutritionSnapshot.wellLoggedDays >= 2) {
    const lowAdherence =
      (nutritionSnapshot.adherenceRatePct !== null && nutritionSnapshot.adherenceRatePct < 60) ||
      nutritionSnapshot.avgProteinCompleteDays < targetProtein * 0.72 ||
      nutritionSnapshot.deviationDaysCount >= 2;
    if (lowAdherence) {
      const alertId = `low_nutrition_adherence:${link.clientId}:${todayIso}`;
      if (!dismissed.has(alertId)) {
        const severity: 'high' | 'medium' =
          nutritionSnapshot.avgProteinCompleteDays < targetProtein * 0.65 ||
          (nutritionSnapshot.adherenceRatePct ?? 100) < 45
            ? 'high'
            : 'medium';
        attentionSignals.push({
          id: alertId,
          clientId: link.clientId,
          clientName: link.clientName,
          category: 'low_nutrition_adherence',
          severity,
          priorityScore: buildPriorityScore('low_nutrition_adherence', severity, priorityConfig),
          title: `${link.clientName} has low nutrition adherence on logged days`,
          detail: `Across ${nutritionSnapshot.wellLoggedDays} well-logged days (${cur7Start} to ${todayIso}): avg ${nutritionSnapshot.avgCaloriesCompleteDays} kcal vs ${targetKcal} kcal target, ${nutritionSnapshot.avgProteinCompleteDays}g vs ${targetProtein}g protein.`,
          periodLabel: `${cur7Start} to ${todayIso}`,
          supportingData: `${nutritionSnapshot.wellLoggedDays}/7 well-logged days · Avg ${nutritionSnapshot.avgProteinCompleteDays}g/${targetProtein}g protein · ${nutritionSnapshot.adherenceRatePct ?? 0}% adherence`,
          isMissingData: false,
          recommendedTab: 'food',
        });
      }
    }
  }

  // 4. Incomplete or overdue check-ins (only if weight or photos shared)
  if (link.shareWeight || link.sharePhotos) {
    const cutoffCheckInIso = isoDateOffsetFrom(todayIso, -7);
    const hasUnreviewedCheckIn = Boolean(
      latestCheckInEntry && !latestCheckInEntry.ci.reviewedByTrainer
    );
    const checkInOverdue =
      !latestCheckInEntry ||
      (latestCheckInEntry.dateIso && latestCheckInEntry.dateIso < cutoffCheckInIso);
    const missingCheckInFields: string[] = [];
    if (latestCheckInEntry) {
      if (link.shareWeight && !(latestCheckInEntry.ci.weightKg > 0)) {
        missingCheckInFields.push('body weight');
      }
      if (
        link.sharePhotos &&
        !latestCheckInEntry.ci.frontPhotoId &&
        !latestCheckInEntry.ci.sidePhotoId &&
        !latestCheckInEntry.ci.backPhotoId
      ) {
        missingCheckInFields.push('progress photos');
      }
      if (!latestCheckInEntry.ci.note?.trim()) {
        missingCheckInFields.push('reflection note');
      }
    }

    if (hasUnreviewedCheckIn && latestCheckInEntry) {
      const alertId = `incomplete_checkins:unreviewed:${link.clientId}:w${latestCheckInEntry.ci.weekNumber}`;
      if (!dismissed.has(alertId)) {
        attentionSignals.push({
          id: alertId,
          clientId: link.clientId,
          clientName: link.clientName,
          category: 'incomplete_checkins',
          severity: 'medium',
          priorityScore: buildPriorityScore('incomplete_checkins', 'medium', priorityConfig),
          title: `${link.clientName} Week ${latestCheckInEntry.ci.weekNumber} check-in awaiting review`,
          detail: `Submitted${latestCheckInEntry.dateIso ? ` on ${latestCheckInEntry.dateIso}` : ''}: energy ${latestCheckInEntry.ci.energyLevel}/10, mood "${latestCheckInEntry.ci.mood}"${missingCheckInFields.length ? ` (missing ${missingCheckInFields.join(', ')})` : ''}.`,
          periodLabel: latestCheckInEntry.dateIso || `Week ${latestCheckInEntry.ci.weekNumber}`,
          supportingData: `Week ${latestCheckInEntry.ci.weekNumber} check-in · unreviewedByTrainer=true`,
          isMissingData: missingCheckInFields.length > 0,
          recommendedTab: link.sharePhotos ? 'photos' : 'progress',
        });
      }
    } else if (checkInOverdue || missingCheckInFields.length >= 2) {
      const alertId = `incomplete_checkins:${link.clientId}:${todayIso}`;
      if (!dismissed.has(alertId)) {
        attentionSignals.push({
          id: alertId,
          clientId: link.clientId,
          clientName: link.clientName,
          category: 'incomplete_checkins',
          severity: 'medium',
          priorityScore: buildPriorityScore('incomplete_checkins', 'medium', priorityConfig),
          title: checkInOverdue
            ? `${link.clientName} weekly check-in is overdue`
            : `${link.clientName} latest check-in is incomplete`,
          detail: checkInOverdue
            ? latestCheckInEntry
              ? `Last check-in was Week ${latestCheckInEntry.ci.weekNumber}${latestCheckInEntry.dateIso ? ` (${latestCheckInEntry.dateIso})` : ''}, over 7 days ago.`
              : `No weekly check-in submitted during ${cur14Start} to ${todayIso}.`
            : `Week ${latestCheckInEntry?.ci.weekNumber} check-in is missing ${missingCheckInFields.join(' and ')}.`,
          periodLabel: `${cur14Start} to ${todayIso}`,
          supportingData: latestCheckInEntry
            ? `Last check-in Week ${latestCheckInEntry.ci.weekNumber} (${latestCheckInEntry.dateIso || 'date N/A'})`
            : '0 shared check-ins in active history',
          isMissingData: true,
          recommendedTab: link.sharePhotos ? 'photos' : 'progress',
        });
      }
    }
  }

  // 5. Concerning progress trends (only when shareWeight is true)
  if (link.shareWeight && comparisons.weightAndMeasurements.goalAlignment === 'concerning') {
    const alertId = `concerning_progress:${link.clientId}:${todayIso}`;
    if (!dismissed.has(alertId)) {
      attentionSignals.push({
        id: alertId,
        clientId: link.clientId,
        clientName: link.clientName,
        category: 'concerning_progress',
        severity: 'high',
        priorityScore: buildPriorityScore('concerning_progress', 'high', priorityConfig),
        title: `${link.clientName} shows a concerning weight trend`,
        detail: `${comparisons.weightAndMeasurements.summary} Goal is "${link.clientGoal || 'General fitness'}".`,
        periodLabel: comparisons.weightAndMeasurements.periodLabel,
        supportingData: `${comparisons.weightAndMeasurements.checkpointsCount} shared weight logs · ${comparisons.weightAndMeasurements.weeklyRateKg} kg/wk vs goal "${link.clientGoal || 'General fitness'}"`,
        isMissingData: false,
        recommendedTab: 'progress',
      });
    }
  }

  // 6. Inactive / extended missing data (explicitly distinguished from poor adherence!)
  const hasAnySharedLogCategory = link.shareFood || link.shareWorkouts || link.shareWeight;
  const foodIsSparse =
    link.shareFood && nutritionSnapshot && nutritionSnapshot.wellLoggedDays < 2;
  if (
    hasAnySharedLogCategory &&
    ((daysSinceAnyActivity !== null && daysSinceAnyActivity >= 4) ||
      (daysSinceAnyActivity === null && scope.sharedScopesList.length > 0))
  ) {
    const alertId = `inactive_logging:${link.clientId}:${todayIso}`;
    if (!dismissed.has(alertId)) {
      const severity: 'medium' | 'low' =
        daysSinceAnyActivity === null || daysSinceAnyActivity >= 7 ? 'medium' : 'low';
      attentionSignals.push({
        id: alertId,
        clientId: link.clientId,
        clientName: link.clientName,
        category: 'inactive_logging',
        severity,
        priorityScore: buildPriorityScore('inactive_logging', severity, priorityConfig),
        title: `${link.clientName} has missing logs (${daysSinceAnyActivity !== null ? `${daysSinceAnyActivity}d inactive` : 'no logs yet'})`,
        detail:
          daysSinceAnyActivity !== null
            ? `No shared activity logged since ${mostRecentActivityDate} (${daysSinceAnyActivity} days ago). Treated as missing data, not confirmed poor adherence.`
            : `No shared workouts, meals, or weight entries logged across ${cur14Start} to ${todayIso}. Treated as missing data until baseline logs arrive.`,
        periodLabel: mostRecentActivityDate
          ? `${mostRecentActivityDate} to ${todayIso}`
          : `${cur14Start} to ${todayIso}`,
        supportingData: mostRecentActivityDate
          ? `Last shared activity: ${mostRecentActivityDate}`
          : `0 logs in shared scopes (${scope.sharedScopesList.join(', ')})`,
        isMissingData: true,
        recommendedTab: 'overview',
      });
    }
  } else if (foodIsSparse && !attentionSignals.some((s) => s.category === 'inactive_logging')) {
    const alertId = `inactive_logging:food_sparse:${link.clientId}:${todayIso}`;
    if (!dismissed.has(alertId)) {
      attentionSignals.push({
        id: alertId,
        clientId: link.clientId,
        clientName: link.clientName,
        category: 'inactive_logging',
        severity: 'low',
        priorityScore: buildPriorityScore('inactive_logging', 'low', priorityConfig),
        title: `${link.clientName} has incomplete food logs`,
        detail: `Only ${nutritionSnapshot.wellLoggedDays} well-logged day(s) and ${nutritionSnapshot.sparseLoggedDays} partial day(s) in ${cur7Start} to ${todayIso}. Do not assume calorie/protein deficit yet.`,
        periodLabel: `${cur7Start} to ${todayIso}`,
        supportingData: `${nutritionSnapshot.wellLoggedDays} well-logged, ${nutritionSnapshot.sparseLoggedDays} sparse, ${nutritionSnapshot.unloggedDays} unlogged days`,
        isMissingData: true,
        recommendedTab: 'food',
      });
    }
  }

  attentionSignals.sort((a, b) => b.priorityScore - a.priorityScore);

  // Build 10 Required Intelligence Sections — every insight cites supporting data + time period
  const missingDataSummary: string[] = [];
  if (scope.hiddenScopes.length > 0) {
    missingDataSummary.push(
      `Client privacy toggles hide: ${scope.hiddenScopes.join(', ')}. Analysis strictly excludes unshared scopes.`
    );
  }
  if (link.shareFood && nutritionSnapshot && nutritionSnapshot.wellLoggedDays < 3) {
    missingDataSummary.push(
      `Last 7 days (${cur7Start} to ${todayIso}): only ${nutritionSnapshot.wellLoggedDays} complete food-log day(s) (${nutritionSnapshot.unloggedDays} unlogged, ${nutritionSnapshot.sparseLoggedDays} partial).`
    );
  }
  if (link.shareWeight && comparisons.weightAndMeasurements.checkpointsCount < 2) {
    missingDataSummary.push(
      `Last 28 days (${cur28Start} to ${todayIso}): ${comparisons.weightAndMeasurements.checkpointsCount} shared weight entry/entries — insufficient to establish velocity.`
    );
  }
  if (
    (link.shareWeight || link.sharePhotos) &&
    orderedCheckIns.length === 0
  ) {
    missingDataSummary.push(
      `Last 14 days (${cur14Start} to ${todayIso}): 0 weekly check-ins submitted.`
    );
  }
  if (link.shareWorkouts && workouts.length === 0) {
    missingDataSummary.push(
      `Last 28 days (${cur28Start} to ${todayIso}): 0 completed workout sessions shared.`
    );
  }

  // Positive developments
  const positiveItems: string[] = [];
  if (link.shareWorkouts && workouts7dCount >= targetWorkoutDays) {
    positiveItems.push(
      `Hit weekly training frequency target: ${workouts7dCount}/${targetWorkoutDays} workouts during ${cur7Start} to ${todayIso}.`
    );
  }
  if (
    progressionAnalysis &&
    progressionAnalysis.prHistory.length > 0
  ) {
    const recentPr = progressionAnalysis.prHistory.find((pr) => pr.achievedDate >= cur28Start);
    if (recentPr) {
      positiveItems.push(
        `PR milestone on ${recentPr.achievedDate}: ${recentPr.exerciseName} at ${recentPr.bestWeightKg} kg × ${recentPr.bestReps} (e1RM ${recentPr.estimated1RmKg} kg).`
      );
    }
  }
  if (
    link.shareFood &&
    nutritionSnapshot &&
    nutritionSnapshot.wellLoggedDays >= 3 &&
    (nutritionSnapshot.adherenceRatePct ?? 0) >= 75
  ) {
    positiveItems.push(
      `Consistent nutrition execution (${cur7Start} to ${todayIso}): ${nutritionSnapshot.adherenceRatePct}% adherence across ${nutritionSnapshot.wellLoggedDays} well-logged days (${nutritionSnapshot.avgProteinCompleteDays}g/day protein).`
    );
  }
  if (link.shareWeight && comparisons.weightAndMeasurements.goalAlignment === 'aligned') {
    positiveItems.push(
      `Weight trajectory aligned with "${link.clientGoal || 'Fitness'}" (${comparisons.weightAndMeasurements.periodLabel}): ${comparisons.weightAndMeasurements.weightDeltaKg! >= 0 ? '+' : ''}${comparisons.weightAndMeasurements.weightDeltaKg} kg.`
    );
  }
  if (
    comparisons.thisWeekVsLastWeek.hasPriorBaseline &&
    link.shareWorkouts &&
    (comparisons.thisWeekVsLastWeek.volumeCurrentKg || 0) >
      (comparisons.thisWeekVsLastWeek.volumePreviousKg || 0)
  ) {
    positiveItems.push(
      `Training volume grew from ${(comparisons.thisWeekVsLastWeek.volumePreviousKg || 0).toLocaleString()} kg (${comparisons.thisWeekVsLastWeek.periodPreviousLabel}) to ${(comparisons.thisWeekVsLastWeek.volumeCurrentKg || 0).toLocaleString()} kg (${cur7Start} to ${todayIso}).`
    );
  }

  // Potential problems (confirmed issues only, NOT missing data)
  const problemItems: string[] = [];
  for (const sig of attentionSignals) {
    if (!sig.isMissingData) {
      problemItems.push(`${sig.title} (${sig.periodLabel}): ${sig.detail}`);
    }
  }
  if (progressionAnalysis && progressionAnalysis.plateaus.length > 0) {
    const p0 = progressionAnalysis.plateaus[0];
    problemItems.push(
      `Lift plateau on ${p0.exerciseName} (${p0.sessionsStalled} exposures in recent sessions): ${p0.detail}`
    );
  }
  if (progressionAnalysis?.deloadStatus.recommended) {
    problemItems.push(
      `Fatigue/deload signal (${cur14Start} to ${todayIso}): ${progressionAnalysis.deloadStatus.reason}`
    );
  }

  const confirmedAttentionCount = attentionSignals.filter((s) => !s.isMissingData).length;
  const currentStatus: TrainerInsightSection = {
    key: 'current_status',
    title: 'Current fitness status',
    status:
      confirmedAttentionCount > 0
        ? 'attention'
        : missingDataSummary.length > 0 && positiveItems.length === 0
          ? 'missing_data'
          : positiveItems.length > 0
            ? 'positive'
            : 'on_track',
    summary:
      confirmedAttentionCount > 0
        ? `${confirmedAttentionCount} confirmed coaching attention signal(s) detected across ${cur7Start} to ${todayIso} for goal "${link.clientGoal || 'General fitness'}".`
        : missingDataSummary.length > 0 && positiveItems.length === 0
          ? `Shared activity during ${cur7Start} to ${todayIso} is partial (${missingDataSummary.length} data gap(s)); review logging cadence before altering targets.`
          : `Client is actively progressing toward "${link.clientGoal || 'General fitness'}" across ${cur7Start} to ${todayIso}.`,
    periodLabel: `${cur7Start} to ${todayIso}`,
    supportingData: [
      `Goal: ${link.clientGoal || 'General fitness'}`,
      `Shared scopes: ${scope.sharedScopesList.join(', ') || 'None'}`,
      ...(mostRecentActivityDate
        ? [`Last shared log: ${mostRecentActivityDate}`]
        : ['No recent shared log date']),
    ],
    items: [
      `${workoutPlans.filter((p) => p.status === 'active').length} active workout plan(s), ${dietPlans.filter((p) => p.status === 'active').length} active diet plan(s)`,
      ...(chatThread
        ? [
            `Chat thread: ${chatThread.unreadForTrainer || 0} unread message(s) for trainer${chatThread.lastMessage ? ` · Latest: "${chatThread.lastMessage.slice(0, 70)}"` : ''}`,
          ]
        : ['No trainer-client chat thread messages yet']),
    ],
  };

  const nutritionAdherence: TrainerInsightSection = !link.shareFood
    ? {
        key: 'nutrition_adherence',
        title: 'Nutrition adherence',
        status: 'hidden',
        summary: 'Food logs are private (client disabled food sharing).',
        periodLabel: `${cur7Start} to ${todayIso}`,
        supportingData: ['shareFood = false'],
        items: [],
      }
    : nutritionSnapshot && nutritionSnapshot.wellLoggedDays < 2
      ? {
          key: 'nutrition_adherence',
          title: 'Nutrition adherence',
          status: 'missing_data',
          summary: `Insufficient well-logged days (${nutritionSnapshot.wellLoggedDays}/7 complete, ${nutritionSnapshot.sparseLoggedDays} sparse, ${nutritionSnapshot.unloggedDays} unlogged) during ${cur7Start} to ${todayIso} — cannot confirm poor adherence.`,
          periodLabel: `${cur7Start} to ${todayIso}`,
          supportingData: [
            `${nutritionSnapshot.wellLoggedDays} complete day(s) of 7`,
            `Prescribed target: ${targetKcal} kcal · ${targetProtein}g protein · ${targetFiberG}g fiber`,
          ],
          items: nutritionSnapshot.insights.map((i) => `${i.title}: ${i.detail}`),
        }
      : {
          key: 'nutrition_adherence',
          title: 'Nutrition adherence',
          status:
            (nutritionSnapshot?.adherenceRatePct ?? 0) >= 75 &&
            (nutritionSnapshot?.avgProteinCompleteDays ?? 0) >= targetProtein * 0.85
              ? 'positive'
              : 'watch',
          summary: comparisons.nutritionVsTargets.summary,
          periodLabel: `${cur7Start} to ${todayIso}`,
          supportingData: [
            `Well-logged days: ${nutritionSnapshot?.wellLoggedDays ?? 0}/7`,
            `Avg intake: ${nutritionSnapshot?.avgCaloriesCompleteDays ?? 0} kcal / ${nutritionSnapshot?.avgProteinCompleteDays ?? 0}g P / ${nutritionSnapshot?.avgFiberCompleteDays ?? 0}g fiber`,
            `Adherence: ${nutritionSnapshot?.adherenceRatePct ?? 0}% vs ${targetKcal} kcal / ${targetProtein}g P`,
          ],
          items: (nutritionSnapshot?.insights || []).map((i) => `${i.title}: ${i.detail}`),
        };

  const workoutAdherence: TrainerInsightSection = !link.shareWorkouts
    ? {
        key: 'workout_adherence',
        title: 'Workout adherence',
        status: 'hidden',
        summary: 'Workout logs are private (client disabled workout sharing).',
        periodLabel: `${cur7Start} to ${todayIso}`,
        supportingData: ['shareWorkouts = false'],
        items: [],
      }
    : {
        key: 'workout_adherence',
        title: 'Workout adherence',
        status:
          workouts7dCount >= targetWorkoutDays
            ? 'positive'
            : workouts7dCount === 0
              ? 'attention'
              : 'watch',
        summary: `Completed ${workouts7dCount} of ${targetWorkoutDays} planned session(s) during ${cur7Start} to ${todayIso} (${(comparisons.thisWeekVsLastWeek.volumeCurrentKg || 0).toLocaleString()} kg volume; ${comparisons.last28VsPrevious28.workoutsCurrent ?? 0} sessions over last 28 days).`,
        periodLabel: `${cur7Start} to ${todayIso}`,
        supportingData: [
          `Last 7d: ${workouts7dCount}/${targetWorkoutDays} target sessions · ${(comparisons.thisWeekVsLastWeek.volumeCurrentKg || 0).toLocaleString()} kg`,
          `Prior 7d (${comparisons.thisWeekVsLastWeek.periodPreviousLabel}): ${comparisons.thisWeekVsLastWeek.workoutsPrevious ?? 0} sessions · ${(comparisons.thisWeekVsLastWeek.volumePreviousKg || 0).toLocaleString()} kg`,
        ],
        items: workouts
          .filter((w) => w.sessionDate >= cur14Start)
          .slice(0, 4)
          .map(
            (w) =>
              `${w.sessionDate}: ${w.title} (${(w.totalVolumeKg || 0).toLocaleString()} kg · ${Math.round((w.durationSec || 0) / 60)}m)`
          ),
      };

  const weightMeasurementTrends: TrainerInsightSection = !link.shareWeight
    ? {
        key: 'weight_measurement_trends',
        title: 'Weight & measurement trends',
        status: 'hidden',
        summary: 'Body weight & measurements are private (client disabled weight sharing).',
        periodLabel: `${cur28Start} to ${todayIso}`,
        supportingData: ['shareWeight = false'],
        items: [],
      }
    : {
        key: 'weight_measurement_trends',
        title: 'Weight & measurement trends',
        status:
          comparisons.weightAndMeasurements.goalAlignment === 'concerning'
            ? 'attention'
            : comparisons.weightAndMeasurements.goalAlignment === 'insufficient_data'
              ? 'missing_data'
              : comparisons.weightAndMeasurements.goalAlignment === 'aligned'
                ? 'positive'
                : 'watch',
        summary: comparisons.weightAndMeasurements.summary,
        periodLabel: comparisons.weightAndMeasurements.periodLabel,
        supportingData: [
          `Checkpoints analyzed: ${comparisons.weightAndMeasurements.checkpointsCount}`,
          ...(comparisons.weightAndMeasurements.latestWeightKg !== undefined
            ? [`Latest weight: ${comparisons.weightAndMeasurements.latestWeightKg} kg`]
            : []),
          ...(comparisons.weightAndMeasurements.weeklyRateKg !== undefined
            ? [`Weekly rate: ${comparisons.weightAndMeasurements.weeklyRateKg >= 0 ? '+' : ''}${comparisons.weightAndMeasurements.weeklyRateKg} kg/wk`]
            : []),
        ],
        items: [...progressLogs]
          .sort((a, b) => b.logDate.localeCompare(a.logDate))
          .slice(0, 4)
          .map(
            (p) =>
              `${p.logDate}: ${p.weightKg} kg${p.waistCm ? ` · Waist ${p.waistCm} cm` : ''}${p.chestCm ? ` · Chest ${p.chestCm} cm` : ''}${p.armsCm ? ` · Arms ${p.armsCm} cm` : ''}`
          ),
      };

  const strengthProgression: TrainerInsightSection = !link.shareWorkouts
    ? {
        key: 'strength_progression',
        title: 'Strength progression',
        status: 'hidden',
        summary: 'Exercise performance & progression require shared workouts.',
        periodLabel: `${cur28Start} to ${todayIso}`,
        supportingData: ['shareWorkouts = false'],
        items: [],
      }
    : !progressionAnalysis || progressionAnalysis.totalLifetimeSessions === 0
      ? {
          key: 'strength_progression',
          title: 'Strength progression',
          status: 'missing_data',
          summary: `No completed workout sets shared during ${cur28Start} to ${todayIso} to compute PRs or progression trends.`,
          periodLabel: `${cur28Start} to ${todayIso}`,
          supportingData: ['0 shared workout sessions'],
          items: [],
        }
      : {
          key: 'strength_progression',
          title: 'Strength progression',
          status: progressionAnalysis.plateaus.length > 0 ? 'watch' : 'positive',
          summary: `${progressionAnalysis.prHistory.length} tracked lift PR(s), ${progressionAnalysis.plateaus.length} plateau alert(s), avg recent RPE ${progressionAnalysis.avgRecentRpe ?? 'N/A'} across ${progressionAnalysis.totalLifetimeSessions} shared session(s).`,
          periodLabel: `${cur28Start} to ${todayIso}`,
          supportingData: [
            ...progressionAnalysis.prHistory
              .slice(0, 3)
              .map(
                (pr) =>
                  `${pr.exerciseName}: ${pr.bestWeightKg} kg × ${pr.bestReps} (e1RM ${pr.estimated1RmKg} kg on ${pr.achievedDate})`
              ),
          ],
          items: [
            ...progressionAnalysis.exerciseProgressions
              .slice(0, 3)
              .map((ep) => `${ep.exerciseName}: ${ep.actionLabel} — ${ep.reason}`),
            ...progressionAnalysis.plateaus.map(
              (pl) => `Plateau: ${pl.exerciseName} (${pl.sessionsStalled} exposures) — ${pl.suggestedFix}`
            ),
          ],
        };

  const recoveryCheckIns = orderedCheckIns.slice(0, 3);
  const avgEnergy =
    recoveryCheckIns.length > 0
      ? round1(
          recoveryCheckIns.reduce((s, x) => s + (x.ci.energyLevel || 0), 0) /
            recoveryCheckIns.length
        )
      : null;

  const recoveryObservations: TrainerInsightSection =
    !link.shareWeight && !link.sharePhotos && !link.shareWorkouts
      ? {
          key: 'recovery_observations',
          title: 'Recovery observations',
          status: 'hidden',
          summary: 'Check-ins and workout RPE are private based on current sharing toggles.',
          periodLabel: `${cur14Start} to ${todayIso}`,
          supportingData: ['Check-ins & workouts not shared'],
          items: [],
        }
      : {
          key: 'recovery_observations',
          title: 'Recovery observations',
          status:
            progressionAnalysis?.deloadStatus.recommended ||
            (avgEnergy !== null && avgEnergy <= 5)
              ? 'attention'
              : recoveryCheckIns.length === 0 && !progressionAnalysis?.avgRecentRpe
                ? 'missing_data'
                : 'on_track',
          summary:
            recoveryCheckIns.length > 0
              ? `Recent check-ins average ${avgEnergy}/10 energy${latestCheckInEntry ? ` (latest mood: "${latestCheckInEntry.ci.mood}" in Week ${latestCheckInEntry.ci.weekNumber})` : ''}${progressionAnalysis?.avgRecentRpe ? `; avg training RPE ${progressionAnalysis.avgRecentRpe}` : ''}.`
              : progressionAnalysis?.avgRecentRpe
                ? `No shared check-in energy scores yet; workout logs show avg RPE ${progressionAnalysis.avgRecentRpe} (${progressionAnalysis.deloadStatus.reason}).`
                : `No recovery feedback (check-in energy/mood or workout RPE) logged during ${cur14Start} to ${todayIso}.`,
          periodLabel: `${cur14Start} to ${todayIso}`,
          supportingData: [
            ...(latestCheckInEntry
              ? [
                  `Week ${latestCheckInEntry.ci.weekNumber} check-in: Energy ${latestCheckInEntry.ci.energyLevel}/10, Mood "${latestCheckInEntry.ci.mood}"`,
                ]
              : []),
            ...(progressionAnalysis?.avgRecentRpe
              ? [`Avg recent session RPE: ${progressionAnalysis.avgRecentRpe}`]
              : []),
          ],
          items: [
            ...recoveryCheckIns
              .filter((x) => Boolean(x.ci.note?.trim()))
              .map((x) => `Week ${x.ci.weekNumber} note: "${x.ci.note}"`),
            ...(progressionAnalysis?.deloadStatus.recommended
              ? [`Deload protocol: ${progressionAnalysis.deloadStatus.protocolSummary}`]
              : []),
          ],
        };

  const positiveDevelopments: TrainerInsightSection = {
    key: 'positive_developments',
    title: 'Positive developments',
    status: positiveItems.length > 0 ? 'positive' : 'on_track',
    summary:
      positiveItems.length > 0
        ? `${positiveItems.length} verified positive trend(s) observed in ${cur28Start} to ${todayIso}.`
        : `Steady baseline — encourage consistent logging during ${cur7Start} to ${todayIso} so wins can be tracked clearly.`,
    periodLabel: `${cur28Start} to ${todayIso}`,
    supportingData: positiveItems.slice(0, 3),
    items: positiveItems,
  };

  const potentialProblems: TrainerInsightSection = {
    key: 'potential_problems',
    title: 'Potential problems',
    status: problemItems.length > 0 ? 'attention' : 'on_track',
    summary:
      problemItems.length > 0
        ? `${problemItems.length} confirmed coaching issue(s) flagged from shared logs (${cur28Start} to ${todayIso}).`
        : `No confirmed adherence or progression problems detected in shared logs (${cur7Start} to ${todayIso}).`,
    periodLabel: `${cur28Start} to ${todayIso}`,
    supportingData: problemItems.slice(0, 3),
    items: problemItems,
  };

  const missingDataSection: TrainerInsightSection = {
    key: 'missing_data',
    title: 'Missing & unshared data',
    status: missingDataSummary.length > 0 ? 'missing_data' : 'positive',
    summary:
      missingDataSummary.length > 0
        ? `${missingDataSummary.length} visibility or logging gap(s) detected (${cur28Start} to ${todayIso}) — explicitly excluded from adherence penalties.`
        : `All enabled data scopes have recent entries across ${cur7Start} to ${todayIso}.`,
    periodLabel: `${cur28Start} to ${todayIso}`,
    supportingData: missingDataSummary,
    items: missingDataSummary,
  };

  // Build Structured Recommendations (strictly advisoryOnly: true)
  const planReviewNeeded: TrainerRecommendationItem = (() => {
    const reasons: string[] = [];
    if (!activeWorkoutPlan) reasons.push('no active workout plan assigned');
    if (link.shareWorkouts && workouts7dCount === 0 && workouts.length > 0) {
      reasons.push(`0 workouts logged in ${cur7Start} to ${todayIso}`);
    }
    if (progressionAnalysis?.deloadStatus.recommended) {
      reasons.push(progressionAnalysis.deloadStatus.reason);
    }
    if (comparisons.weightAndMeasurements.goalAlignment === 'stalled') {
      reasons.push(`weight stalled over ${comparisons.weightAndMeasurements.periodLabel}`);
    }
    const needsReview = reasons.length > 0;
    return {
      id: `rec_plan_review_${link.clientId}`,
      kind: 'plan_review',
      priority: needsReview ? 'high' : 'low',
      title: needsReview ? 'Current plan review suggested' : 'Current plan remains well-matched',
      rationale: needsReview
        ? `Triggered by: ${reasons.join('; ')}.`
        : `Active plan execution and recovery signals during ${cur7Start} to ${todayIso} do not require immediate structural changes.`,
      supportingData: `${cur7Start} to ${todayIso} · ${workouts7dCount}/${targetWorkoutDays} workouts · Plan: ${activeWorkoutPlan?.title || 'None'}`,
      suggestedAction: needsReview
        ? 'Review schedule feasibility and weekly set volume with client before editing plan.'
        : 'Maintain current split and reassess after next weekly check-in.',
      advisoryOnly: true,
    };
  })();

  const exerciseModifications: TrainerRecommendationItem[] = link.shareWorkouts
    ? (progressionAnalysis?.plateaus || []).slice(0, 3).map((pl, idx) => ({
        id: `rec_ex_mod_${link.clientId}_${idx}`,
        kind: 'exercise_modification',
        priority: pl.sessionsStalled >= 3 ? 'high' : 'medium',
        title: `Modify ${pl.exerciseName}`,
        rationale: `${pl.detail} (observed across recent shared sessions).`,
        supportingData: `${pl.sessionsStalled} exposures without e1RM progression`,
        suggestedAction: pl.suggestedFix,
        advisoryOnly: true,
      }))
    : [];

  const nutritionReassessment: TrainerRecommendationItem | null = (() => {
    if (!link.shareFood) return null;
    if (nutritionSnapshot && nutritionSnapshot.wellLoggedDays < 2) {
      return {
        id: `rec_nutr_logging_${link.clientId}`,
        kind: 'nutrition_target',
        priority: 'low',
        title: 'Hold macro changes until logging stabilizes',
        rationale: `Only ${nutritionSnapshot.wellLoggedDays} well-logged day(s) in ${cur7Start} to ${todayIso}. Changing targets now risks reacting to incomplete logs.`,
        supportingData: `${nutritionSnapshot.wellLoggedDays} complete, ${nutritionSnapshot.sparseLoggedDays} sparse, ${nutritionSnapshot.unloggedDays} unlogged days`,
        suggestedAction: 'Ask client for 3 full days of food tracking before adjusting calories or protein.',
        advisoryOnly: true,
      };
    }
    const needsAdjustment =
      comparisons.weightAndMeasurements.goalAlignment === 'concerning' ||
      (nutritionSnapshot &&
        (nutritionSnapshot.avgProteinCompleteDays < targetProtein * 0.78 ||
          Math.abs(comparisons.nutritionVsTargets.calorieDeltaPct || 0) >= 18));
    if (!needsAdjustment || !nutritionSnapshot) return null;

    return {
      id: `rec_nutr_adjust_${link.clientId}`,
      kind: 'nutrition_target',
      priority: comparisons.weightAndMeasurements.goalAlignment === 'concerning' ? 'high' : 'medium',
      title: 'Reassess nutrition targets & adherence bottlenecks',
      rationale: `${comparisons.nutritionVsTargets.summary} ${link.shareWeight ? comparisons.weightAndMeasurements.summary : ''}`.trim(),
      supportingData: `${nutritionSnapshot.wellLoggedDays}/7 well-logged days (${cur7Start} to ${todayIso})`,
      suggestedAction:
        nutritionSnapshot.avgProteinCompleteDays < targetProtein * 0.78
          ? `Add practical 20–30g protein anchors (paneer, curd, soya, eggs, whey) or adjust ${targetProtein}g target with client.`
          : `Review ${targetKcal} kcal target alignment with client hunger and weight velocity.`,
      advisoryOnly: true,
    };
  })();

  const guidanceNeeded: TrainerRecommendationItem[] = [];
  if (avgEnergy !== null && avgEnergy <= 5) {
    guidanceNeeded.push({
      id: `rec_guidance_energy_${link.clientId}`,
      kind: 'client_guidance',
      priority: 'high',
      title: 'Recovery & fatigue check-in needed',
      rationale: `Reported check-in energy averaged ${avgEnergy}/10 across recent check-ins.`,
      supportingData: `Week ${latestCheckInEntry?.ci.weekNumber ?? '?'} energy ${latestCheckInEntry?.ci.energyLevel ?? avgEnergy}/10`,
      suggestedAction: 'Discuss sleep, stress, and whether a lighter recovery week helps.',
      advisoryOnly: true,
    });
  }
  if (foodIsSparse) {
    guidanceNeeded.push({
      id: `rec_guidance_logging_${link.clientId}`,
      kind: 'client_guidance',
      priority: 'medium',
      title: 'Simplify food logging workflow',
      rationale: `Sparse food logs (${nutritionSnapshot?.sparseLoggedDays ?? 0} partial, ${nutritionSnapshot?.unloggedDays ?? 0} empty days during ${cur7Start} to ${todayIso}) suggest tracking friction.`,
      supportingData: `${nutritionSnapshot?.wellLoggedDays ?? 0}/7 well-logged days`,
      suggestedAction: 'Suggest logging 2 anchor high-protein meals or saved templates instead of every snack.',
      advisoryOnly: true,
    });
  }
  if (chatThread && (chatThread.unreadForTrainer || 0) > 0) {
    guidanceNeeded.push({
      id: `rec_guidance_reply_${link.clientId}`,
      kind: 'client_guidance',
      priority: 'high',
      title: 'Reply to client message',
      rationale: `Client has ${chatThread.unreadForTrainer} unread message(s) waiting in chat.`,
      supportingData: `Last message snippet: "${(chatThread.lastMessage || '').slice(0, 80)}"`,
      suggestedAction: 'Open Chat tab and send a clear response.',
      advisoryOnly: true,
    });
  }

  // Contextual follow-up questions (1-click draftable to chat, never auto-sent)
  const followUpQuestions: string[] = [];
  if (chatThread && (chatThread.unreadForTrainer || 0) > 0) {
    followUpQuestions.push(
      `Hey ${link.clientName.split(' ')[0]}, I saw your message — how are you feeling heading into this week's sessions?`
    );
  }
  if (link.shareWorkouts && workouts7dCount < targetWorkoutDays) {
    followUpQuestions.push(
      `I noticed ${workouts7dCount} of ${targetWorkoutDays} sessions logged this past week (${cur7Start}–${todayIso}) — did schedule or soreness get in the way?`
    );
  }
  if (foodIsSparse) {
    followUpQuestions.push(
      `Quick check on nutrition tracking: would saving your usual breakfast and lunch as 1-tap meals make logging easier this week?`
    );
  } else if (
    link.shareFood &&
    nutritionSnapshot &&
    nutritionSnapshot.avgProteinCompleteDays < targetProtein * 0.8
  ) {
    followUpQuestions.push(
      `Protein averaged ${nutritionSnapshot.avgProteinCompleteDays}g vs ${targetProtein}g across your well-logged days — which meal slot feels hardest to hit protein in?`
    );
  }
  if (avgEnergy !== null && avgEnergy <= 6) {
    followUpQuestions.push(
      `Your Week ${latestCheckInEntry?.ci.weekNumber ?? ''} energy check-in was ${avgEnergy}/10 — how have sleep and soreness felt after training?`
    );
  }
  if (followUpQuestions.length === 0) {
    followUpQuestions.push(
      `Solid consistency this week (${cur7Start}–${todayIso})! Which movement or meal felt best, and anything you'd like tweaked next week?`
    );
  }

  const coachingActionStrings: string[] = [
    planReviewNeeded.priority !== 'low' ? `${planReviewNeeded.title}: ${planReviewNeeded.suggestedAction}` : '',
    ...(nutritionReassessment ? [`${nutritionReassessment.title}: ${nutritionReassessment.suggestedAction}`] : []),
    ...exerciseModifications.map((m) => `${m.title}: ${m.suggestedAction}`),
    ...guidanceNeeded.map((g) => `${g.title}: ${g.suggestedAction}`),
  ].filter(Boolean);

  const suggestedCoachingActions: TrainerInsightSection = {
    key: 'suggested_coaching_actions',
    title: 'Suggested coaching actions',
    status: coachingActionStrings.length > 0 ? 'watch' : 'positive',
    summary:
      coachingActionStrings.length > 0
        ? `${coachingActionStrings.length} advisory suggestion(s) ready for coach review (no plan or target changes are auto-applied).`
        : 'Keep current plan steady and send a quick positive reinforcement check-in.',
    periodLabel: `${cur7Start} to ${todayIso}`,
    supportingData: ['Advisory suggestions only — trainer approves every change'],
    items: coachingActionStrings.length > 0 ? coachingActionStrings : [followUpQuestions[0]],
  };

  return {
    clientId: link.clientId,
    clientName: link.clientName,
    clientGoal: link.clientGoal || 'General fitness',
    generatedDate: todayIso,
    advisoryOnly: true,
    disclaimer: 'AI coaching suggestions only — trainer makes all final plan and target decisions.',
    sharedScopes: {
      shareFood: link.shareFood,
      shareWorkouts: link.shareWorkouts,
      shareWeight: link.shareWeight,
      sharePhotos: link.sharePhotos,
    },
    hiddenScopes: scope.hiddenScopes,
    missingDataSummary,
    attentionSignals,
    sections: {
      currentStatus,
      nutritionAdherence,
      workoutAdherence,
      weightMeasurementTrends,
      strengthProgression,
      recoveryObservations,
      positiveDevelopments,
      potentialProblems,
      missingData: missingDataSection,
      suggestedCoachingActions,
    },
    comparisons,
    recommendations: {
      planReviewNeeded,
      exerciseModifications,
      nutritionReassessment,
      guidanceNeeded,
      followUpQuestions: followUpQuestions.slice(0, 4),
    },
    progressionHighlights: {
      stalledExercises: (progressionAnalysis?.plateaus || []).slice(0, 4),
      deloadRecommended: Boolean(progressionAnalysis?.deloadStatus.recommended),
      deloadUrgency: progressionAnalysis?.deloadStatus.urgency || 'none',
      deloadReason: progressionAnalysis?.deloadStatus.reason || '',
      topPrs: (progressionAnalysis?.prHistory || []).slice(0, 4).map((pr) => ({
        exerciseName: pr.exerciseName,
        bestWeightKg: pr.bestWeightKg,
        bestReps: pr.bestReps,
        achievedDate: pr.achievedDate,
      })),
    },
    nutritionReportSnapshot: nutritionSnapshot,
  };
}

export function buildTrainerAttentionQueue(params: {
  links: TrainerLink[];
  meals?: MealLog[];
  workouts?: WorkoutSession[];
  adherence?: DailyAdherence[];
  progressLogs?: ProgressLog[];
  checkIns?: WeeklyCheckIn[];
  workoutPlans?: WorkoutPlan[];
  dietPlans?: DietPlan[];
  chatThreads?: ChatThread[];
  priorityConfig?: Partial<Record<TrainerAttentionCategory, unknown>> | null;
  todayIso: string;
}): {
  queue: TrainerAttentionSignal[];
  reportsByClientId: Map<string, TrainerClientIntelligenceReport>;
  priorityConfig: TrainerPriorityConfig;
} {
  const priorityConfig = normalizeTrainerPriorityConfig(params.priorityConfig);
  const activeLinks = params.links.filter((l) => l.status === 'active');
  const reportsByClientId = new Map<string, TrainerClientIntelligenceReport>();
  const queue: TrainerAttentionSignal[] = [];

  for (const link of activeLinks) {
    const report = buildTrainerClientIntelligence({
      link,
      meals: params.meals,
      workouts: params.workouts,
      adherence: params.adherence,
      progressLogs: params.progressLogs,
      checkIns: params.checkIns,
      workoutPlans: params.workoutPlans,
      dietPlans: params.dietPlans,
      chatThreads: params.chatThreads,
      priorityConfig,
      todayIso: params.todayIso,
    });
    reportsByClientId.set(link.clientId, report);
    queue.push(...report.attentionSignals);
  }

  queue.sort((a, b) => b.priorityScore - a.priorityScore);
  return { queue, reportsByClientId, priorityConfig };
}
