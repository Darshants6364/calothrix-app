import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useNutritionSummary, useTrainerCoaching, useWorkoutSchedule } from '../../hooks/index.ts';
import { chatWithAssistantAI } from '../../services/aiService.ts';
import {
  applyConfirmedAssistantDraft,
  createAiAssistantThread,
  deleteAiAssistantThread,
  saveAiAssistantMessage,
  subscribeAiAssistantMessages,
  updateAiAssistantMessageDraft,
  updateAiAssistantThreadSummary,
} from '../../services/firestoreService.ts';
import {
  ActivityLevel,
  AiAssistantContextSummary,
  AiAssistantDraft,
  AiAssistantMessage,
  AiAssistantTopicFocus,
  BiologicalSex,
  FitnessGoal,
  ProgressRate,
  SAFETY_CALORIE_FLOORS,
  TrainingType,
} from '../../types/calotrix.ts';
import { DEFAULT_TIMEZONE, todayDateIso } from '../../utils/image.ts';
import { calculateNutritionPlan, FITNESS_GOAL_META } from '../../utils/nutritionCalculator.ts';
import { ConfirmDialog, Icon } from '../shared/CommonUI.tsx';

interface SuggestedPromptItem {
  topic: AiAssistantTopicFocus;
  text: string;
}

const CORE_SUGGESTED_PROMPTS: SuggestedPromptItem[] = [
  { topic: 'nutrition', text: 'What should I eat today?' },
  { topic: 'nutrition', text: 'How much protein do I still need?' },
  { topic: 'progress', text: 'Why am I not gaining muscle?' },
  { topic: 'progress', text: 'Why is my weight increasing?' },
  { topic: 'workout', text: "Can you change today's workout?" },
  { topic: 'workout', text: 'Can you create a 4-day gym plan?' },
  { topic: 'workout', text: 'What exercises can replace this exercise?' },
  { topic: 'progress', text: 'How was my previous week?' },
  { topic: 'general', text: 'What should I improve this week?' },
];

const TOPIC_TABS: Array<{ id: AiAssistantTopicFocus; label: string; icon: string }> = [
  { id: 'general', label: 'All', icon: 'auto_awesome' },
  { id: 'nutrition', label: 'Nutrition', icon: 'restaurant' },
  { id: 'workout', label: 'Workout', icon: 'fitness_center' },
  { id: 'progress', label: 'Progress', icon: 'insights' },
];

const DRAFT_TYPE_LABELS: Record<AiAssistantDraft['draftType'], string> = {
  meal_suggestion: 'Meal suggestion',
  diet_plan: 'Diet plan draft',
  workout_plan: 'Workout plan draft',
  exercise_substitution: 'Exercise swap',
  goal_adjustment: 'Goal & macro adjustment',
  weekly_action_plan: 'Weekly action plan',
};

function getImpactSummary(draft: AiAssistantDraft): string {
  switch (draft.draftType) {
    case 'meal_suggestion':
      return `Log "${draft.payload.foodName}" (${Math.round(draft.payload.calories)} kcal, ${draft.payload.protein}g protein) to today's food diary.`;
    case 'diet_plan':
      return `Replace your active diet plan with "${draft.payload.title}" (${draft.payload.targetKcal} kcal/day) and update your daily calorie/macro targets.`;
    case 'workout_plan':
      return `Replace your active workout split with "${draft.payload.title}" (${draft.payload.days.length} training days).`;
    case 'exercise_substitution': {
      const chosen =
        draft.payload.alternatives[draft.payload.selectedAlternativeIndex ?? 0] ||
        draft.payload.alternatives[0];
      return `Replace "${draft.payload.targetExerciseName}" in your active workout plan with "${chosen?.name || 'selected alternative'}".`;
    }
    case 'goal_adjustment':
      return `Update your goal to ${FITNESS_GOAL_META[draft.payload.recommendedGoal]?.label || draft.payload.recommendedGoal} with ${draft.payload.calorieTarget} kcal and ${draft.payload.proteinTarget}g protein targets.`;
    case 'weekly_action_plan':
      return `Confirm "${draft.payload.weekLabel}" and sync targets (${draft.payload.calorieTarget} kcal, ${draft.payload.proteinTargetG}g protein, ${draft.payload.targetSessions} workouts/week).`;
  }
}

interface DraftCardProps {
  messageId: string;
  draft: AiAssistantDraft;
  calorieFloor: number;
  isMinor: boolean;
  onSaveEdits: (messageId: string, updated: AiAssistantDraft) => Promise<void>;
  onConfirmApply: (messageId: string, confirmed: AiAssistantDraft) => Promise<void>;
  onDismiss: (messageId: string, draft: AiAssistantDraft) => Promise<void>;
}

