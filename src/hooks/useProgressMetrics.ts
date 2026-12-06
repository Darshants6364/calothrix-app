import { useMemo } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { isoDateOffsetFrom } from '../utils/adherence.ts';
import { todayDateIso } from '../utils/image.ts';

export function useProgressMetrics() {
  const { profile, progressLogs, mealLogs, workoutSessions, weeklyCheckIns } = useApp();
  const today = todayDateIso();

  const sortedWeights = useMemo(
    () =>
      [...progressLogs]
        .filter((p) => typeof p.weightKg === 'number' && p.weightKg > 0)
        .sort((a, b) => a.logDate.localeCompare(b.logDate)),
    [progressLogs]
  );

  const latestWeightKg =
    sortedWeights.length > 0
      ? sortedWeights[sortedWeights.length - 1].weightKg
      : profile?.weightKg ?? null;

  const startWeightKg =
    sortedWeights.length > 0 ? sortedWeights[0].weightKg : profile?.weightKg ?? null;

  const weightDeltaKg =
    latestWeightKg !== null && startWeightKg !== null
      ? Number((latestWeightKg - startWeightKg).toFixed(1))
      : null;

  const last7Stats = useMemo(() => {
    const cutoff = isoDateOffsetFrom(today, -6);
    const recentMeals = mealLogs.filter(
      (m) => m.logDate >= cutoff && m.logDate <= today && m.status !== 'skipped'
    );
    const byDate = new Map<string, { calories: number; protein: number }>();
    recentMeals.forEach((m) => {
      const prev = byDate.get(m.logDate) || { calories: 0, protein: 0 };
      prev.calories += m.calories || 0;
      prev.protein += m.protein || 0;
      byDate.set(m.logDate, prev);
    });
    const foodDaysLogged = byDate.size;
    const avgCalories =
      foodDaysLogged > 0
        ? Math.round(
            Array.from(byDate.values()).reduce((s, d) => s + d.calories, 0) / foodDaysLogged
          )
        : 0;
    const avgProtein =
      foodDaysLogged > 0
        ? Math.round(
            Array.from(byDate.values()).reduce((s, d) => s + d.protein, 0) / foodDaysLogged
          )
        : 0;
    const proteinTarget = profile?.proteinTarget || 120;
    const proteinHitDays = Array.from(byDate.values()).filter(
      (d) => d.protein >= proteinTarget * 0.85
    ).length;
    const workoutsCompleted7d = workoutSessions.filter(
      (w) => w.sessionDate >= cutoff && w.sessionDate <= today
    ).length;

    return {
      foodDaysLogged,
      avgCalories,
      avgProtein,
      proteinHitDays,
      workoutsCompleted7d,
    };
  }, [mealLogs, workoutSessions, profile?.proteinTarget, today]);

  return {
    sortedWeights,
    latestWeightKg,
    startWeightKg,
    weightDeltaKg,
    weeklyCheckIns,
    ...last7Stats,
  };
}
