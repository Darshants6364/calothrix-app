import type {
  DailyAdherence,
  MealLog,
  ProgressLog,
  TrainerLink,
  WeeklyCheckIn,
  WorkoutSession,
} from '../types/calotrix.ts';

export type TrainerClientChip =
  | 'Trained today'
  | 'Missed 2+ days'
  | "Hasn't logged food"
  | 'Check-in due';

export interface NeedsAttentionItem {
  id: string; // persistent dismissal key stored on TrainerLink.dismissedAlerts
  clientId: string;
  clientName: string;
  kind: 'missed_workouts' | 'no_food';
  title: string;
  detail: string;
}

export interface AdherenceMatrixDay {
  date: string;
  workoutDone: boolean;
  foodLogged: boolean;
  calorieHit: boolean;
  proteinHit: boolean;
  score: 0 | 1 | 2 | 3;
}

export function dailyAdherenceDocId(userId: string, date: string): string {
  return `${userId}_${date}`;
}

export function isoDateOffsetFrom(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Pure adherence calculation for a single user & date (YYYY-MM-DD).
 * Shared between the client writer and any future nightly Cloud Function.
 */
export function computeDailyAdherence(params: {
  userId: string;
  date: string;
  mealLogs: MealLog[];
  workoutSessions: WorkoutSession[];
  progressLogs?: ProgressLog[];
  calorieTarget?: number;
  proteinTarget?: number;
  trainerId?: string;
  sharedWithTrainer?: boolean;
}): Omit<DailyAdherence, 'id' | 'lastActive' | 'updatedAt'> {
  const {
    userId,
    date,
    mealLogs,
    workoutSessions,
    progressLogs = [],
    calorieTarget = 2000,
    proteinTarget = 120,
    trainerId = '',
    sharedWithTrainer = false,
  } = params;

  const dayMeals = mealLogs.filter(
    (m) => m.userId === userId && m.logDate === date && m.status !== 'skipped'
  );
  const dayWorkouts = workoutSessions.filter(
    (w) => w.userId === userId && w.sessionDate === date
  );
  const dayProgress = progressLogs.filter(
    (p) => p.userId === userId && p.logDate === date
  );

  const caloriesConsumed = Math.round(dayMeals.reduce((sum, m) => sum + (m.calories || 0), 0));
  const proteinConsumed = Math.round(dayMeals.reduce((sum, m) => sum + (m.protein || 0), 0));
  const foodLogged = dayMeals.length > 0;
  const calorieHit =
    foodLogged &&
    calorieTarget > 0 &&
    caloriesConsumed >= calorieTarget * 0.85 &&
    caloriesConsumed <= calorieTarget * 1.15;
  const proteinHit =
    foodLogged && proteinTarget > 0 && proteinConsumed >= proteinTarget * 0.85;
  const workoutDone = dayWorkouts.length > 0;
  const weightLogged = dayProgress.length > 0;

  return {
    userId,
    date,
    workoutDone,
    calorieHit,
    proteinHit,
    foodLogged,
    weightLogged,
    caloriesConsumed,
    proteinConsumed,
    trainerId,
    sharedWithTrainer: Boolean(trainerId && sharedWithTrainer),
  };
}

export function build28DayAdherenceMatrix(
  logs: DailyAdherence[],
  todayIso: string,
  shareFood: boolean,
  shareWorkouts: boolean
): AdherenceMatrixDay[] {
  const byDate = new Map(logs.map((l) => [l.date, l]));
  const out: AdherenceMatrixDay[] = [];
  for (let offset = -27; offset <= 0; offset += 1) {
    const date = isoDateOffsetFrom(todayIso, offset);
    const d = byDate.get(date);
    const workoutDone = shareWorkouts ? Boolean(d?.workoutDone) : false;
    const foodLogged = shareFood ? Boolean(d?.foodLogged) : false;
    const calorieHit = shareFood ? Boolean(d?.calorieHit) : false;
    const proteinHit = shareFood ? Boolean(d?.proteinHit) : false;

    const rawScore = (workoutDone ? 1 : 0) + (foodLogged ? 1 : 0) + (proteinHit ? 1 : 0);
    const score = (rawScore > 3 ? 3 : rawScore) as 0 | 1 | 2 | 3;
    out.push({
      date,
      workoutDone,
      foodLogged,
      calorieHit,
      proteinHit,
      score,
    });
  }
  return out;
}

export function evaluateTrainerClientStatus(params: {
  link: TrainerLink;
  clientAdherence: DailyAdherence[];
  clientCheckIns: WeeklyCheckIn[];
  todayIso: string;
  timeZone?: string;
}): {
  chips: TrainerClientChip[];
  alerts: NeedsAttentionItem[];
  adherencePct: number;
  proteinAdherencePct: number;
} {
  const { link, clientAdherence, clientCheckIns, todayIso, timeZone = 'Asia/Kolkata' } = params;
  const byDate = new Map(clientAdherence.map((d) => [d.date, d]));
  const yesterdayIso = isoDateOffsetFrom(todayIso, -1);
  const twoDaysAgoIso = isoDateOffsetFrom(todayIso, -2);

  const d0 = byDate.get(todayIso);
  const d1 = byDate.get(yesterdayIso);
  const d2 = byDate.get(twoDaysAgoIso);

  const chips: TrainerClientChip[] = [];
  const alerts: NeedsAttentionItem[] = [];
  const dismissed = new Set(link.dismissedAlerts || []);

  // Missing dailyAdherence documents count explicitly as workoutDone=false and foodLogged=false
  if (link.shareWorkouts) {
    if (d0?.workoutDone) {
      chips.push('Trained today');
    } else if (!d0?.workoutDone && !d1?.workoutDone && !d2?.workoutDone) {
      // No workout completed in last 3 days (including when zero dailyAdherence docs exist)
      chips.push('Missed 2+ days');
      const alertId = `missed_workouts:${link.clientId}:${todayIso}`;
      if (!dismissed.has(alertId)) {
        alerts.push({
          id: alertId,
          clientId: link.clientId,
          clientName: link.clientName,
          kind: 'missed_workouts',
          title: `${link.clientName} missed 2+ workout days`,
          detail: 'No completed workout recorded in daily adherence over the last 3 days.',
        });
      }
    }
  }

  if (link.shareFood) {
    const loggedRecent2Days = Boolean(d0?.foodLogged || d1?.foodLogged);
    if (!loggedRecent2Days) {
      chips.push("Hasn't logged food");
      const alertId = `no_food:${link.clientId}:${todayIso}`;
      if (!dismissed.has(alertId)) {
        alerts.push({
          id: alertId,
          clientId: link.clientId,
          clientName: link.clientName,
          kind: 'no_food',
          title: `${link.clientName} hasn't logged food in 2 days`,
          detail: 'Send a quick check-in or nudge to get nutrition tracking back on track.',
        });
      }
    }
  }

  const formatTsInTz = (secs: number): string => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(secs * 1000));
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // ignore invalid tz
    }
    return new Date(secs * 1000).toISOString().slice(0, 10);
  };

  const clientCheckInList = clientCheckIns
    .filter((c) => c.userId === link.clientId)
    .map((c) => {
      const ts = c.createdAt as { seconds?: number } | Date | undefined;
      const secs =
        ts && typeof (ts as { seconds?: number }).seconds === 'number'
          ? (ts as { seconds: number }).seconds
          : ts instanceof Date
          ? Math.floor(ts.getTime() / 1000)
          : 0;
      const iso = secs > 0 ? formatTsInTz(secs) : '';
      return { c, secs, iso };
    })
    .sort((a, b) => b.secs - a.secs || b.c.weekNumber - a.c.weekNumber);

  const latestCheckIn = clientCheckInList[0];
  const cutoffIso = isoDateOffsetFrom(todayIso, -6);
  if (!latestCheckIn || (latestCheckIn.iso && latestCheckIn.iso < cutoffIso)) {
    chips.push('Check-in due');
  }

  // Last 7 days adherence percentage (missing days count as 0)
  const last7: Array<DailyAdherence | undefined> = [];
  for (let i = -6; i <= 0; i += 1) {
    last7.push(byDate.get(isoDateOffsetFrom(todayIso, i)));
  }
  const activeScoreSum = last7.reduce((sum, row) => {
    if (!row) return sum;
    let dayPts = 0;
    let denom = 0;
    if (link.shareFood) {
      denom += 2;
      if (row.foodLogged) dayPts += 1;
      if (row.proteinHit) dayPts += 1;
    }
    if (link.shareWorkouts) {
      denom += 1;
      if (row.workoutDone) dayPts += 1;
    }
    return sum + (denom > 0 ? dayPts / denom : 0);
  }, 0);
  const adherencePct =
    link.shareFood || link.shareWorkouts ? Math.round((activeScoreSum / 7) * 100) : 0;

  const foodRows = last7.filter((r): r is DailyAdherence => Boolean(r && r.foodLogged));
  const proteinAdherencePct =
    link.shareFood && foodRows.length > 0
      ? Math.round((foodRows.filter((r) => r.proteinHit).length / foodRows.length) * 100)
      : 0;

  return { chips, alerts, adherencePct, proteinAdherencePct };
}
