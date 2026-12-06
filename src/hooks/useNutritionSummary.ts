import { useMemo } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { todayDateIso } from '../utils/image.ts';

export function useNutritionSummary(targetDate?: string) {
  const { profile, selectedDate, mealLogs, dietPlans, mealSlotConfigs } = useApp();
  const date = targetDate || selectedDate || todayDateIso();

  const dayLogs = useMemo(
    () => mealLogs.filter((m) => m.logDate === date && m.status !== 'planned'),
    [mealLogs, date]
  );

  const totals = useMemo(
    () =>
      dayLogs.reduce(
        (acc, m) => ({
          calories: acc.calories + (m.calories || 0),
          protein: acc.protein + (m.protein || 0),
          carbs: acc.carbs + (m.carbs || 0),
          fat: acc.fat + (m.fat || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      ),
    [dayLogs]
  );

  const calTarget = profile?.calorieTarget || 2200;
  const proteinTarget = profile?.proteinTarget || 140;
  const carbsTarget = profile?.carbsTarget || 250;
  const fatTarget = profile?.fatTarget || 70;
  const calLeft = Math.max(0, calTarget - totals.calories);
  const progressPct = Math.min(1, totals.calories / Math.max(1, calTarget));

  const assignedDiet = useMemo(
    () => dietPlans.find((d) => !d.isTemplate && d.status === 'active') || null,
    [dietPlans]
  );
  const todayDietDay = assignedDiet?.days?.[0];

  return {
    date,
    dayLogs,
    totals,
    calTarget,
    proteinTarget,
    carbsTarget,
    fatTarget,
    calLeft,
    progressPct,
    assignedDiet,
    todayDietDay,
    mealSlotConfigs,
  };
}
