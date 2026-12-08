import {
  type DietPlan,
  type DietPlanDay,
  type FitnessGoal,
  type MealLog,
  type PlanExercise,
  type ProgressLog,
  SAFETY_CALORIE_FLOORS,
  type TrainerLink,
  type UserProfile,
  type WeeklyAdaptationDecision,
  type WeeklyAdaptivePeriodMetrics,
  type WeeklyCheckIn,
  type WeeklyDataReliability,
  type WeeklyNutritionAdaptationProposal,
  type WeeklySummaryRecord,
  type WeeklyWorkoutAdaptationProposal,
  type WorkoutPlan,
  type WorkoutPlanDay,
  type WorkoutSession,
} from '../types/calotrix.ts';
import { analyzeWorkoutProgression, buildDeloadAdjustedDays, findExerciseSubstitutions } from './workoutIntelligence.ts';
import { estimateFoodFiberG, isTextCompatibleWithDietAndAllergies } from './nutritionIntelligence.ts';

export const DEFAULT_COACHING_TIMEZONE = 'Asia/Kolkata';

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export interface TimezoneDateParts {
  timezone: string;
  dateIso: string; // YYYY-MM-DD
  weekdayShort: string;
  weekdayIndex: number; // 0 = Sun, 1 = Mon ... 6 = Sat
  hour: number;
  minute: number;
}

export function sanitizeIanaTimezone(timezone?: string): string {
  const candidate = (timezone || DEFAULT_COACHING_TIMEZONE).trim() || DEFAULT_COACHING_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_COACHING_TIMEZONE;
  }
}

