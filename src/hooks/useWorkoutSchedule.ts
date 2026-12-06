import { useMemo } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { TRAINING_TYPE_META } from '../utils/nutritionCalculator.ts';
import {
  formatShortMonSunRange,
  getWeeklyWorkoutPlanStatus,
} from '../utils/workoutProgress.ts';

export function useWorkoutSchedule() {
  const {
    profile,
    workoutPlans,
    activeWorkoutPlan,
    selectedPlanDayIndex,
    setSelectedPlanDayIndex,
    autoGeneratingWorkoutPlan,
  } = useApp();

  const weeklyPlanStatus = useMemo(
    () => getWeeklyWorkoutPlanStatus(activeWorkoutPlan, workoutPlans, profile?.timezone),
    [activeWorkoutPlan, workoutPlans, profile?.timezone]
  );

  const weekRangeLabel = useMemo(
    () => formatShortMonSunRange(weeklyPlanStatus.planWeekKey || weeklyPlanStatus.currentWeekKey),
    [weeklyPlanStatus.planWeekKey, weeklyPlanStatus.currentWeekKey]
  );

  const todayWorkoutDay =
    activeWorkoutPlan?.days?.[selectedPlanDayIndex] || activeWorkoutPlan?.days?.[0];

  const activeTrainingLabel =
    TRAINING_TYPE_META[profile?.trainingType || 'strength']?.label || 'Gym / Weights';
  const trainingDays = profile?.trainingDaysPerWeek ?? 4;
  const sessionMinutes = profile?.workoutDurationMin ?? 45;

  return {
    activeWorkoutPlan,
    selectedPlanDayIndex,
    setSelectedPlanDayIndex,
    autoGeneratingWorkoutPlan,
    weeklyPlanStatus,
    weekRangeLabel,
    todayWorkoutDay,
    activeTrainingLabel,
    trainingDays,
    sessionMinutes,
  };
}
