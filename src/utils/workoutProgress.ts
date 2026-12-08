import type {
  MealLog,
  ProgressLog,
  TrainingType,
  UserProfile,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutProgressContextPayload,
  WorkoutSession,
} from '../types/calotrix.ts';
import { dateOffsetIso, DEFAULT_TIMEZONE, todayDateIso } from './image.ts';

export function deriveDefaultTrainingPlace(
  trainingType?: TrainingType,
  existingPlace?: string
): string {
  const cleanExisting = (existingPlace || '').trim();
  if (cleanExisting) return cleanExisting;
  switch (trainingType) {
    case 'strength':
      return 'Full Gym';
    case 'cardio':
      return 'Cardio / Track & Bodyweight';
    case 'mixed':
      return 'Gym & Conditioning';
    case 'sports':
      return 'Gym & Athletic Conditioning';
    case 'yoga':
      return 'Bodyweight & Mat';
    default:
      return 'Full Gym';
  }
}

function toIsoDateFromCreatedAt(createdAt: unknown, tz: string): string | null {
  if (!createdAt) return null;
  try {
    let date: Date | null = null;
    if (createdAt instanceof Date) {
      date = createdAt;
    } else if (typeof (createdAt as { toDate?: () => Date }).toDate === 'function') {
      date = (createdAt as { toDate: () => Date }).toDate();
    } else if (typeof (createdAt as { seconds?: number }).seconds === 'number') {
      date = new Date((createdAt as { seconds: number }).seconds * 1000);
    } else if (typeof createdAt === 'string') {
      const parsed = new Date(createdAt);
      if (!Number.isNaN(parsed.getTime())) date = parsed;
    }
    if (!date) return null;
    return date.toLocaleDateString('en-CA', { timeZone: tz });
  } catch {
    return null;
  }
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getDayOfWeekIso(isoDate: string): number {
  const d = new Date(`${isoDate}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? 1 : d.getUTCDay(); // 0=Sun..6=Sat
}

export function getMondayWeekKey(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d.toISOString().slice(0, 10);
}

export function formatShortMonSunRange(mondayIso: string): string {
  const sundayIso = addDaysIso(mondayIso, 6);
  const a = new Date(`${mondayIso}T12:00:00Z`);
  const b = new Date(`${sundayIso}T12:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 'Mon–Sun';
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${fmt(a)} – ${fmt(b)}`;
}

export interface WeeklyWorkoutPlanStatus {
  weekNumber: number;
  planStartDate: string | null;
  planWeekKey: string | null;
  currentWeekKey: string;
  nextMondayIso: string;
  targetStartDate: string;
  isSundayToday: boolean;
  isAiPlan: boolean;
  isSundayCheckDue: boolean;
  isNewWeekDue: boolean;
  weekKey: string;
}

export function getWeeklyWorkoutPlanStatus(
  activeWorkoutPlan: WorkoutPlan | null,
  workoutPlans: WorkoutPlan[],
  userTz = DEFAULT_TIMEZONE
): WeeklyWorkoutPlanStatus {
  const today = todayDateIso(userTz);
  const currentWeekKey = getMondayWeekKey(today);
  const nextMondayIso = addDaysIso(currentWeekKey, 7);
  const isSundayToday = getDayOfWeekIso(today) === 0;
  const aiPlansCount = workoutPlans.filter(
    (p) => !p.isTemplate && p.folder === 'AI Plans'
  ).length;

  if (!activeWorkoutPlan) {
    return {
      weekNumber: Math.max(1, aiPlansCount + 1),
      planStartDate: null,
      planWeekKey: null,
      currentWeekKey,
      nextMondayIso,
      targetStartDate: currentWeekKey,
      isSundayToday,
      isAiPlan: false,
      isSundayCheckDue: false,
      isNewWeekDue: true,
      weekKey: currentWeekKey,
    };
  }

  const isAiPlan = activeWorkoutPlan.folder === 'AI Plans' && !activeWorkoutPlan.trainerId;
  const planCreatedIso = toIsoDateFromCreatedAt(activeWorkoutPlan.createdAt, userTz);
  const planStartDate =
    (activeWorkoutPlan.startDate && /^\d{4}-\d{2}-\d{2}$/.test(activeWorkoutPlan.startDate)
      ? activeWorkoutPlan.startDate
      : planCreatedIso) || currentWeekKey;
  const planWeekKey = getMondayWeekKey(planStartDate);

  // On Sunday, evaluate this Mon-Sun week to prepare/continue next Monday-Sunday (skip if plan was already created today)
  const isSundayCheckDue =
    isAiPlan && isSundayToday && planWeekKey <= currentWeekKey && planCreatedIso !== today;
  // On Mon-Sat, if user missed Sunday and their active plan still belongs to a previous week
  const isNewWeekDue = isAiPlan && !isSundayToday && planWeekKey < currentWeekKey;
  const targetStartDate = isSundayCheckDue ? nextMondayIso : currentWeekKey;

  const titleWeekMatch = activeWorkoutPlan.title.match(/\bWeek\s+(\d+)\b/i);
  const activeWeekNum = titleWeekMatch
    ? Math.max(1, Number(titleWeekMatch[1]))
    : Math.max(1, aiPlansCount);
  const weekNumber = isSundayCheckDue || isNewWeekDue ? activeWeekNum + 1 : activeWeekNum;

  return {
    weekNumber,
    planStartDate,
    planWeekKey,
    currentWeekKey,
    nextMondayIso,
    targetStartDate,
    isSundayToday,
    isAiPlan,
    isSundayCheckDue,
    isNewWeekDue,
    weekKey: targetStartDate,
  };
}

export function buildWorkoutProgressSnapshot(params: {
  profile: UserProfile | null;
  activeWorkoutPlan: WorkoutPlan | null;
  workoutPlans: WorkoutPlan[];
  workoutSessions: WorkoutSession[];
  progressLogs: ProgressLog[];
  weeklyCheckIns: WeeklyCheckIn[];
  mealLogs: MealLog[];
  forceNextWeek?: boolean;
  checkMode?: 'initial' | 'sunday_check' | 'manual_refresh';
}): WorkoutProgressContextPayload {
  const userTz = params.profile?.timezone || DEFAULT_TIMEZONE;
  const today = todayDateIso(userTz);
  const cutoff7 = dateOffsetIso(-6, userTz);
  const cutoff14 = dateOffsetIso(-13, userTz);

  const status = getWeeklyWorkoutPlanStatus(
    params.activeWorkoutPlan,
    params.workoutPlans,
    userTz
  );
  const weekNumber =
    params.forceNextWeek && status.isAiPlan && !status.isNewWeekDue && !status.isSundayCheckDue
      ? status.weekNumber + 1
      : status.weekNumber;

  const sessions7 = params.workoutSessions.filter(
    (s) => s.sessionDate >= cutoff7 && s.sessionDate <= today
  );
  const sessions14 = params.workoutSessions.filter(
    (s) => s.sessionDate >= cutoff14 && s.sessionDate <= today
  );

  const totalVolumeLast7DaysKg = Math.round(
    sessions7.reduce((sum, s) => sum + (Number(s.totalVolumeKg) || 0), 0)
  );

  const avgDurationMin =
    sessions14.length > 0
      ? Math.round(
          sessions14.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0) /
            sessions14.length /
            60
        )
      : params.profile?.workoutDurationMin || 45;

  const bestByExercise = new Map<string, { weightKg: number; reps: number; date: string }>();
  for (const s of sessions14) {
    for (const ex of s.exercises || []) {
      const cleanName = (ex.name || '').trim();
      if (!cleanName) continue;
      for (const st of ex.sets || []) {
        if (!st.completed) continue;
        const wt = Number(st.weightKg) || 0;
        const rp = Number(st.reps) || 0;
        const prev = bestByExercise.get(cleanName);
        if (!prev || wt > prev.weightKg || (wt === prev.weightKg && rp > prev.reps)) {
          bestByExercise.set(cleanName, { weightKg: wt, reps: rp, date: s.sessionDate });
        }
      }
    }
  }
  const recentExerciseHighlights = Array.from(bestByExercise.entries())
    .slice(0, 8)
    .map(([name, best]) =>
      best.weightKg > 0
        ? `${name}: ${best.weightKg} kg × ${best.reps}`
        : `${name}: ${best.reps} reps`
    );

  const sortedWeights = [...params.progressLogs].sort((a, b) =>
    a.logDate.localeCompare(b.logDate)
  );
  const latestWeightKg =
    sortedWeights[sortedWeights.length - 1]?.weightKg ?? params.profile?.weightKg;
  const baselineWeightLog =
    sortedWeights.find((l) => l.logDate >= cutoff14) || sortedWeights[0];
  const weightChangeKg =
    latestWeightKg !== undefined &&
    baselineWeightLog !== undefined &&
    sortedWeights.length > 1
      ? Number((latestWeightKg - baselineWeightLog.weightKg).toFixed(1))
      : undefined;

  const latestCi = params.weeklyCheckIns[0];
  const latestCheckIn = latestCi
    ? {
        weekNumber: latestCi.weekNumber,
        energyLevel: latestCi.energyLevel,
        mood: latestCi.mood,
        ...(latestCi.note ? { note: latestCi.note.slice(0, 200) } : {}),
      }
    : undefined;

  const recentMeals = params.mealLogs.filter(
    (m) => m.logDate >= cutoff7 && m.logDate <= today && m.status !== 'planned'
  );
  const daysMap = new Map<string, { cal: number; pro: number }>();
  for (const m of recentMeals) {
    const cur = daysMap.get(m.logDate) || { cal: 0, pro: 0 };
    cur.cal += Number(m.calories) || 0;
    cur.pro += Number(m.protein) || 0;
    daysMap.set(m.logDate, cur);
  }
  const foodDaysLogged7d = daysMap.size;
  const avgCalories7d =
    foodDaysLogged7d > 0
      ? Math.round(
          Array.from(daysMap.values()).reduce((s, d) => s + d.cal, 0) / foodDaysLogged7d
        )
      : undefined;
  const avgProtein7d =
    foodDaysLogged7d > 0
      ? Math.round(
          Array.from(daysMap.values()).reduce((s, d) => s + d.pro, 0) / foodDaysLogged7d
        )
      : undefined;

  const previousPlanTitle = params.activeWorkoutPlan?.title;
  const previousPlanFocuses = (params.activeWorkoutPlan?.days || [])
    .slice(0, 7)
    .map((d) => `${d.label}: ${d.focus}`);

  const hasProgressData =
    sessions14.length > 0 ||
    sortedWeights.length > 1 ||
    params.weeklyCheckIns.length > 0 ||
    foodDaysLogged7d > 0;

  return {
    weekNumber,
    ...(params.checkMode ? { checkMode: params.checkMode } : {}),
    sessionsLast7Days: sessions7.length,
    sessionsLast14Days: sessions14.length,
    totalVolumeLast7DaysKg,
    avgDurationMin,
    recentExerciseHighlights,
    ...(latestWeightKg !== undefined ? { latestWeightKg } : {}),
    ...(weightChangeKg !== undefined ? { weightChangeKg } : {}),
    ...(latestCheckIn ? { latestCheckIn } : {}),
    ...(avgCalories7d !== undefined ? { avgCalories7d } : {}),
    ...(avgProtein7d !== undefined ? { avgProtein7d } : {}),
    ...(foodDaysLogged7d > 0 ? { foodDaysLogged7d } : {}),
    ...(previousPlanTitle ? { previousPlanTitle } : {}),
    ...(previousPlanFocuses.length > 0 ? { previousPlanFocuses } : {}),
    hasProgressData,
  };
}