export function shiftIsoDateDays(baseIso: string, offsetDays: number): string {
  const [y, m, d] = baseIso.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getTimezoneDateParts(date: Date = new Date(), timezone?: string): TimezoneDateParts {
  const tz = sanitizeIanaTimezone(timezone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const year = byType.get('year') || '2026';
  const month = byType.get('month') || '01';
  const day = byType.get('day') || '01';
  const weekdayShort = byType.get('weekday') || 'Sun';
  const hour = Number(byType.get('hour') || '12') % 24;
  const minute = Number(byType.get('minute') || '0');
  return {
    timezone: tz,
    dateIso: `${year}-${month}-${day}`,
    weekdayShort,
    weekdayIndex: WEEKDAY_MAP[weekdayShort] ?? 0,
    hour,
    minute,
  };
}

/**
 * Resolves the Mon–Sun evaluation cycle weekKey (the Sunday YYYY-MM-DD date of the cycle)
 * and the current 7d vs previous 7d date windows in the user's timezone.
 */
export function getPrevious7DayWindowInTimezone(params: {
  timezone?: string;
  now?: Date;
  localDateOverride?: string;
}): {
  timezone: string;
  localDate: string;
  weekdayIndex: number;
  hour: number;
  weekKey: string;
  periodStart: string;
  periodEnd: string;
  previousPeriodStart: string;
  previousPeriodEnd: string;
} {
  const parts = getTimezoneDateParts(params.now || new Date(), params.timezone);
  const localDate =
    params.localDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(params.localDateOverride)
      ? params.localDateOverride
      : parts.dateIso;

  // Determine Mon-Sun cycle index from localDate
  const [y, m, d] = localDate.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
  const currentCycleMonday = shiftIsoDateDays(localDate, -daysSinceMonday);
  const currentCycleSunday = shiftIsoDateDays(currentCycleMonday, 6);
  const previousCycleSunday = shiftIsoDateDays(currentCycleMonday, -1);

  // On Sunday or when forced on a specific day we evaluate the 7-day rolling window ending today,
  // while Mon-Tue catch-up evaluates the just-finished cycle if missing.
  const weekKey = utcDay === 0 || utcDay >= 5 ? currentCycleSunday : previousCycleSunday;
  const periodEnd = utcDay === 0 || utcDay >= 5 ? localDate : previousCycleSunday;
  const periodStart = shiftIsoDateDays(periodEnd, -6);
  const previousPeriodEnd = shiftIsoDateDays(periodStart, -1);
  const previousPeriodStart = shiftIsoDateDays(previousPeriodEnd, -6);

  return {
    timezone: parts.timezone,
    localDate,
    weekdayIndex: utcDay,
    hour: parts.hour,
    weekKey,
    periodStart,
    periodEnd,
    previousPeriodStart,
    previousPeriodEnd,
  };
}

/**
 * Determines whether background Sunday (or missed-week Mon/Tue catch-up) execution is due
 * in the user's local timezone.
 */
export function isWeeklyRunDueInTimezone(params: {
  timezone?: string;
  now?: Date;
  completedWeekKeys?: string[];
  windowStartHourLocal?: number;
  forceRun?: boolean;
}): {
  due: boolean;
  reason: 'sunday_window' | 'missed_week_catchup' | 'forced' | 'already_completed' | 'not_due_yet';
  weekKey: string;
  localDate: string;
  timezone: string;
  weekdayIndex: number;
  hour: number;
} {
  const win = getPrevious7DayWindowInTimezone({
    timezone: params.timezone,
    now: params.now,
  });
  const completed = new Set(params.completedWeekKeys || []);
  const startHour = typeof params.windowStartHourLocal === 'number' ? params.windowStartHourLocal : 18;

  if (params.forceRun) {
    return {
      due: true,
      reason: 'forced',
      weekKey: win.weekKey,
      localDate: win.localDate,
      timezone: win.timezone,
      weekdayIndex: win.weekdayIndex,
      hour: win.hour,
    };
  }

  if (completed.has(win.weekKey)) {
    return {
      due: false,
      reason: 'already_completed',
      weekKey: win.weekKey,
      localDate: win.localDate,
      timezone: win.timezone,
      weekdayIndex: win.weekdayIndex,
      hour: win.hour,
    };
  }

  if (win.weekdayIndex === 0 && win.hour >= startHour) {
    return {
      due: true,
      reason: 'sunday_window',
      weekKey: win.weekKey,
      localDate: win.localDate,
      timezone: win.timezone,
      weekdayIndex: win.weekdayIndex,
      hour: win.hour,
    };
  }

  // Monday or Tuesday catch-up if Sunday job wasn't completed for previous weekKey
  if (win.weekdayIndex === 1 || win.weekdayIndex === 2) {
    return {
      due: true,
      reason: 'missed_week_catchup',
      weekKey: win.weekKey,
      localDate: win.localDate,
      timezone: win.timezone,
      weekdayIndex: win.weekdayIndex,
      hour: win.hour,
    };
  }

  return {
    due: false,
    reason: 'not_due_yet',
    weekKey: win.weekKey,
    localDate: win.localDate,
    timezone: win.timezone,
    weekdayIndex: win.weekdayIndex,
    hour: win.hour,
  };
}

export interface CollectedWeeklySnapshot {
  userId: string;
  trainerId?: string;
  sharedWithTrainer: boolean;
  weekKey: string;
  periodStart: string;
  periodEnd: string;
  previousPeriodStart: string;
  previousPeriodEnd: string;
  timezone: string;
  profile: Partial<UserProfile>;
  activeDietPlan: DietPlan | null;
  activeWorkoutPlan: WorkoutPlan | null;
  sharing: {
    shareFood: boolean;
    shareWorkouts: boolean;
    shareWeight: boolean;
    sharePhotos: boolean;
  };
  metrics: WeeklyAdaptivePeriodMetrics;
  dataReliability: WeeklyDataReliability;
  incompleteLoggingDays: number;
  missingDataNotices: string[];
  latestCheckIn: WeeklyCheckIn | null;
  previousCheckIn: WeeklyCheckIn | null;
  activityScheduleNote?: string;
  exerciseHighlights: string[];
  avgRecentRpe?: number;
  plateauCount: number;
}

export function computeUserCalorieFloor(profile: Partial<UserProfile>): {
  floor: number;
  isMinor: boolean;
  isUnderweight: boolean;
  ageYears?: number;
  bmi?: number;
} {
  const sex = profile.sex === 'female' ? 'female' : profile.sex === 'other' ? 'other' : 'male';
  const baseFloor = SAFETY_CALORIE_FLOORS[sex] || 1350;
  const currentYear = new Date().getUTCFullYear();
  const ageYears = profile.birthYear ? Math.max(10, currentYear - profile.birthYear) : undefined;
  const isMinor = typeof ageYears === 'number' && ageYears < 18;
  const heightM = (profile.heightCm || 0) > 0 ? Number(profile.heightCm) / 100 : 0;
  const bmi =
    heightM > 0 && (profile.weightKg || 0) > 0
      ? Number((Number(profile.weightKg) / (heightM * heightM)).toFixed(1))
      : undefined;
  const isUnderweight = typeof bmi === 'number' && bmi < 18.5;
  const floor = isMinor ? Math.max(baseFloor, profile.tdee || 1800) : baseFloor;
  return { floor, isMinor, isUnderweight, ageYears, bmi };
}

function enumerateDatesBetween(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < 14; i++) {
    const d = shiftIsoDateDays(startIso, i);
    out.push(d);
    if (d === endIso) break;
  }
  return out;
}

export function collectWeeklyCoachingSnapshot(params: {
  userId: string;
  profile: Partial<UserProfile>;
  mealLogs: MealLog[];
  workoutSessions: WorkoutSession[];
  progressLogs: ProgressLog[];
  weeklyCheckIns: WeeklyCheckIn[];
  activeDietPlan?: DietPlan | null;
  activeWorkoutPlan?: WorkoutPlan | null;
  trainerLink?: TrainerLink | null;
  respectSharingPermissions?: boolean;
  timezone?: string;
  now?: Date;
  localDateOverride?: string;
  activityScheduleNote?: string;
  checkInOverride?: {
    weightKg?: number;
    waistCm?: number;
    energyLevel?: number;
    mood?: string;
    note?: string;
  };
}): CollectedWeeklySnapshot {
  const win = getPrevious7DayWindowInTimezone({
    timezone: params.timezone || params.profile.timezone,
    now: params.now,
    localDateOverride: params.localDateOverride,
  });

  const link = params.trainerLink && params.trainerLink.status === 'active' ? params.trainerLink : null;
  const respect = Boolean(params.respectSharingPermissions && link);
  const sharing = {
    shareFood: respect ? Boolean(link?.shareFood) : true,
    shareWorkouts: respect ? Boolean(link?.shareWorkouts) : true,
    shareWeight: respect ? Boolean(link?.shareWeight) : true,
    sharePhotos: respect ? Boolean(link?.sharePhotos) : true,
  };

  const hiddenScopes: string[] = [];
  if (!sharing.shareFood) hiddenScopes.push('food');
  if (!sharing.shareWorkouts) hiddenScopes.push('workouts');
  if (!sharing.shareWeight) hiddenScopes.push('weight');
  if (!sharing.sharePhotos) hiddenScopes.push('photos');

  const safeMeals = sharing.shareFood
    ? params.mealLogs.filter((m) => m.status !== 'planned')
    : [];
  const safeWorkouts = sharing.shareWorkouts ? params.workoutSessions : [];
  const safeProgress = sharing.shareWeight ? params.progressLogs : [];
  const safeCheckInsRaw =
    sharing.shareWeight || sharing.sharePhotos ? params.weeklyCheckIns : [];

  const sortedCheckIns = [...safeCheckInsRaw].sort((a, b) => (b.weekNumber || 0) - (a.weekNumber || 0));
  const syntheticCheckIn: WeeklyCheckIn | null = params.checkInOverride
    ? {
        id: 'override',
        userId: params.userId,
        weekNumber: (sortedCheckIns[0]?.weekNumber || 0) + 1,
        weightKg: params.checkInOverride.weightKg ?? sortedCheckIns[0]?.weightKg ?? params.profile.weightKg ?? 70,
        waistCm: params.checkInOverride.waistCm ?? sortedCheckIns[0]?.waistCm,
        energyLevel: params.checkInOverride.energyLevel ?? 7,
        mood: params.checkInOverride.mood || 'steady',
        frontPhotoId: '',
        sidePhotoId: '',
        backPhotoId: '',
        note: params.checkInOverride.note || '',
      }
    : null;

  const latestCheckIn = syntheticCheckIn || sortedCheckIns[0] || null;
  const previousCheckIn = syntheticCheckIn ? sortedCheckIns[0] || null : sortedCheckIns[1] || null;

  const missingDataNotices: string[] = [];
  if (hiddenScopes.length > 0) {
    missingDataNotices.push(`Client sharing paused for: ${hiddenScopes.join(', ')}.`);
  }

  // Nutrition aggregation over current 7d vs previous 7d
  const currentDates = enumerateDatesBetween(win.periodStart, win.periodEnd);
  const prevDates = enumerateDatesBetween(win.previousPeriodStart, win.previousPeriodEnd);
  const calTarget = Math.max(1200, Math.round(params.activeDietPlan?.targetKcal || params.profile.calorieTarget || 2100));
  const proteinTarget = Math.max(40, Math.round(params.activeDietPlan?.targetProtein || params.profile.proteinTarget || 130));

  let wellLoggedFoodDays = 0;
  let sparseLoggedFoodDays = 0;
  let unloggedFoodDays = 0;
  let confirmedLowAdherenceFoodDays = 0;
  let curCalSum = 0;
  let curProSum = 0;
  let curCarbSum = 0;
  let curFatSum = 0;
  let curFiberSum = 0;
  let curCalHitDays = 0;
  let curProHitDays = 0;
  let plannedMatchedMeals = 0;
  let totalFoodMeals = 0;

  let prevWellDays = 0;
  let prevCalSum = 0;
  let prevProSum = 0;

  if (sharing.shareFood) {
    for (const d of currentDates) {
      const dayMeals = safeMeals.filter((m) => m.logDate === d);
      if (dayMeals.length === 0) {
        unloggedFoodDays += 1;
        continue;
      }
      const cals = dayMeals.reduce((s, m) => s + (m.calories || 0), 0);
      const pro = dayMeals.reduce((s, m) => s + (m.protein || 0), 0);
      const carb = dayMeals.reduce((s, m) => s + (m.carbs || 0), 0);
      const fat = dayMeals.reduce((s, m) => s + (m.fat || 0), 0);
      const fib = dayMeals.reduce(
        (s, m) =>
          s +
          (typeof m.fiber === 'number'
            ? m.fiber
            : estimateFoodFiberG({
                name: m.foodName,
                servingLabel: m.servingLabel,
                calories: m.calories,
                protein: m.protein,
                carbs: m.carbs,
                fat: m.fat,
              })),
        0
      );

      // Distinguish sparse logging (e.g. 1 coffee/snack < 700 kcal) from a real full-day nutrition record
      const isReliableDay = dayMeals.length >= 2 || cals >= 700;
      if (!isReliableDay) {
        sparseLoggedFoodDays += 1;
        continue;
      }

      wellLoggedFoodDays += 1;
      curCalSum += cals;
      curProSum += pro;
      curCarbSum += carb;
      curFatSum += fat;
      curFiberSum += fib;

      const calOk = cals >= calTarget * 0.85 && cals <= calTarget * 1.15;
      const proOk = pro >= proteinTarget * 0.85;
      if (calOk) curCalHitDays += 1;
      if (proOk) curProHitDays += 1;
      if (!calOk || !proOk) confirmedLowAdherenceFoodDays += 1;

      dayMeals.forEach((m) => {
        totalFoodMeals += 1;
        if (m.source === 'coach_plan' || m.status === 'eaten') {
          plannedMatchedMeals += 1;
        }
      });
    }

    for (const d of prevDates) {
      const dayMeals = safeMeals.filter((m) => m.logDate === d);
      if (dayMeals.length === 0) continue;
      const cals = dayMeals.reduce((s, m) => s + (m.calories || 0), 0);
      const pro = dayMeals.reduce((s, m) => s + (m.protein || 0), 0);
      if (dayMeals.length >= 2 || cals >= 700) {
        prevWellDays += 1;
        prevCalSum += cals;
        prevProSum += pro;
      }
    }

    if (sparseLoggedFoodDays + unloggedFoodDays >= 4) {
      missingDataNotices.push(
        `Food logging incomplete on ${sparseLoggedFoodDays + unloggedFoodDays}/7 days (${wellLoggedFoodDays} reliable day(s), ${sparseLoggedFoodDays} partial day(s)). Not marking unlogged days as diet failure.`
      );
    }
  }

  const currentAvgCalories = wellLoggedFoodDays > 0 ? Math.round(curCalSum / wellLoggedFoodDays) : null;
  const previousAvgCalories = prevWellDays > 0 ? Math.round(prevCalSum / prevWellDays) : null;
  const currentAvgProtein = wellLoggedFoodDays > 0 ? Math.round(curProSum / wellLoggedFoodDays) : null;
  const previousAvgProtein = prevWellDays > 0 ? Math.round(prevProSum / prevWellDays) : null;
  const currentAvgCarbs = wellLoggedFoodDays > 0 ? Math.round(curCarbSum / wellLoggedFoodDays) : null;
  const currentAvgFat = wellLoggedFoodDays > 0 ? Math.round(curFatSum / wellLoggedFoodDays) : null;
  const currentAvgFiber = wellLoggedFoodDays > 0 ? Math.round(curFiberSum / wellLoggedFoodDays) : null;
  const calorieAdherencePct =
    sharing.shareFood && wellLoggedFoodDays >= 2
      ? Math.round((curCalHitDays / wellLoggedFoodDays) * 100)
      : null;
  const proteinAdherencePct =
    sharing.shareFood && wellLoggedFoodDays >= 2
      ? Math.round((curProHitDays / wellLoggedFoodDays) * 100)
      : null;
  const dietPlanAdherencePct =
    sharing.shareFood && params.activeDietPlan && totalFoodMeals > 0
      ? Math.round((plannedMatchedMeals / totalFoodMeals) * 100)
      : null;

  // Workouts & progression
  const plannedWorkoutsPerWeek = Math.max(
    1,
    Math.min(7, params.activeWorkoutPlan?.days?.length || params.profile.trainingDaysPerWeek || 4)
  );
  const curSessions = sharing.shareWorkouts
    ? safeWorkouts.filter((w) => w.sessionDate >= win.periodStart && w.sessionDate <= win.periodEnd)
    : [];
  const prevSessions = sharing.shareWorkouts
    ? safeWorkouts.filter((w) => w.sessionDate >= win.previousPeriodStart && w.sessionDate <= win.previousPeriodEnd)
    : [];

  const currentWorkoutsCompleted = sharing.shareWorkouts ? curSessions.length : null;
  const previousWorkoutsCompleted = sharing.shareWorkouts ? prevSessions.length : null;
  const workoutAdherencePct =
    sharing.shareWorkouts && currentWorkoutsCompleted !== null
      ? Math.min(100, Math.round((currentWorkoutsCompleted / plannedWorkoutsPerWeek) * 100))
      : null;
  const currentVolumeKg = sharing.shareWorkouts
    ? Math.round(curSessions.reduce((s, w) => s + (w.totalVolumeKg || 0), 0))
    : null;
  const previousVolumeKg = sharing.shareWorkouts
    ? Math.round(prevSessions.reduce((s, w) => s + (w.totalVolumeKg || 0), 0))
    : null;
  const volumeDeltaPct =
    currentVolumeKg !== null && previousVolumeKg !== null && previousVolumeKg > 0
      ? Math.round(((currentVolumeKg - previousVolumeKg) / previousVolumeKg) * 100)
      : null;
  const avgDurationMin =
    sharing.shareWorkouts && curSessions.length > 0
      ? Math.round(curSessions.reduce((s, w) => s + (w.durationSec || 0) / 60, 0) / curSessions.length)
      : null;

  const progression = sharing.shareWorkouts
    ? analyzeWorkoutProgression({
        workoutSessions: safeWorkouts,
        activeWorkoutPlan: params.activeWorkoutPlan || null,
        weeklyCheckIns: latestCheckIn ? [latestCheckIn] : undefined,
        experienceMode: params.profile.experienceLevel,
        equipmentProfile: params.profile.equipmentProfile,
        injuries: params.profile.injuries,
      })
    : null;

  let strengthTrend: WeeklyAdaptivePeriodMetrics['strengthTrend'] = 'hidden';
  if (sharing.shareWorkouts) {
    if (curSessions.length === 0) {
      strengthTrend = 'insufficient_data';
      missingDataNotices.push('No workout sessions recorded during this 7-day period.');
    } else if (progression && progression.plateaus.length >= 2) {
      strengthTrend = 'declining';
    } else if (volumeDeltaPct !== null && volumeDeltaPct >= 4) {
      strengthTrend = 'improving';
    } else if (volumeDeltaPct !== null && volumeDeltaPct <= -15) {
      strengthTrend = 'declining';
    } else {
      strengthTrend = 'stable';
    }
  }

  const exerciseHighlights = (progression?.exerciseProgressions || [])
    .slice(0, 4)
    .map((p) => `${p.exerciseName}: ${p.actionLabel}`);

  // Weight & measurements
  const sortedProgress = [...safeProgress].sort((a, b) => a.logDate.localeCompare(b.logDate));
  const curProgress = sortedProgress.filter((p) => p.logDate >= win.periodStart && p.logDate <= win.periodEnd);
  const prevProgress = sortedProgress.filter((p) => p.logDate >= win.previousPeriodStart && p.logDate <= win.previousPeriodEnd);
  const currentWeightKg = sharing.shareWeight
    ? params.checkInOverride?.weightKg ??
      curProgress[curProgress.length - 1]?.weightKg ??
      (sortedProgress.length > 0 ? sortedProgress[sortedProgress.length - 1].weightKg : null)
    : null;
  const previousWeightKg = sharing.shareWeight
    ? prevProgress[prevProgress.length - 1]?.weightKg ??
      (curProgress.length >= 2 ? curProgress[0].weightKg : previousCheckIn?.weightKg ?? null)
    : null;
  const weightDeltaKg =
    currentWeightKg !== null && previousWeightKg !== null
      ? Number((currentWeightKg - previousWeightKg).toFixed(2))
      : null;

  const currentWaistCm = sharing.shareWeight
    ? params.checkInOverride?.waistCm ??
      [...curProgress].reverse().find((p) => typeof p.waistCm === 'number')?.waistCm ??
      latestCheckIn?.waistCm ??
      null
    : null;
  const previousWaistCm = sharing.shareWeight
    ? [...prevProgress].reverse().find((p) => typeof p.waistCm === 'number')?.waistCm ??
      previousCheckIn?.waistCm ??
      null
    : null;
  const waistDeltaCm =
    currentWaistCm !== null && previousWaistCm !== null
      ? Number((currentWaistCm - previousWaistCm).toFixed(1))
      : null;

  if (sharing.shareWeight && curProgress.length === 0 && !params.checkInOverride?.weightKg) {
    missingDataNotices.push('No body weight entry logged in the last 7 days.');
  }

  // Recovery & fatigue
  const latestEnergyLevel = latestCheckIn?.energyLevel ?? null;
  const previousEnergyLevel = previousCheckIn?.energyLevel ?? null;
  const moodLower = (latestCheckIn?.mood || '').toLowerCase();
  const noteLower = `${latestCheckIn?.note || ''} ${params.activityScheduleNote || ''}`.toLowerCase();
  const fatigueKeywords = ['exhausted', 'tired', 'sore', 'burnout', 'fatigued', 'low energy', 'poor sleep', 'pain'];
  const hasFatigueWords = fatigueKeywords.some((k) => moodLower.includes(k) || noteLower.includes(k));
  const highRpe = typeof progression?.avgRecentRpe === 'number' && progression.avgRecentRpe >= 9;

  let recoveryStatus: WeeklyAdaptivePeriodMetrics['recoveryStatus'] = 'unknown';
  if (latestEnergyLevel !== null || progression?.deloadStatus.recommended || hasFatigueWords) {
    if (
      (latestEnergyLevel !== null && latestEnergyLevel <= 4) ||
      hasFatigueWords ||
      highRpe ||
      progression?.deloadStatus.urgency === 'strongly_recommended'
    ) {
      recoveryStatus = 'fatigued';
    } else if ((latestEnergyLevel !== null && latestEnergyLevel <= 6) || progression?.deloadStatus.recommended) {
      recoveryStatus = 'moderate';
    } else {
      recoveryStatus = 'good';
    }
  }

  // Overall data reliability
  let dataReliability: WeeklyDataReliability = 'high';
  if (hiddenScopes.length >= 3) {
    dataReliability = 'restricted';
  } else if (
    (sharing.shareFood && wellLoggedFoodDays < 3) ||
    (sharing.shareWorkouts && (currentWorkoutsCompleted ?? 0) === 0 && sharing.shareFood && wellLoggedFoodDays < 4)
  ) {
    dataReliability = 'incomplete';
  } else if ((sharing.shareFood && wellLoggedFoodDays < 5) || missingDataNotices.length > 0) {
    dataReliability = 'moderate';
  }

  return {
    userId: params.userId,
    trainerId: link?.trainerId,
    sharedWithTrainer: Boolean(link),
    weekKey: win.weekKey,
    periodStart: win.periodStart,
    periodEnd: win.periodEnd,
    previousPeriodStart: win.previousPeriodStart,
    previousPeriodEnd: win.previousPeriodEnd,
    timezone: win.timezone,
    profile: params.profile,
    activeDietPlan: params.activeDietPlan || null,
    activeWorkoutPlan: params.activeWorkoutPlan || null,
    sharing,
    metrics: {
      wellLoggedFoodDays,
      sparseLoggedFoodDays,
      unloggedFoodDays,
      confirmedLowAdherenceFoodDays,
      currentAvgCalories,
      previousAvgCalories,
      currentAvgProtein,
      previousAvgProtein,
      currentAvgCarbs,
      currentAvgFat,
      currentAvgFiber,
      calorieAdherencePct,
      proteinAdherencePct,
      dietPlanAdherencePct,
      plannedWorkoutsPerWeek,
      currentWorkoutsCompleted,
      previousWorkoutsCompleted,
      workoutAdherencePct,
      currentVolumeKg,
      previousVolumeKg,
      volumeDeltaPct,
      avgDurationMin,
      strengthTrend,
      currentWeightKg,
      previousWeightKg,
      weightDeltaKg,
      currentWaistCm,
      previousWaistCm,
      waistDeltaCm,
      latestEnergyLevel,
      previousEnergyLevel,
      recoveryStatus,
      hiddenScopes,
    },
    dataReliability,
    incompleteLoggingDays: sparseLoggedFoodDays + unloggedFoodDays,
    missingDataNotices,
    latestCheckIn,
    previousCheckIn,
    activityScheduleNote: params.activityScheduleNote,
    exerciseHighlights,
    avgRecentRpe: progression?.avgRecentRpe,
    plateauCount: progression?.plateaus.length || 0,
  };
}

function getSafeSubstitutionsForGoal(profile: Partial<UserProfile>, needProteinBoost: boolean): string[] {
  const dietType = profile.dietType || 'Mixed';
  const allergies = profile.foodAllergies || [];
  const candidates = needProteinBoost
    ? [
        'Low-fat Paneer Bhurji (150g cooked)',
        'Soya Chunks Stir-Fry (45g dry)',
        'Moong Dal Chilla with Hung Curd (2 pieces)',
        'Greek Yogurt / Hung Curd Bowl (200g)',
        'Boiled Egg Whites (4 whites) + 1 Whole Egg',
        'Grilled Chicken Breast (140g cooked)',
        'Roasted Chana + Whey Isolate Shake',
      ]
    : [
        'Vegetable Oats Upma (50g dry oats + mixed veg)',
        '2 Whole Wheat Phulkas + Tadka Dal + Kachumber Salad',
        'Steamed Basmati Rice (150g cooked) + Rajma Curry',
        'Sprouted Moong & Cucumber Salad with Lemon',
      ];
  return candidates
    .filter(
      (item) =>
        isTextCompatibleWithDietAndAllergies(item, undefined, {
          dietType,
          foodAllergies: allergies,
        }).compatible
    )
    .slice(0, 3);
}

function deriveMacrosFromCalories(params: {
  targetKcal: number;
  weightKg: number;
  goal: FitnessGoal;
  minProtein: number;
}): { protein: number; carbs: number; fat: number } {
  const gPerKg = params.goal === 'lose_fat' || params.goal === 'recomposition' ? 1.9 : 1.75;
  const maxProteinBudget = Math.floor((params.targetKcal * 0.4) / 4);
  const protein = Math.min(
    maxProteinBudget,
    Math.max(params.minProtein, Math.round(params.weightKg * gPerKg))
  );
  const fat = Math.max(40, Math.round((params.targetKcal * 0.25) / 9));
  const remainingKcal = Math.max(200, params.targetKcal - protein * 4 - fat * 9);
  const carbs = Math.max(45, Math.round(remainingKcal / 4));
  return { protein, carbs, fat };
}

export interface EvaluatedWeeklyAdaptation {
  decision: WeeklyAdaptationDecision;
  approvalStatus: WeeklySummaryRecord['approvalStatus'];
  headline: string;
  summary: string;
  nutritionAdaptation: WeeklyNutritionAdaptationProposal;
  workoutAdaptation: WeeklyWorkoutAdaptationProposal;
  warnings: string[];
}

export function evaluateWeeklyAdaptation(snapshot: CollectedWeeklySnapshot): EvaluatedWeeklyAdaptation {
  const m = snapshot.metrics;
  const p = snapshot.profile;
  const goal: FitnessGoal = (p.goal as FitnessGoal) || 'maintain';
  const safety = computeUserCalorieFloor(p);

  const curKcal = Math.round(snapshot.activeDietPlan?.targetKcal || p.calorieTarget || 2100);
  const curProtein = Math.round(snapshot.activeDietPlan?.targetProtein || p.proteinTarget || 130);
  const curCarbs = Math.round(snapshot.activeDietPlan?.targetCarbs || p.carbsTarget || 210);
  const curFat = Math.round(snapshot.activeDietPlan?.targetFat || p.fatTarget || 65);
  const curFiber = Math.round(snapshot.activeDietPlan?.targetFiberG || p.fiberTargetG || 28);

  const curDaysPerWeek = m.plannedWorkoutsPerWeek;
  const curDurationMin = Math.round(
    snapshot.activeWorkoutPlan?.days?.[0]?.durationMin || p.workoutDurationMin || 45
  );

  const warnings: string[] = [];

  const baseNutrition: WeeklyNutritionAdaptationProposal = {
    recommended: false,
    action: 'keep_current',
    previousTargetKcal: curKcal,
    targetKcal: curKcal,
    previousTargetProtein: curProtein,
    targetProtein: curProtein,
    targetCarbs: curCarbs,
    targetFat: curFat,
    targetFiberG: curFiber,
    calorieFloorApplied: safety.floor,
    isMinorProtected: safety.isMinor,
    proteinDistributionNote: `Distribute ~${Math.max(25, Math.round(curProtein / 4))}g protein across 3–4 daily meals.`,
    mealTimingNote: 'Anchor protein + complex carbs around training hours for steady recovery.',
    suggestedSubstitutions: [],
    reasons: [],
  };

  const baseWorkout: WeeklyWorkoutAdaptationProposal = {
    recommended: false,
    action: 'continue',
    previousDaysPerWeek: curDaysPerWeek,
    targetDaysPerWeek: curDaysPerWeek,
    previousDurationMin: curDurationMin,
    targetDurationMin: curDurationMin,
    volumeChangePct: 0,
    deloadRecommended: false,
    exerciseSwaps: [],
    reasons: [],
  };

  // 1. Restricted sharing or insufficient baseline data -> never falsely accuse user or force plan churn
  const noFoodData = !snapshot.sharing.shareFood || m.wellLoggedFoodDays < 3;
  const noWorkoutData = !snapshot.sharing.shareWorkouts || (m.currentWorkoutsCompleted ?? 0) === 0;
  const noWeightData = !snapshot.sharing.shareWeight || m.currentWeightKg === null;

  if (
    snapshot.dataReliability === 'restricted' ||
    (noFoodData && noWorkoutData && noWeightData)
  ) {
    warnings.push('Weekly data is too sparse or hidden by privacy toggles to justify changing active plans.');
    return {
      decision: 'more_data_required',
      approvalStatus: 'no_action_needed',
      headline: 'More weekly data needed before adjusting your plans',
      summary: `Only ${m.wellLoggedFoodDays} reliable food day(s) and ${m.currentWorkoutsCompleted ?? 0} workout(s) are available for ${snapshot.periodStart} to ${snapshot.periodEnd}. Keep logging 4+ full food days and workouts so recommendations reflect real habits rather than missing logs.`,
      nutritionAdaptation: baseNutrition,
      workoutAdaptation: baseWorkout,
      warnings,
    };
  }

  // Evaluate Nutrition Adaptation ONLY when food is shared and reliable (>= 4 well-logged days)
  let nutritionChanged = false;
  if (snapshot.sharing.shareFood && m.wellLoggedFoodDays >= 4 && m.currentAvgCalories !== null) {
    const avgPro = m.currentAvgProtein ?? curProtein;
    const proteinShortfall = avgPro < curProtein * 0.82;
    const fiberShortfall = (m.currentAvgFiber ?? curFiber) < Math.max(18, curFiber * 0.7);
    const calAdherence = m.calorieAdherencePct ?? 0;

    if (goal === 'lose_fat') {
      if (m.weightDeltaKg !== null && m.weightDeltaKg > 0.15 && calAdherence >= 75) {
        if (safety.isMinor || safety.isUnderweight) {
          baseNutrition.safetyBlockedReason = safety.isMinor
            ? 'Calorie reductions are blocked for users under 18; focusing on food quality and protein instead.'
            : 'Further calorie deficit blocked because BMI is below 18.5.';
          warnings.push(baseNutrition.safetyBlockedReason);
          if (proteinShortfall) {
            baseNutrition.recommended = true;
            baseNutrition.action = 'protein_distribution';
            baseNutrition.suggestedSubstitutions = getSafeSubstitutionsForGoal(p, true);
            baseNutrition.reasons.push(
              `Averaged ${avgPro}g/day protein vs ${curProtein}g target across ${m.wellLoggedFoodDays} reliable days.`
            );
            nutritionChanged = true;
          }
        } else {
          const rawNextKcal = curKcal - 150;
          const clampedKcal = Math.max(safety.floor, rawNextKcal);
          if (clampedKcal < curKcal) {
            const macros = deriveMacrosFromCalories({
              targetKcal: clampedKcal,
              weightKg: p.weightKg || m.currentWeightKg || 70,
              goal,
              minProtein: curProtein,
            });
            baseNutrition.recommended = true;
            baseNutrition.action = 'review_calories';
            baseNutrition.targetKcal = clampedKcal;
            baseNutrition.targetProtein = macros.protein;
            baseNutrition.targetCarbs = macros.carbs;
            baseNutrition.targetFat = macros.fat;
            baseNutrition.targetFiberG = Math.max(curFiber, 28);
            baseNutrition.suggestedSubstitutions = getSafeSubstitutionsForGoal(p, true);
            baseNutrition.reasons.push(
              `Weight rose ${m.weightDeltaKg > 0 ? `+${m.weightDeltaKg}` : m.weightDeltaKg} kg over ${snapshot.periodStart}–${snapshot.periodEnd} despite ${calAdherence}% calorie adherence across ${m.wellLoggedFoodDays} logged days; reviewing calories to ${clampedKcal} kcal (floor ${safety.floor} kcal).`
            );
            nutritionChanged = true;
          } else {
            baseNutrition.safetyBlockedReason = `Already at the safe minimum floor (${safety.floor} kcal/day); prioritizing protein and daily step activity rather than lowering calories.`;
            warnings.push(baseNutrition.safetyBlockedReason);
          }
        }
      } else if (m.weightDeltaKg !== null && m.weightDeltaKg < -1.1) {
        const bumpedKcal = curKcal + 150;
        const macros = deriveMacrosFromCalories({
          targetKcal: bumpedKcal,
          weightKg: p.weightKg || m.currentWeightKg || 70,
          goal,
          minProtein: curProtein,
        });
        baseNutrition.recommended = true;
        baseNutrition.action = 'review_calories';
        baseNutrition.targetKcal = bumpedKcal;
        baseNutrition.targetProtein = macros.protein;
        baseNutrition.targetCarbs = macros.carbs;
        baseNutrition.targetFat = macros.fat;
        baseNutrition.reasons.push(
          `Weight dropped rapidly (${m.weightDeltaKg} kg in 7d); adding +150 kcal buffer to protect lean muscle and recovery.`
        );
        nutritionChanged = true;
      }
    } else if (goal === 'build_muscle') {
      if (m.weightDeltaKg !== null && m.weightDeltaKg < -0.1 && calAdherence >= 75) {
        const bumpedKcal = curKcal + 175;
        const macros = deriveMacrosFromCalories({
          targetKcal: bumpedKcal,
          weightKg: p.weightKg || m.currentWeightKg || 70,
          goal,
          minProtein: curProtein,
        });
        baseNutrition.recommended = true;
        baseNutrition.action = 'review_calories';
        baseNutrition.targetKcal = bumpedKcal;
        baseNutrition.targetProtein = macros.protein;
        baseNutrition.targetCarbs = macros.carbs;
        baseNutrition.targetFat = macros.fat;
        baseNutrition.reasons.push(
          `Scale dipped ${m.weightDeltaKg} kg with ${calAdherence}% calorie adherence; proposing +175 kcal lean surplus for muscle gain.`
        );
        nutritionChanged = true;
      }
    }

    if (!nutritionChanged && (proteinShortfall || fiberShortfall)) {
      baseNutrition.recommended = true;
      baseNutrition.action = proteinShortfall ? 'protein_distribution' : 'food_substitutions';
      baseNutrition.targetProtein = Math.max(curProtein, Math.round((p.weightKg || 70) * 1.6));
      baseNutrition.suggestedSubstitutions = getSafeSubstitutionsForGoal(p, proteinShortfall);
      baseNutrition.proteinDistributionNote = `Aim for ${Math.round(baseNutrition.targetProtein / 4)}g protein per main meal and include one high-protein evening snack.`;
      if (proteinShortfall) {
        baseNutrition.reasons.push(
          `Protein averaged ${avgPro}g/day vs ${curProtein}g target across ${m.wellLoggedFoodDays} well-logged days.`
        );
      }
      if (fiberShortfall) {
        baseNutrition.reasons.push(
          `Fiber averaged ${m.currentAvgFiber ?? 0}g/day vs ${curFiber}g target; adding whole dals, veggies, and oats swaps.`
        );
      }
      nutritionChanged = true;
    }
  } else if (snapshot.sharing.shareFood && m.wellLoggedFoodDays < 4) {
    warnings.push(
      `Incomplete food logging: only ${m.wellLoggedFoodDays}/7 days have complete food logs (${m.sparseLoggedFoodDays} partial day(s)). Calorie targets were intentionally left unchanged to avoid cutting calories based on missing logs.`
    );
  }

  // Evaluate Workout Adaptation
  let workoutChanged = false;
  if (snapshot.sharing.shareWorkouts) {
    const completed = m.currentWorkoutsCompleted ?? 0;
    const scheduleNote = (snapshot.activityScheduleNote || '').toLowerCase();
    const shortTimeRequested =
      scheduleNote.includes('less time') ||
      scheduleNote.includes('busy') ||
      scheduleNote.includes('30 min') ||
      scheduleNote.includes('short');

    if (m.recoveryStatus === 'fatigued') {
      baseWorkout.recommended = true;
      baseWorkout.action = 'recommend_deload';
      baseWorkout.volumeChangePct = -35;
      baseWorkout.deloadRecommended = true;
      baseWorkout.targetDurationMin = Math.max(30, curDurationMin - 10);
      baseWorkout.reasons.push(
        `Recovery feedback indicates high fatigue (energy ${m.latestEnergyLevel ?? 'low'}/10${snapshot.avgRecentRpe ? `, avg RPE ${snapshot.avgRecentRpe}` : ''}); proposing a structured 1-week deload (-35% sets, lower RPE).`
      );
      workoutChanged = true;
    } else if (shortTimeRequested && curDurationMin > 35) {
      baseWorkout.recommended = true;
      baseWorkout.action = 'modify_duration';
      baseWorkout.targetDurationMin = 35;
      baseWorkout.volumeChangePct = -15;
      baseWorkout.reasons.push(
        'Schedule note requested shorter workouts; trimming accessory sets to fit ~35-minute sessions.'
      );
      workoutChanged = true;
    } else if (
      completed <= Math.max(1, curDaysPerWeek - 2) &&
      (m.previousWorkoutsCompleted === null || m.previousWorkoutsCompleted <= curDaysPerWeek - 1)
    ) {
      const reducedDays = Math.max(2, curDaysPerWeek - 1);
      if (reducedDays < curDaysPerWeek) {
        baseWorkout.recommended = true;
        baseWorkout.action = 'adjust_frequency';
        baseWorkout.targetDaysPerWeek = reducedDays;
        baseWorkout.volumeChangePct = -15;
        baseWorkout.reasons.push(
          `Completed ${completed}/${curDaysPerWeek} planned workouts (${m.workoutAdherencePct ?? 0}% adherence); tightening schedule to ${reducedDays} sustainable days/week.`
        );
        workoutChanged = true;
      }
    } else if (
      snapshot.plateauCount >= 2 &&
      snapshot.activeWorkoutPlan?.days?.length
    ) {
      const firstPlateauEx = snapshot.activeWorkoutPlan.days[0]?.exercises?.[0];
      const swaps = firstPlateauEx
        ? findExerciseSubstitutions({
            targetExercise: firstPlateauEx,
            equipmentProfile: snapshot.activeWorkoutPlan.intelligenceMeta?.equipmentProfile || 'full_gym',
            injuries: p.injuries,
            limit: 1,
          })
        : [];
      baseWorkout.recommended = true;
      baseWorkout.action = swaps.length > 0 ? 'change_exercises' : 'adjust_sets_reps';
      baseWorkout.volumeChangePct = 0;
      if (swaps.length > 0 && firstPlateauEx) {
        baseWorkout.exerciseSwaps.push({
          from: firstPlateauEx.name,
          to: swaps[0].exercise.name,
          reason: swaps[0].reason,
        });
      }
      baseWorkout.reasons.push(
        `Detected ${snapshot.plateauCount} stalled exercise progression(s); rotating stimulus and rep ranges to break plateau.`
      );
      workoutChanged = true;
    } else if (
      (m.workoutAdherencePct ?? 0) >= 95 &&
      m.recoveryStatus === 'good' &&
      typeof snapshot.avgRecentRpe === 'number' &&
      snapshot.avgRecentRpe < 7.2
    ) {
      baseWorkout.recommended = true;
      baseWorkout.action = 'increase_volume';
      baseWorkout.volumeChangePct = 10;
      baseWorkout.reasons.push(
        `Completed ${completed}/${curDaysPerWeek} sessions with low fatigue (avg RPE ${snapshot.avgRecentRpe}, energy ${m.latestEnergyLevel}/10); ready for +1 working set on primary lifts.`
      );
      workoutChanged = true;
    }
  }

  let decision: WeeklyAdaptationDecision = 'no_change';
  if (nutritionChanged && workoutChanged) {
    decision = 'both_revision';
  } else if (nutritionChanged) {
    decision = 'nutrition_only';
  } else if (workoutChanged) {
    decision = 'workout_only';
  } else if (
    (m.workoutAdherencePct ?? 0) >= 70 ||
    (m.calorieAdherencePct ?? 0) >= 75 ||
    m.wellLoggedFoodDays >= 4
  ) {
    decision = 'working';
  } else {
    decision = 'no_change';
  }

  const approvalStatus: WeeklySummaryRecord['approvalStatus'] =
    nutritionChanged || workoutChanged ? 'pending' : 'no_action_needed';

  const headline =
    decision === 'both_revision'
      ? 'Nutrition & workout draft updates ready for review'
      : decision === 'nutrition_only'
        ? `Nutrition adjustment draft: ${baseNutrition.targetKcal} kcal / ${baseNutrition.targetProtein}g protein`
        : decision === 'workout_only'
          ? `Workout adjustment draft: ${baseWorkout.action.replace(/_/g, ' ')}`
          : decision === 'working'
            ? 'Current plans are working well — no changes needed this week'
            : 'Steady week — keeping current nutrition and training targets';

  const parts: string[] = [];
  if (snapshot.sharing.shareFood && m.currentAvgCalories !== null) {
    parts.push(
      `Nutrition (${m.wellLoggedFoodDays}/7 reliable days): avg ${m.currentAvgCalories} kcal, ${m.currentAvgProtein ?? 0}g protein.`
    );
  }
  if (snapshot.sharing.shareWorkouts && m.currentWorkoutsCompleted !== null) {
    parts.push(
      `Training: ${m.currentWorkoutsCompleted}/${m.plannedWorkoutsPerWeek} workouts (${m.currentVolumeKg?.toLocaleString() ?? 0} kg total volume).`
    );
  }
  if (snapshot.sharing.shareWeight && m.currentWeightKg !== null) {
    parts.push(
      `Weight: ${m.currentWeightKg} kg${m.weightDeltaKg !== null ? ` (${m.weightDeltaKg > 0 ? `+${m.weightDeltaKg}` : m.weightDeltaKg} kg vs prior week)` : ''}.`
    );
  }
  if (!nutritionChanged && !workoutChanged) {
    parts.push('Both nutrition and training indicators are within target trajectory — staying the course.');
  }

  return {
    decision,
    approvalStatus,
    headline,
    summary: parts.join(' '),
    nutritionAdaptation: baseNutrition,
    workoutAdaptation: baseWorkout,
    warnings,
  };
}

export function buildAdaptedDietPlanDraft(params: {
  ownerId: string;
  clientId: string;
  trainerId?: string;
  weeklySummaryId: string;
  weekKey: string;
  currentPlan: DietPlan | null;
  nutrition: WeeklyNutritionAdaptationProposal;
  profile: Partial<UserProfile>;
}): Omit<DietPlan, 'id'> {
  const prevVersion = params.currentPlan?.versionMeta?.version || 1;
  const baseDays: DietPlanDay[] = params.currentPlan?.days?.length
    ? params.currentPlan.days.map((d) => ({
        ...d,
        meals: d.meals.map((meal) => ({ ...meal })),
      }))
    : [
        {
          dayIndex: 0,
          label: 'Day 1 · Weekly Adaptive Menu',
          meals: [
            {
              slot: 'breakfast',
              slotLabel: 'Breakfast',
              timeLabel: '8:00 am',
              summary: params.nutrition.suggestedSubstitutions[0] || 'Moong Dal Chilla with Curd',
              calories: Math.round(params.nutrition.targetKcal * 0.25),
              protein: Math.round(params.nutrition.targetProtein * 0.25),
              carbs: Math.round(params.nutrition.targetCarbs * 0.25),
              fat: Math.round(params.nutrition.targetFat * 0.25),
              preparationState: 'cooked',
            },
            {
              slot: 'lunch',
              slotLabel: 'Lunch',
              timeLabel: '1:00 pm',
              summary: '2 Phulkas + Dal Tadka + Salad + Curd',
              calories: Math.round(params.nutrition.targetKcal * 0.35),
              protein: Math.round(params.nutrition.targetProtein * 0.35),
              carbs: Math.round(params.nutrition.targetCarbs * 0.35),
              fat: Math.round(params.nutrition.targetFat * 0.35),
              preparationState: 'cooked',
            },
            {
              slot: 'dinner',
              slotLabel: 'Dinner',
              timeLabel: '8:00 pm',
              summary: params.nutrition.suggestedSubstitutions[1] || 'High-Protein Paneer/Tofu Bowl with Rice',
              calories: Math.round(params.nutrition.targetKcal * 0.4),
              protein: Math.round(params.nutrition.targetProtein * 0.4),
              carbs: Math.round(params.nutrition.targetCarbs * 0.4),
              fat: Math.round(params.nutrition.targetFat * 0.4),
              preparationState: 'cooked',
            },
          ],
        },
      ];

  // Scale day meals proportionally if target calories changed noticeably and existing plan is cloned
  if (params.currentPlan && params.currentPlan.targetKcal > 0 && params.nutrition.targetKcal !== params.currentPlan.targetKcal) {
    const ratio = params.nutrition.targetKcal / params.currentPlan.targetKcal;
    baseDays.forEach((day) => {
      day.meals.forEach((meal, idx) => {
        meal.calories = Math.round((meal.calories || 400) * ratio);
        meal.carbs = Math.max(5, Math.round((meal.carbs || 35) * ratio));
        meal.fat = Math.max(4, Math.round((meal.fat || 12) * ratio));
        if (params.nutrition.targetProtein > params.nutrition.previousTargetProtein && idx === day.meals.length - 1) {
          meal.protein = Math.round((meal.protein || 25) + (params.nutrition.targetProtein - params.nutrition.previousTargetProtein));
          if (params.nutrition.suggestedSubstitutions[0] && !meal.coachNote) {
            meal.coachNote = `Swap option: ${params.nutrition.suggestedSubstitutions[0]}`;
          }
        }
      });
    });
  }

  return {
    ownerId: params.ownerId,
    trainerId: params.trainerId || '',
    clientId: params.clientId,
    title: params.currentPlan
      ? `${params.currentPlan.title.replace(/\s*\(Week.*\)$/i, '')} (Week ${params.weekKey})`
      : `Adaptive Nutrition Plan (${params.weekKey})`,
    targetKcal: Math.max(params.nutrition.calorieFloorApplied, Math.round(params.nutrition.targetKcal)),
    targetProtein: Math.round(params.nutrition.targetProtein),
    targetCarbs: Math.round(params.nutrition.targetCarbs),
    targetFat: Math.round(params.nutrition.targetFat),
    targetFiberG: Math.round(params.nutrition.targetFiberG),
    startDate: params.weekKey,
    isVegetarian:
      params.currentPlan?.isVegetarian ??
      ['vegetarian', 'vegan', 'jain', 'eggetarian'].includes((params.profile.dietType || '').toLowerCase()),
    folder: params.trainerId ? 'Coach Adaptive' : 'AI Adaptive',
    isTemplate: false,
    status: 'draft',
    days: baseDays,
    versionMeta: {
      version: prevVersion + 1,
      ...(params.currentPlan?.id ? { parentPlanId: params.currentPlan.id } : {}),
      source: 'weekly_adaptive',
      approvalStatus: 'pending',
      weeklySummaryId: params.weeklySummaryId,
      changeSummary: params.nutrition.reasons.join(' ').slice(0, 280) || 'Weekly adaptive nutrition update',
    },
  };
}

export function buildAdaptedWorkoutPlanDraft(params: {
  ownerId: string;
  clientId: string;
  trainerId?: string;
  weeklySummaryId: string;
  weekKey: string;
  currentPlan: WorkoutPlan | null;
  workout: WeeklyWorkoutAdaptationProposal;
  profile: Partial<UserProfile>;
}): Omit<WorkoutPlan, 'id'> {
  const prevVersion = params.currentPlan?.versionMeta?.version || 1;
  let days: WorkoutPlanDay[] = params.currentPlan?.days?.length
    ? params.currentPlan.days.map((d) => ({
        ...d,
        exercises: d.exercises.map((e) => ({ ...e })),
      }))
    : [
        {
          dayIndex: 0,
          label: 'Day 1 · Full Body Foundation',
          focus: 'Full Body',
          durationMin: params.workout.targetDurationMin,
          exercises: [
            { exerciseId: 'ex-goblet-squat', name: 'Goblet squat', muscleGroup: 'Legs', sets: 3, reps: '10-12', restSec: 90 },
            { exerciseId: 'ex-incline-db', name: 'Incline dumbbell press', muscleGroup: 'Chest', sets: 3, reps: '10-12', restSec: 90 },
            { exerciseId: 'ex-lat-pulldown', name: 'Lat pulldown', muscleGroup: 'Back', sets: 3, reps: '10-12', restSec: 75 },
          ],
        },
      ];

  if (params.workout.deloadRecommended) {
    days = buildDeloadAdjustedDays(days);
  } else if (params.workout.action === 'increase_volume') {
    days = days.map((d) => ({
      ...d,
      exercises: d.exercises.map((e, idx) => ({
        ...e,
        sets: idx === 0 ? Math.min(6, (e.sets || 3) + 1) : e.sets,
      })),
    }));
  } else if (params.workout.action === 'adjust_frequency' && params.workout.targetDaysPerWeek < days.length) {
    days = days.slice(0, Math.max(2, params.workout.targetDaysPerWeek));
  } else if (params.workout.action === 'modify_duration') {
    days = days.map((d) => ({
      ...d,
      durationMin: params.workout.targetDurationMin,
      exercises: d.exercises.slice(0, Math.max(3, d.exercises.length - 1)),
    }));
  }

  if (params.workout.exerciseSwaps.length > 0) {
    const swapMap = new Map(params.workout.exerciseSwaps.map((s) => [s.from.toLowerCase(), s.to]));
    days = days.map((d) => ({
      ...d,
      exercises: d.exercises.map((ex): PlanExercise => {
        const replacement = swapMap.get(ex.name.toLowerCase());
        return replacement ? { ...ex, name: replacement, notes: 'Weekly adaptive plateau rotation' } : ex;
      }),
    }));
  }

  return {
    ownerId: params.ownerId,
    trainerId: params.trainerId || '',
    clientId: params.clientId,
    title: params.currentPlan
      ? `${params.currentPlan.title.replace(/\s*\(Week.*\)$/i, '')} (Week ${params.weekKey})`
      : `Adaptive Workout Split (${params.weekKey})`,
    goalTag: params.currentPlan?.goalTag || String(params.profile.goal || 'Strength'),
    level: params.currentPlan?.level || String(params.profile.experienceLevel || 'Intermediate'),
    weeksCount: 1,
    startDate: params.weekKey,
    folder: params.trainerId ? 'Coach Adaptive' : 'AI Adaptive',
    isTemplate: false,
    status: 'draft',
    days,
    versionMeta: {
      version: prevVersion + 1,
      ...(params.currentPlan?.id ? { parentPlanId: params.currentPlan.id } : {}),
      source: 'weekly_adaptive',
      approvalStatus: 'pending',
      weeklySummaryId: params.weeklySummaryId,
      changeSummary: params.workout.reasons.join(' ').slice(0, 280) || 'Weekly adaptive workout update',
    },
    ...(params.currentPlan?.intelligenceMeta
      ? {
          intelligenceMeta: {
            ...params.currentPlan.intelligenceMeta,
            deloadRecommended: params.workout.deloadRecommended,
            adaptationNote: params.workout.reasons[0] || params.currentPlan.intelligenceMeta.adaptationNote,
          },
        }
      : {}),
  };
}