const AssistantDraftCard: React.FC<DraftCardProps> = ({
  messageId,
  draft,
  calorieFloor,
  isMinor,
  onSaveEdits,
  onConfirmApply,
  onDismiss,
}) => {
  const { profile } = useApp();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localDraft, setLocalDraft] = useState<AiAssistantDraft>(draft);

  useEffect(() => {
    setLocalDraft(draft);
  }, [draft]);

  const isApplied = localDraft.status === 'approved';
  const isDismissed = localDraft.status === 'dismissed';

  const statusLabel =
    localDraft.status === 'approved'
      ? 'Confirmed & active'
      : localDraft.status === 'dismissed'
        ? 'Dismissed'
        : localDraft.status === 'edited'
          ? 'Edited · awaiting confirmation'
          : 'Draft · awaiting confirmation';

  const handleSaveEdit = async () => {
    setBusy(true);
    try {
      const edited: AiAssistantDraft = { ...localDraft, status: 'edited' };
      await onSaveEdits(messageId, edited);
      setLocalDraft(edited);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirmApply(messageId, localDraft);
      setConfirming(false);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    setBusy(true);
    try {
      await onDismiss(messageId, localDraft);
      setConfirming(false);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const recomputeGoalDraft = (nextGoal: FitnessGoal, nextRate: ProgressRate, nextWeightTarget?: number) => {
    if (localDraft.draftType !== 'goal_adjustment') return;
    const ageYears = profile?.birthYear ? new Date().getFullYear() - profile.birthYear : 26;
    const calc = calculateNutritionPlan({
      sex: (profile?.sex as BiologicalSex) || 'other',
      weightKg: profile?.weightKg || 70,
      heightCm: profile?.heightCm || 170,
      ageYears,
      activityLevel: (profile?.activityLevel as ActivityLevel) || 'moderately_active',
      trainingType: (profile?.trainingType as TrainingType) || 'strength',
      workoutDurationMin: profile?.workoutDurationMin || 45,
      dailyStepsAvg: profile?.dailyStepsAvg || 7000,
      bodyFatPct: profile?.bodyFatPct,
      goal: nextGoal,
      progressRate: nextRate,
    });
    const isMinorBlocked =
      calc.isMinor && (nextGoal === 'lose_fat' || nextGoal === 'build_muscle');
    const recommendedGoal: FitnessGoal = isMinorBlocked
      ? 'maintain'
      : calc.blockedAggressiveLoss && nextGoal === 'lose_fat'
        ? 'maintain'
        : nextGoal;
    const resolvedWeightTarget = nextWeightTarget ?? localDraft.payload.proposedWeightTargetKg;
    const nextPayload: typeof localDraft.payload = {
      recommendedGoal,
      recommendedRate: nextRate,
      ...(resolvedWeightTarget !== undefined ? { proposedWeightTargetKg: resolvedWeightTarget } : {}),
      calorieTarget: Math.max(calorieFloor, calc.calorieTarget),
      proteinTarget: calc.proteinTarget,
      carbsTarget: calc.carbsTarget,
      fatTarget: calc.fatTarget,
      fiberTargetG: calc.fiberTargetG,
      bmr: calc.bmr,
      tdee: calc.tdee,
      calorieFloorApplied: calc.calorieFloorApplied,
      safetyNote: calc.safetyNote || 'Calculated with CALOTHRIX calorie floors.',
    };
    if (isMinorBlocked) nextPayload.isMinorBlocked = true;
    if (calc.requiresCalorieReview) nextPayload.requiresReview = true;
    setLocalDraft({
      ...localDraft,
      payload: nextPayload,
    });
  };

  return (
    <div
      className={`mt-3 rounded-lg border p-3.5 flex flex-col gap-3 ${
        isApplied
          ? 'bg-light-success/10 dark:bg-dark-success/10 border-light-success/40 dark:border-dark-success/40'
          : isDismissed
            ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border opacity-75'
            : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-primary/40 dark:border-dark-primary/40'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
              {DRAFT_TYPE_LABELS[localDraft.draftType]}
            </span>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              · {statusLabel}
            </span>
          </div>
          <h3 className="font-headline text-title-md mt-0.5">{localDraft.title}</h3>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
            {localDraft.summary}
          </p>
        </div>

        {!isApplied && !isDismissed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setEditing((v) => !v);
              setConfirming(false);
            }}
            className="min-h-[36px] px-2.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold shrink-0 inline-flex items-center gap-1"
          >
            <Icon name={editing ? 'close' : 'edit'} className="text-[16px]" />
            <span>{editing ? 'Done' : 'Edit'}</span>
          </button>
        )}
      </div>

      {/* Draft Body Preview & Editor */}
      {localDraft.draftType === 'meal_suggestion' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
          {editing ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="col-span-2 flex flex-col gap-1 text-label-sm">
                Food name
                <input
                  type="text"
                  value={localDraft.payload.foodName}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, foodName: e.target.value },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Serving
                <input
                  type="text"
                  value={localDraft.payload.servingLabel}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, servingLabel: e.target.value },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Meal slot
                <select
                  value={localDraft.payload.slot}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: {
                        ...localDraft.payload,
                        slot: e.target.value,
                        slotLabel: e.target.options[e.target.selectedIndex]?.text || e.target.value,
                      },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md"
                >
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="snack">Evening Snack</option>
                  <option value="dinner">Dinner</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Calories (kcal)
                <input
                  type="number"
                  min={20}
                  max={3500}
                  value={localDraft.payload.calories}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, calories: Math.max(20, Number(e.target.value) || 0) },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Protein (g)
                <input
                  type="number"
                  min={0}
                  max={250}
                  value={localDraft.payload.protein}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, protein: Math.max(0, Number(e.target.value) || 0) },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Carbs (g)
                <input
                  type="number"
                  min={0}
                  max={400}
                  value={localDraft.payload.carbs}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, carbs: Math.max(0, Number(e.target.value) || 0) },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Fat (g)
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={localDraft.payload.fat}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: { ...localDraft.payload, fat: Math.max(0, Number(e.target.value) || 0) },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md tabular-nums"
                />
              </label>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-body-md font-semibold">{localDraft.payload.foodName}</p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {localDraft.payload.slotLabel} · {localDraft.payload.servingLabel}
                  {localDraft.payload.isEstimate ? ' · Estimated' : ''}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="font-headline text-title-md tabular-nums">
                  {Math.round(localDraft.payload.calories)} kcal
                </p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  P {localDraft.payload.protein}g · C {localDraft.payload.carbs}g · F {localDraft.payload.fat}g
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {localDraft.draftType === 'diet_plan' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2.5">
          {editing ? (
            <div className="flex flex-col gap-2.5">
              <input
                type="text"
                value={localDraft.payload.title}
                onChange={(e) =>
                  setLocalDraft({
                    ...localDraft,
                    payload: { ...localDraft.payload, title: e.target.value },
                  })
                }
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md font-semibold"
              />
              <div className="grid grid-cols-4 gap-1.5">
                <label className="flex flex-col gap-1 text-label-sm">
                  Kcal
                  <input
                    type="number"
                    min={calorieFloor}
                    max={7000}
                    value={localDraft.payload.targetKcal}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: {
                          ...localDraft.payload,
                          targetKcal: Math.max(calorieFloor, Number(e.target.value) || calorieFloor),
                        },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-label-sm">
                  Protein
                  <input
                    type="number"
                    value={localDraft.payload.targetProtein}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: { ...localDraft.payload, targetProtein: Math.max(30, Number(e.target.value) || 30) },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-label-sm">
                  Carbs
                  <input
                    type="number"
                    value={localDraft.payload.targetCarbs}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: { ...localDraft.payload, targetCarbs: Math.max(20, Number(e.target.value) || 20) },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-label-sm">
                  Fat
                  <input
                    type="number"
                    value={localDraft.payload.targetFat}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: { ...localDraft.payload, targetFat: Math.max(20, Number(e.target.value) || 20) },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
              </div>
              {localDraft.payload.days.slice(0, 2).map((d, dIdx) => (
                <div key={dIdx} className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
                  <p className="text-label-sm font-semibold">{d.label}</p>
                  {d.meals.map((m, mIdx) => (
                    <div key={mIdx} className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={m.summary}
                        onChange={(e) => {
                          const nextDays = localDraft.payload.days.map((day, di) =>
                            di === dIdx
                              ? {
                                  ...day,
                                  meals: day.meals.map((meal, mi) =>
                                    mi === mIdx ? { ...meal, summary: e.target.value } : meal
                                  ),
                                }
                              : day
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-8 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm"
                      />
                      <input
                        type="number"
                        value={m.calories}
                        onChange={(e) => {
                          const nextDays = localDraft.payload.days.map((day, di) =>
                            di === dIdx
                              ? {
                                  ...day,
                                  meals: day.meals.map((meal, mi) =>
                                    mi === mIdx ? { ...meal, calories: Math.max(50, Number(e.target.value) || 0) } : meal
                                  ),
                                }
                              : day
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-4 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 text-label-md">
                <span className="font-semibold">{localDraft.payload.title}</span>
                <span className="tabular-nums font-semibold text-light-primary-text dark:text-dark-primary-text">
                  {localDraft.payload.targetKcal} kcal/day
                </span>
              </div>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                P {localDraft.payload.targetProtein}g · C {localDraft.payload.targetCarbs}g · F {localDraft.payload.targetFat}g
                {localDraft.payload.isVegetarian ? ' · Vegetarian' : ''}
              </p>
              {localDraft.payload.days.slice(0, 2).map((day, idx) => (
                <div key={idx} className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1">
                  <p className="text-label-sm font-semibold">{day.label}</p>
                  {day.meals.map((meal, mi) => (
                    <div key={mi} className="flex items-baseline justify-between gap-2 text-label-sm">
                      <span className="text-light-text-secondary dark:text-dark-text-secondary truncate">
                        <strong className="text-light-text dark:text-dark-text">{meal.slotLabel || meal.slot}:</strong>{' '}
                        {meal.summary}
                      </span>
                      <span className="tabular-nums shrink-0">{meal.calories} kcal</span>
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {localDraft.draftType === 'workout_plan' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2.5">
          {editing ? (
            <div className="flex flex-col gap-2.5">
              <input
                type="text"
                value={localDraft.payload.title}
                onChange={(e) =>
                  setLocalDraft({
                    ...localDraft,
                    payload: { ...localDraft.payload, title: e.target.value },
                  })
                }
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md font-semibold"
              />
              {localDraft.payload.days.map((day, dIdx) => (
                <div key={dIdx} className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
                  <input
                    type="text"
                    value={day.label}
                    onChange={(e) => {
                      const nextDays = localDraft.payload.days.map((d, idx) =>
                        idx === dIdx ? { ...d, label: e.target.value } : d
                      );
                      setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                    }}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm font-semibold"
                  />
                  {day.exercises.map((ex, eIdx) => (
                    <div key={eIdx} className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={ex.name}
                        onChange={(e) => {
                          const nextDays = localDraft.payload.days.map((d, idx) =>
                            idx === dIdx
                              ? {
                                  ...d,
                                  exercises: d.exercises.map((item, ei) =>
                                    ei === eIdx ? { ...item, name: e.target.value } : item
                                  ),
                                }
                              : d
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-6 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm"
                      />
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={ex.sets}
                        onChange={(e) => {
                          const nextDays = localDraft.payload.days.map((d, idx) =>
                            idx === dIdx
                              ? {
                                  ...d,
                                  exercises: d.exercises.map((item, ei) =>
                                    ei === eIdx ? { ...item, sets: Math.max(1, Number(e.target.value) || 3) } : item
                                  ),
                                }
                              : d
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-2 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1 text-label-sm tabular-nums"
                      />
                      <input
                        type="text"
                        value={ex.reps}
                        onChange={(e) => {
                          const nextDays = localDraft.payload.days.map((d, idx) =>
                            idx === dIdx
                              ? {
                                  ...d,
                                  exercises: d.exercises.map((item, ei) =>
                                    ei === eIdx ? { ...item, reps: e.target.value } : item
                                  ),
                                }
                              : d
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-3 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1 text-label-sm tabular-nums"
                      />
                      <button
                        type="button"
                        aria-label="Remove exercise"
                        onClick={() => {
                          const nextDays = localDraft.payload.days.map((d, idx) =>
                            idx === dIdx
                              ? { ...d, exercises: d.exercises.filter((_, ei) => ei !== eIdx) }
                              : d
                          );
                          setLocalDraft({ ...localDraft, payload: { ...localDraft.payload, days: nextDays } });
                        }}
                        className="col-span-1 text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                      >
                        <Icon name="close" className="text-[16px]" />
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-md font-semibold">{localDraft.payload.title}</span>
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {localDraft.payload.days.length}d · {localDraft.payload.level}
                </span>
              </div>
              {localDraft.payload.days.map((day, dIdx) => (
                <div key={dIdx} className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1">
                  <p className="text-label-sm font-semibold">
                    {day.label} <span className="font-normal text-light-text-secondary dark:text-dark-text-secondary">· {day.focus}</span>
                  </p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {day.exercises.map((ex) => `${ex.name} (${ex.sets}×${ex.reps})`).join(', ')}
                  </p>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {localDraft.draftType === 'exercise_substitution' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Replacing: <strong className="text-light-text dark:text-dark-text">{localDraft.payload.targetExerciseName}</strong>
            {' · '}
            {localDraft.payload.reason}
          </p>
          <div className="flex flex-col gap-1.5">
            {localDraft.payload.alternatives.map((alt, idx) => {
              const selected = (localDraft.payload.selectedAlternativeIndex ?? 0) === idx;
              return (
                <div
                  key={`${alt.name}-${idx}`}
                  className={`rounded-md border p-2.5 flex flex-col gap-1.5 ${
                    selected
                      ? 'border-light-primary dark:border-dark-primary bg-light-primary/10 dark:bg-dark-primary/10'
                      : 'border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised'
                  }`}
                >
                  <button
                    type="button"
                    disabled={isApplied || isDismissed}
                    onClick={() =>
                      setLocalDraft({
                        ...localDraft,
                        payload: { ...localDraft.payload, selectedAlternativeIndex: idx },
                      })
                    }
                    className="flex items-center justify-between gap-2 text-left w-full"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon
                        name={selected ? 'radio_button_checked' : 'radio_button_unchecked'}
                        className={`text-[18px] ${selected ? 'text-light-primary-text dark:text-dark-primary-text' : 'text-light-text-secondary dark:text-dark-text-secondary'}`}
                      />
                      <span className="text-label-md font-semibold truncate">{alt.name}</span>
                    </div>
                    <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary shrink-0">
                      {alt.sets}×{alt.reps} · {alt.restSec}s
                    </span>
                  </button>
                  {editing && selected && (
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <label className="text-label-sm flex flex-col gap-0.5">
                        Sets
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={alt.sets}
                          onChange={(e) => {
                            const nextAlts = localDraft.payload.alternatives.map((item, ai) =>
                              ai === idx ? { ...item, sets: Math.max(1, Number(e.target.value) || 3) } : item
                            );
                            setLocalDraft({
                              ...localDraft,
                              payload: { ...localDraft.payload, alternatives: nextAlts },
                            });
                          }}
                          className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                        />
                      </label>
                      <label className="text-label-sm flex flex-col gap-0.5">
                        Reps
                        <input
                          type="text"
                          value={alt.reps}
                          onChange={(e) => {
                            const nextAlts = localDraft.payload.alternatives.map((item, ai) =>
                              ai === idx ? { ...item, reps: e.target.value } : item
                            );
                            setLocalDraft({
                              ...localDraft,
                              payload: { ...localDraft.payload, alternatives: nextAlts },
                            });
                          }}
                          className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-label-sm"
                        />
                      </label>
                      <label className="text-label-sm flex flex-col gap-0.5">
                        Rest (s)
                        <input
                          type="number"
                          min={15}
                          max={300}
                          value={alt.restSec}
                          onChange={(e) => {
                            const nextAlts = localDraft.payload.alternatives.map((item, ai) =>
                              ai === idx ? { ...item, restSec: Math.max(15, Number(e.target.value) || 60) } : item
                            );
                            setLocalDraft({
                              ...localDraft,
                              payload: { ...localDraft.payload, alternatives: nextAlts },
                            });
                          }}
                          className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {localDraft.draftType === 'goal_adjustment' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
          {editing ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-label-sm">
                Goal
                <select
                  value={localDraft.payload.recommendedGoal}
                  onChange={(e) =>
                    recomputeGoalDraft(
                      e.target.value as FitnessGoal,
                      localDraft.payload.recommendedRate,
                      localDraft.payload.proposedWeightTargetKg
                    )
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                >
                  {!isMinor && <option value="lose_fat">Lose Body Fat</option>}
                  <option value="build_muscle">Build Muscle</option>
                  <option value="maintain">Maintain Weight</option>
                  <option value="recomposition">Body Recomposition</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Pace
                <select
                  value={localDraft.payload.recommendedRate}
                  onChange={(e) =>
                    recomputeGoalDraft(
                      localDraft.payload.recommendedGoal,
                      e.target.value as ProgressRate,
                      localDraft.payload.proposedWeightTargetKg
                    )
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                >
                  <option value="conservative">Conservative</option>
                  <option value="moderate">Moderate</option>
                  <option value="steady">Steady</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Calories (min {calorieFloor})
                <input
                  type="number"
                  min={calorieFloor}
                  max={7500}
                  value={localDraft.payload.calorieTarget}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: {
                        ...localDraft.payload,
                        calorieTarget: Math.max(calorieFloor, Number(e.target.value) || calorieFloor),
                      },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                Protein (g)
                <input
                  type="number"
                  min={30}
                  max={450}
                  value={localDraft.payload.proteinTarget}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: {
                        ...localDraft.payload,
                        proteinTarget: Math.max(30, Number(e.target.value) || 100),
                      },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                />
              </label>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-md font-semibold">
                  {FITNESS_GOAL_META[localDraft.payload.recommendedGoal]?.label || localDraft.payload.recommendedGoal} ·{' '}
                  {localDraft.payload.recommendedRate}
                </span>
                <span className="font-headline text-title-md tabular-nums text-light-primary-text dark:text-dark-primary-text">
                  {localDraft.payload.calorieTarget} kcal
                </span>
              </div>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                Protein {localDraft.payload.proteinTarget}g · Carbs {localDraft.payload.carbsTarget}g · Fat {localDraft.payload.fatTarget}g · TDEE ~{localDraft.payload.tdee} kcal
              </p>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                {localDraft.payload.safetyNote}
              </p>
            </div>
          )}
        </div>
      )}

      {localDraft.draftType === 'weekly_action_plan' && (
        <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
          {editing ? (
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={localDraft.payload.weekLabel}
                onChange={(e) =>
                  setLocalDraft({
                    ...localDraft,
                    payload: { ...localDraft.payload, weekLabel: e.target.value },
                  })
                }
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md font-semibold"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <label className="flex flex-col gap-1 text-label-sm">
                  Workouts/wk
                  <input
                    type="number"
                    min={1}
                    max={7}
                    value={localDraft.payload.targetSessions}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: {
                          ...localDraft.payload,
                          targetSessions: Math.max(1, Math.min(7, Number(e.target.value) || 3)),
                        },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-label-sm">
                  Kcal (min {calorieFloor})
                  <input
                    type="number"
                    min={calorieFloor}
                    max={7500}
                    value={localDraft.payload.calorieTarget}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: {
                          ...localDraft.payload,
                          calorieTarget: Math.max(calorieFloor, Number(e.target.value) || calorieFloor),
                        },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-label-sm">
                  Protein (g)
                  <input
                    type="number"
                    min={30}
                    max={450}
                    value={localDraft.payload.proteinTargetG}
                    onChange={(e) =>
                      setLocalDraft({
                        ...localDraft,
                        payload: {
                          ...localDraft.payload,
                          proteinTargetG: Math.max(30, Number(e.target.value) || 120),
                        },
                      })
                    }
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm tabular-nums"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-label-sm">
                Daily habits (one per line)
                <textarea
                  rows={3}
                  value={localDraft.payload.dailyHabits.join('\n')}
                  onChange={(e) =>
                    setLocalDraft({
                      ...localDraft,
                      payload: {
                        ...localDraft.payload,
                        dailyHabits: e.target.value.split('\n').filter((line) => line.trim().length > 0),
                      },
                    })
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                />
              </label>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-md font-semibold">{localDraft.payload.weekLabel}</span>
                <span className="text-label-sm tabular-nums text-light-primary-text dark:text-dark-primary-text">
                  {localDraft.payload.targetSessions}×/wk · {localDraft.payload.proteinTargetG}g P
                </span>
              </div>
              {localDraft.payload.focusAreas.length > 0 && (
                <ul className="list-disc pl-4 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {localDraft.payload.focusAreas.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              )}
              {localDraft.payload.dailyHabits.length > 0 && (
                <div className="pt-1 border-t border-light-border dark:border-dark-border">
                  <p className="text-label-sm font-semibold">Daily habits</p>
                  <ul className="list-disc pl-4 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {localDraft.payload.dailyHabits.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
        Why: {localDraft.rationale}
      </p>

      {/* Mandatory Explicit Confirmation Gate */}
      {!isApplied && !isDismissed && (
        confirming ? (
          <div className="rounded-md bg-light-warning/10 dark:bg-dark-warning/10 border border-light-warning/40 dark:border-dark-warning/40 p-3 flex flex-col gap-2.5">
            <p className="text-label-md font-semibold">Confirm before saving changes</p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              {getImpactSummary(localDraft)}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirm}
                className="flex-1 min-h-[42px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
              >
                {busy ? 'Applying...' : 'Confirm & Activate'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming(false)}
                className="min-h-[42px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            {editing && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveEdit}
                className="min-h-[40px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold"
              >
                Save edits
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(true)}
              className="flex-1 min-h-[42px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Icon name="check_circle" className="text-[18px]" />
              <span>Review &amp; Apply</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleDismiss}
              className="min-h-[42px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md text-light-text-secondary dark:text-dark-text-secondary"
            >
              Dismiss
            </button>
          </div>
        )
      )}
    </div>
  );
};

export const ClientAiAssistantView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    selectedDate,
    aiAssistantThreads,
    aiLaunchConfig,
    setAiLaunchConfig,
    workoutPlans,
    dietPlans,
    progressLogs,
    setCurrentView,
    showToast,
  } = useApp();

  const { totals, calTarget, calLeft, proteinTarget, assignedDiet } = useNutritionSummary();
  const { activeWorkoutPlan, selectedPlanDayIndex } = useWorkoutSchedule();
  const { activeClientLink } = useTrainerCoaching();

  const userTz = profile?.timezone || DEFAULT_TIMEZONE;
  const todayIso = selectedDate || todayDateIso(userTz);

  const [topicFocus, setTopicFocus] = useState<AiAssistantTopicFocus>(aiLaunchConfig?.topic || 'general');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiAssistantMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [contextExerciseName, setContextExerciseName] = useState<string | undefined>(
    aiLaunchConfig?.contextExerciseName
  );
  const [contextDayIndex, setContextDayIndex] = useState<number | undefined>(
    aiLaunchConfig?.contextDayIndex
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [serverContextSummary, setServerContextSummary] = useState<AiAssistantContextSummary | null>(null);
  const [expandedFactsIds, setExpandedFactsIds] = useState<Record<string, boolean>>({});
  const [showAllStarters, setShowAllStarters] = useState(false);
  const [threadPendingDelete, setThreadPendingDelete] = useState<string | null>(null);
  const [deletingThread, setDeletingThread] = useState(false);

  const feedEndRef = useRef<HTMLDivElement>(null);

  const currentYear = new Date().getFullYear();
  const age = profile?.birthYear ? currentYear - profile.birthYear : null;
  const isMinor = age !== null && age < 18;
  const sexKey = profile?.sex || 'other';
  const baseFloor = SAFETY_CALORIE_FLOORS[sexKey] ?? SAFETY_CALORIE_FLOORS.other;
  const calorieFloor = isMinor ? Math.max(baseFloor, 1600) : baseFloor;

  const latestWeight =
    progressLogs[progressLogs.length - 1]?.weightKg ?? profile?.weightKg ?? undefined;
  const proteinLeft = Math.max(0, Math.round(proteinTarget - totals.protein));

  const missingProfileHints = useMemo(() => {
    const missing: string[] = [];
    if (!profile?.birthYear) missing.push('age');
    if (!profile?.heightCm) missing.push('height');
    if (!latestWeight) missing.push('weight');
    if (!activeWorkoutPlan) missing.push('workout plan');
    return missing;
  }, [profile?.birthYear, profile?.heightCm, latestWeight, activeWorkoutPlan]);

  // Apply launch config when opened from Home, Nutrition, Workout, or Progress
  useEffect(() => {
    if (!aiLaunchConfig) return;
    if (aiLaunchConfig.topic) setTopicFocus(aiLaunchConfig.topic);
    if (aiLaunchConfig.contextExerciseName) {
      setContextExerciseName(aiLaunchConfig.contextExerciseName);
      setContextDayIndex(aiLaunchConfig.contextDayIndex);
      setActiveThreadId(null);
      setMessages([]);
    }
    if (aiLaunchConfig.initialPrompt) {
      setInputText(aiLaunchConfig.initialPrompt);
    }
    setAiLaunchConfig(null);
  }, [aiLaunchConfig, setAiLaunchConfig]);

  // Subscribe to messages for selected thread
  useEffect(() => {
    if (!firebaseUser || !activeThreadId) {
      setMessages([]);
      return;
    }
    const unsub = subscribeAiAssistantMessages(activeThreadId, firebaseUser.uid, (items) => {
      setMessages(items);
    });
    return () => unsub();
  }, [firebaseUser, activeThreadId]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const visibleStarters = useMemo(() => {
    if (showAllStarters || topicFocus === 'general') {
      return CORE_SUGGESTED_PROMPTS;
    }
    return CORE_SUGGESTED_PROMPTS.filter((s) => s.topic === topicFocus || s.topic === 'general');
  }, [topicFocus, showAllStarters]);

  const handleNewChat = () => {
    setActiveThreadId(null);
    setMessages([]);
    setErrorMsg(null);
    setLastFailedPrompt(null);
    setContextExerciseName(undefined);
    setContextDayIndex(undefined);
    setHistoryOpen(false);
  };

  const handleSend = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? inputText).trim();
    if (!text || sending || !firebaseUser) return;

    setSending(true);
    setErrorMsg(null);
    setLastFailedPrompt(null);
    if (!overridePrompt) setInputText('');

    const recentHistory = messages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const fallbackExercise =
      contextExerciseName ||
      activeWorkoutPlan?.days?.[selectedPlanDayIndex]?.exercises?.[0]?.name ||
      activeWorkoutPlan?.days?.[0]?.exercises?.[0]?.name;

    try {
      let threadId = activeThreadId;
      let existingCount = messages.length;
      if (!threadId) {
        threadId = await createAiAssistantThread({
          userId: firebaseUser.uid,
          title: text.slice(0, 80),
          topicFocus,
          lastMessage: text,
        });
        setActiveThreadId(threadId);
        existingCount = 0;
      }

      await saveAiAssistantMessage({
        threadId,
        userId: firebaseUser.uid,
        role: 'user',
        content: text,
        topicFocus,
      });

      const response = await chatWithAssistantAI({
        message: text,
        threadId,
        topicFocus,
        localDate: todayIso,
        ...(text.toLowerCase().includes('replace') && fallbackExercise
          ? { contextExerciseName: fallbackExercise }
          : contextExerciseName
            ? { contextExerciseName }
            : {}),
        ...(contextDayIndex !== undefined
          ? { contextDayIndex }
          : activeWorkoutPlan
            ? { contextDayIndex: selectedPlanDayIndex }
            : {}),
        recentHistory,
      });

      setServerContextSummary(response.contextSummary);

      await saveAiAssistantMessage({
        threadId,
        userId: firebaseUser.uid,
        role: 'assistant',
        content: response.reply,
        topicFocus,
        knownFactsUsed: response.knownFactsUsed,
        estimatesNote: response.estimatesNote,
        missingInfoQuestions: response.missingInfoQuestions,
        suggestedFollowUps: response.suggestedFollowUps,
        draft: response.draft ?? null,
        ...(response.draft ? { draftStatus: response.draft.status } : {}),
      });

      await updateAiAssistantThreadSummary({
        threadId,
        topicFocus,
        lastMessage: response.reply,
        messageCount: existingCount + 2,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Fitness Coach could not respond right now.';
      setErrorMsg(msg);
      setLastFailedPrompt(text);
    } finally {
      setSending(false);
    }
  };

  const handleSaveDraftEdits = async (messageId: string, updated: AiAssistantDraft) => {
    if (!activeThreadId) return;
    try {
      await updateAiAssistantMessageDraft({
        threadId: activeThreadId,
        messageId,
        draft: updated,
        draftStatus: 'edited',
      });
      showToast('Draft edits saved', 'success');
    } catch {
      showToast('Could not save draft edits.', 'error');
    }
  };

  const handleConfirmApplyDraft = async (messageId: string, confirmed: AiAssistantDraft) => {
    if (!firebaseUser || !activeThreadId) return;
    try {
      const msg = await applyConfirmedAssistantDraft({
        uid: firebaseUser.uid,
        draft: confirmed,
        activeLink: activeClientLink,
        activeWorkoutPlan,
        existingWorkoutPlans: workoutPlans,
        existingDietPlans: dietPlans,
        selectedDate: todayIso,
        timezone: userTz,
        profile,
      });
      await updateAiAssistantMessageDraft({
        threadId: activeThreadId,
        messageId,
        draft: { ...confirmed, status: 'approved' },
        draftStatus: 'approved',
      });
      showToast(msg, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not apply changes.', 'error');
    }
  };

  const handleDismissDraft = async (messageId: string, draft: AiAssistantDraft) => {
    if (!activeThreadId) return;
    try {
      await updateAiAssistantMessageDraft({
        threadId: activeThreadId,
        messageId,
        draft: { ...draft, status: 'dismissed' },
        draftStatus: 'dismissed',
      });
      showToast('Draft dismissed', 'info');
    } catch {
      showToast('Could not dismiss draft.', 'error');
    }
  };

  return (
    <div className="min-h-screen h-[100dvh] w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      {/* Header */}
      <header className="px-page-margin pt-gutter-md pb-gutter-sm border-b border-light-border dark:border-dark-border flex flex-col gap-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setCurrentView('client_home')}
              aria-label="Back to Home"
              className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
            >
              <Icon name="arrow_back" />
            </button>
            <div className="min-w-0">
              <h1 className="font-headline text-title-md truncate">AI Fitness Coach</h1>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                AI-generated · General wellness, not medical advice
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-label="Conversation history"
              className={`min-h-[44px] px-2.5 rounded-md border text-label-sm font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                historyOpen
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              <Icon name="history" className="text-[18px]" />
              <span>{aiAssistantThreads.length}</span>
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              className="min-h-[44px] px-2.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="add_comment" className="text-[18px]" />
              <span>New</span>
            </button>
          </div>
        </div>

        {/* Topic Focus Selector */}
        <div className="grid grid-cols-4 gap-0.5 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          {TOPIC_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTopicFocus(t.id)}
              className={`min-h-[38px] px-1 rounded-sm text-label-sm font-semibold inline-flex items-center justify-center gap-1 min-w-0 whitespace-nowrap ${
                topicFocus === t.id
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
              }`}
            >
              <Icon name={t.icon} className="hidden min-[400px]:inline text-[15px] shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Compact Live Personal Context Bar */}
        <div className="flex items-center justify-between gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary px-1 overflow-x-auto whitespace-nowrap">
          <span className="tabular-nums">
            <strong className="text-light-text dark:text-dark-text">
              {serverContextSummary ? serverContextSummary.remainingCalories : calLeft}
            </strong>{' '}
            /{serverContextSummary ? serverContextSummary.calorieTarget : calTarget} kcal left
          </span>
          <span>·</span>
          <span className="tabular-nums">
            <strong className="text-light-text dark:text-dark-text">
              {serverContextSummary ? serverContextSummary.remainingProtein : proteinLeft}g
            </strong>{' '}
            protein left
          </span>
          {latestWeight !== undefined && (
            <>
              <span>·</span>
              <span className="tabular-nums">{latestWeight} kg</span>
            </>
          )}
          {(activeWorkoutPlan || assignedDiet) && (
            <>
              <span>·</span>
              <span className="truncate">
                {activeWorkoutPlan ? activeWorkoutPlan.title : assignedDiet?.title}
              </span>
            </>
          )}
        </div>
      </header>

      {/* Previous Conversations Drawer */}
      {historyOpen && (
        <section className="px-page-margin py-3 bg-light-surface dark:bg-dark-surface border-b border-light-border dark:border-dark-border max-h-64 overflow-y-auto shrink-0 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-label-md">Previous conversations</h2>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
            >
              Close
            </button>
          </div>
          {aiAssistantThreads.length === 0 ? (
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary py-2">
              No saved conversations yet. Start by asking a question below.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {aiAssistantThreads.map((thread) => (
                <div
                  key={thread.id}
                  className={`rounded-md border p-2.5 flex items-center justify-between gap-2 ${
                    activeThreadId === thread.id
                      ? 'border-light-primary dark:border-dark-primary bg-light-primary/10 dark:bg-dark-primary/10'
                      : 'border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(thread.id);
                      setTopicFocus(thread.topicFocus);
                      setHistoryOpen(false);
                    }}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p className="text-label-md font-semibold truncate">{thread.title}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                      {thread.topicFocus} · {thread.lastMessage || 'Open thread'}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label="Delete conversation"
                    onClick={() => setThreadPendingDelete(thread.id)}
                    className="w-10 h-10 rounded-md flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error shrink-0"
                  >
                    <Icon name="delete_outline" className="text-[18px]" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Main Message Feed */}
      <main className="flex-1 overflow-y-auto px-page-margin py-4 flex flex-col gap-4">
        {contextExerciseName && messages.length === 0 && (
          <div className="rounded-lg bg-light-primary/10 dark:bg-dark-primary/10 border border-light-primary/30 dark:border-dark-primary/30 p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                Exercise context attached
              </p>
              <p className="text-label-md truncate">{contextExerciseName}</p>
            </div>
            <button
              type="button"
              onClick={() => setContextExerciseName(undefined)}
              className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
            >
              Clear
            </button>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="flex flex-col gap-4">
            <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-md bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center shrink-0">
                  <Icon name="psychology" className="text-[22px]" />
                </div>
                <div>
                  <h2 className="font-headline text-title-md">Your personal AI coach</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Grounded in your real CALOTHRIX food logs, workouts, weight trends &amp; plans.
                  </p>
                </div>
              </div>
              {missingProfileHints.length > 0 && (
                <p className="text-label-sm text-light-warning dark:text-dark-warning pt-1">
                  Missing {missingProfileHints.join(', ')} — your coach will ask if needed instead of guessing.
                </p>
              )}
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-label-sm uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary font-semibold">
                  Suggested questions
                </h2>
                {topicFocus !== 'general' && (
                  <button
                    type="button"
                    onClick={() => setShowAllStarters((v) => !v)}
                    className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                  >
                    {showAllStarters ? 'Filter by tab' : 'Show all 9'}
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-2">
                {visibleStarters.map((prompt) => (
                  <button
                    key={prompt.text}
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      setTopicFocus(prompt.topic);
                      handleSend(prompt.text);
                    }}
                    className="w-full min-h-[44px] rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 px-3.5 py-2.5 text-left flex items-center justify-between gap-2"
                  >
                    <span className="text-body-md font-medium">{prompt.text}</span>
                    <Icon name="arrow_forward" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const factsExpanded = Boolean(expandedFactsIds[msg.id]);
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[94%] rounded-xl px-4 py-3 ${
                    isUser
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : 'w-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border'
                  }`}
                >
                  <p className="text-body-md whitespace-pre-line">{msg.content}</p>

                  {!isUser && (msg.knownFactsUsed?.length || msg.estimatesNote) && (
                    <div className="mt-2.5 pt-2 border-t border-light-border dark:border-dark-border">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFactsIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                        className="text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary inline-flex items-center gap-1"
                      >
                        <Icon name={factsExpanded ? 'expand_less' : 'fact_check'} className="text-[16px]" />
                        <span>
                          Data used ({msg.knownFactsUsed?.length || 0})
                          {msg.estimatesNote ? ' · Includes estimates' : ''}
                        </span>
                      </button>

                      {factsExpanded && (
                        <div className="mt-2 flex flex-col gap-1.5 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          {msg.knownFactsUsed && msg.knownFactsUsed.length > 0 && (
                            <ul className="list-disc pl-4 flex flex-col gap-0.5">
                              {msg.knownFactsUsed.map((fact, idx) => (
                                <li key={idx}>{fact}</li>
                              ))}
                            </ul>
                          )}
                          {msg.estimatesNote && (
                            <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-2.5 py-1.5">
                              <strong className="text-light-text dark:text-dark-text">Estimate note: </strong>
                              {msg.estimatesNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {!isUser && msg.missingInfoQuestions && msg.missingInfoQuestions.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
                      <span className="text-label-sm font-semibold text-light-warning dark:text-dark-warning">
                        Quick details that help me personalize this:
                      </span>
                      <div className="flex flex-col gap-1.5">
                        {msg.missingInfoQuestions.map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setInputText(`${q} -> `)}
                            className="text-left rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!isUser && msg.draft && (
                    <AssistantDraftCard
                      messageId={msg.id}
                      draft={msg.draft}
                      calorieFloor={calorieFloor}
                      isMinor={isMinor}
                      onSaveEdits={handleSaveDraftEdits}
                      onConfirmApply={handleConfirmApplyDraft}
                      onDismiss={handleDismissDraft}
                    />
                  )}

                  {!isUser && msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {msg.suggestedFollowUps.map((fup, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={sending}
                          onClick={() => handleSend(fup)}
                          className="px-2.5 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm text-left hover:border-light-primary/60 dark:hover:border-dark-primary/60"
                        >
                          {fup}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center gap-3">
            <span className="w-5 h-5 rounded-full border-2 border-light-primary dark:border-dark-primary border-t-transparent animate-spin shrink-0" />
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Checking your logs, plans, and progress trends...
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-light-error/10 dark:bg-dark-error/10 border border-light-error/40 dark:border-dark-error/40 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-label-md font-semibold text-light-error dark:text-dark-error">
                Could not reach AI Coach
              </p>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                {errorMsg}
              </p>
            </div>
            {lastFailedPrompt && (
              <button
                type="button"
                onClick={() => handleSend(lastFailedPrompt)}
                className="min-h-[38px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold shrink-0"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <div ref={feedEndRef} />
      </main>

      {/* Bottom Composer */}
      <footer className="px-page-margin py-3 bg-light-surface dark:bg-dark-surface border-t border-light-border dark:border-dark-border shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Ask about meals, protein, workouts, or progress..."
            maxLength={1500}
            className="flex-1 min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md"
          />
          <button
            type="submit"
            disabled={sending || !inputText.trim()}
            aria-label="Send message"
            className="w-11 h-11 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0 disabled:opacity-40"
          >
            <Icon name="send" className="text-[20px]" />
          </button>
        </form>
      </footer>
      <ConfirmDialog
        open={Boolean(threadPendingDelete)}
        title="Delete AI conversation?"
        description="This removes the selected AI coaching thread from your history."
        confirmLabel="Delete thread"
        busy={deletingThread}
        onCancel={() => setThreadPendingDelete(null)}
        onConfirm={async () => {
          if (!firebaseUser || !threadPendingDelete) return;
          setDeletingThread(true);
          try {
            await deleteAiAssistantThread(threadPendingDelete, firebaseUser.uid);
            if (activeThreadId === threadPendingDelete) handleNewChat();
            setThreadPendingDelete(null);
            showToast('Conversation removed', 'info');
          } catch {
            showToast('Could not delete conversation.', 'error');
          } finally {
            setDeletingThread(false);
          }
        }}
      />
    </div>
  );
};
