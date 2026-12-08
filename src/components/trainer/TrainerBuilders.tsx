import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { ALL_TARGET_MUSCLES } from '../../data/catalog.ts';
import { ALL_EXERCISE_CATEGORIES } from '../../data/exercises.ts';
import { importPlanWithAI, runTrainerCopilotWithAI } from '../../services/aiService.ts';
import {
  bulkAssignDietPlan,
  bulkAssignWorkoutPlan,
  deleteDietPlan,
  deleteRecipe,
  deleteWorkoutPlan,
  saveDietPlan,
  saveRecipe,
  saveWorkoutPlan,
} from '../../services/firestoreService.ts';
import { uploadExerciseVideoFile, uploadMediaFile } from '../../services/storageService.ts';
import {
  DEFAULT_MEAL_SLOTS,
  DietMealSlotItem,
  DietPlanDay,
  EXTRA_MEAL_SLOT_PRESETS,
  ExerciseDef,
  ExerciseDifficulty,
  MealSlotConfig,
  PlanExercise,
  TrainerCopilotDraft,
  TrainerEditPermission,
  WorkoutPlanDay,
} from '../../types/calotrix.ts';
import { hasVerifiedExerciseDemo } from '../../utils/exerciseMedia.ts';
import { compressImageFile, todayDateIso } from '../../utils/image.ts';
import { exportPlanAsPdf, exportPlanAsPng } from '../../utils/planExport.ts';
import {
  adjustDietPlanMacrosDeterministic,
  adjustWorkoutWeeklyVolumeDeterministic,
  attach3dExerciseDemosToDays,
  buildDietMealAlternativesDeterministic,
  recalculateDietDayTotals,
  replaceIngredientInDietDraftDeterministic,
} from '../../utils/trainerCopilot.ts';
import {
  loadTrainerCopilotState,
  updateTrainerCopilotDraftStatus,
  upsertTrainerCopilotDraft,
} from '../../utils/trainerCopilotStorage.ts';
import { searchAndFilterExercises } from '../../utils/workoutIntelligence.ts';
import { ConfirmDialog, EmptyState, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { TrainerShell } from './TrainerShell.tsx';

// 1. 3-Pane Trainer Workout Plan Builder
export const TrainerWorkoutBuilderView: React.FC = () => {
  const {
    firebaseUser,
    trainerClientLinks,
    selectedClientLink,
    allExercises,
    builderWorkoutPreset,
    setBuilderWorkoutPreset,
    setCurrentView,
    showToast,
  } = useApp();

  const activeClients = trainerClientLinks.filter((l) => l.status === 'active');
  const [title, setTitle] = useState('Hypertrophy Upper / Lower');
  const [goalTag, setGoalTag] = useState('Muscle gain');
  const [level, setLevel] = useState('Intermediate');
  const [weeksCount, setWeeksCount] = useState(4);
  const [startDate, setStartDate] = useState(todayDateIso());
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>(
    selectedClientLink?.clientId ? [selectedClientLink.clientId] : []
  );
  const [days, setDays] = useState<WorkoutPlanDay[]>([
    {
      dayIndex: 0,
      label: 'Day 1 · Upper Push',
      focus: 'Chest & Shoulders',
      durationMin: 45,
      exercises: [
        { exerciseId: 'ex-bench-press', name: 'Bench press (barbell)', muscleGroup: 'Chest', sets: 4, reps: '8-10', restSec: 90, videoSource: 'calotrix_3d' },
      ],
    },
  ]);
  const [history, setHistory] = useState<WorkoutPlanDay[][]>([]);
  const [activeDayIdx, setActiveDayIdx] = useState(0);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiExpMode, setAiExpMode] = useState<'beginner' | 'intermediate' | 'advanced' | 'custom'>('intermediate');
  const [aiEquipment, setAiEquipment] = useState<'full_gym' | 'home_dumbbells' | 'bodyweight'>('full_gym');
  const [aiLoading, setAiLoading] = useState(false);
  const [pendingWorkoutDraft, setPendingWorkoutDraft] = useState<Extract<TrainerCopilotDraft, { draftType: 'workout_plan' }> | null>(null);
  const [swapPicker, setSwapPicker] = useState<{ dayIdx: number; exIdx: number; targetName: string; alternatives: PlanExercise[] } | null>(null);
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [equipmentFilter, setEquipmentFilter] = useState('All');
  const [targetMuscleFilter, setTargetMuscleFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | ExerciseDifficulty>('All');
  const [uploadingVideoExIdx, setUploadingVideoExIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const commitDays = (next: WorkoutPlanDay[]) => {
    setHistory((h) => [...h.slice(-15), days]);
    setDays(next);
  };

  const addExerciseToActiveDay = (ex: ExerciseDef) => {
    const newItem: PlanExercise = {
      exerciseId: ex.id,
      name: ex.name,
      muscleGroup: ex.muscleGroup,
      category: ex.category,
      sets: 3,
      reps: '10-12',
      restSec: 90,
      videoSource: hasVerifiedExerciseDemo(ex) ? 'calotrix_3d' : 'trainer',
    };
    commitDays(
      days.map((d, i) => (i === activeDayIdx ? { ...d, exercises: [...d.exercises, newItem] } : d))
    );
  };

  const filteredLibrary = useMemo(
    () =>
      searchAndFilterExercises(allExercises, {
        query: libSearch,
        category: muscleFilter,
        targetMuscle: targetMuscleFilter,
        difficulty: difficultyFilter,
        equipmentGroup: equipmentFilter,
      }),
    [allExercises, libSearch, muscleFilter, targetMuscleFilter, difficultyFilter, equipmentFilter]
  );

  const muscleSummary = useMemo(() => {
    const counts = new Map<string, number>();
    days.forEach((d) =>
      d.exercises.forEach((ex) => counts.set(ex.muscleGroup, (counts.get(ex.muscleGroup) || 0) + ex.sets))
    );
    return Array.from(counts.entries());
  }, [days]);

  const toggleClientSelection = (cid: string) => {
    setSelectedClientIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  };

  useEffect(() => {
    if (!builderWorkoutPreset) return;
    setTitle(builderWorkoutPreset.title);
    setGoalTag(builderWorkoutPreset.goalTag || 'Strength');
    setLevel(builderWorkoutPreset.level || 'Intermediate');
    setWeeksCount(Math.max(1, builderWorkoutPreset.weeksCount || 4));
    if (builderWorkoutPreset.days.length > 0) {
      setDays(attach3dExerciseDemosToDays(builderWorkoutPreset.days).days);
      setActiveDayIdx(0);
    }
    setBuilderWorkoutPreset(null);
    showToast('Loaded AI Copilot draft into Workout Builder (review before assigning)', 'info');
  }, [builderWorkoutPreset, setBuilderWorkoutPreset, showToast]);

  const handleRunWorkoutCopilot = async (
    mode: 'generate' | 'regen_day' | 'volume_up' | 'volume_down'
  ) => {
    if (!firebaseUser) return;
    const primaryClientId = selectedClientIds[0] || selectedClientLink?.clientId;
    if (mode === 'volume_up' || mode === 'volume_down') {
      const deltaPct = mode === 'volume_up' ? 15 : -15;
      const res = adjustWorkoutWeeklyVolumeDeterministic({
        days,
        deltaPct,
        experienceMode: aiExpMode,
      });
      commitDays(res.days);
      showToast(res.summaryNote, 'success');
      return;
    }

    setAiLoading(true);
    try {
      const promptText =
        mode === 'regen_day'
          ? `Regenerate workout day ${activeDayIdx + 1} (${days[activeDayIdx]?.label || 'Day'}) for ${aiPrompt.trim() || goalTag}`
          : aiPrompt.trim() || `Create a ${weeksCount}-week ${aiExpMode} workout plan tailored to ${goalTag}`;

      const res = await runTrainerCopilotWithAI({
        prompt: promptText,
        intent: mode === 'regen_day' ? 'workout_section_regen' : 'workout_plan',
        ...(primaryClientId ? { clientId: primaryClientId } : {}),
        screenContext: 'workout_builder',
        localDate: todayDateIso(),
        ...(mode === 'regen_day' ? { sectionTarget: { dayIndex: activeDayIdx } } : {}),
        modificationParams: {
          goal: goalTag,
          experienceLevel: aiExpMode,
          equipmentProfile: aiEquipment,
          weeksCount,
          daysPerWeek: Math.max(3, Math.min(6, days.length || 4)),
        },
        currentWorkoutDraft: {
          title,
          goalTag,
          level,
          weeksCount,
          days,
        },
      });

      if (res.draft && res.draft.draftType === 'workout_plan') {
        const currentStore = loadTrainerCopilotState(firebaseUser.uid);
        upsertTrainerCopilotDraft(currentStore, res.draft);
        setPendingWorkoutDraft(res.draft);
        showToast('AI draft ready for review — click Apply Draft to Builder when satisfied.', 'success');
      } else {
        showToast(res.reply, 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Workout Copilot failed.', 'error');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiExerciseSwap = async (ex: PlanExercise, exIdx: number) => {
    const primaryClientId = selectedClientIds[0] || selectedClientLink?.clientId;
    setAiLoading(true);
    try {
      const res = await runTrainerCopilotWithAI({
        prompt: `Suggest exercise substitutions for ${ex.name}`,
        intent: 'exercise_substitution',
        ...(primaryClientId ? { clientId: primaryClientId } : {}),
        screenContext: 'workout_builder',
        sectionTarget: { dayIndex: activeDayIdx, exerciseName: ex.name },
        modificationParams: { equipmentProfile: aiEquipment, experienceLevel: aiExpMode },
      });
      if (res.draft && res.draft.draftType === 'exercise_substitution') {
        setSwapPicker({
          dayIdx: activeDayIdx,
          exIdx,
          targetName: ex.name,
          alternatives: res.draft.payload.alternatives,
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not fetch exercise swaps.', 'error');
    } finally {
      setAiLoading(false);
    }
  };

  const draftWorkoutPlan = {
    id: 'draft-workout',
    ownerId: firebaseUser?.uid || '',
    trainerId: firebaseUser?.uid || '',
    clientId: selectedClientIds[0] || '',
    title: title.trim() || 'Workout plan',
    goalTag,
    level,
    weeksCount,
    folder: goalTag,
    isTemplate: false,
    status: 'active' as const,
    startDate,
    days,
  };

  const handleSave = async (asTemplate: boolean) => {
    if (!firebaseUser || !title.trim()) return;
    if (!asTemplate && selectedClientIds.length === 0) return;
    setSaving(true);
    try {
      if (asTemplate) {
        await saveWorkoutPlan({
          ownerId: firebaseUser.uid,
          trainerId: firebaseUser.uid,
          clientId: '',
          title: title.trim(),
          goalTag,
          level,
          weeksCount,
          folder: goalTag,
          isTemplate: true,
          status: 'active',
          startDate,
          days,
        });
        showToast('Saved to workout templates', 'success');
        setCurrentView('trainer_templates');
      } else {
        await bulkAssignWorkoutPlan({
          plan: {
            ownerId: firebaseUser.uid,
            trainerId: firebaseUser.uid,
            title: title.trim(),
            goalTag,
            level,
            weeksCount,
            folder: goalTag,
            status: 'active',
            startDate,
            days,
          },
          clientIds: selectedClientIds,
          startDate,
        });
        showToast(
          `Assigned workout plan to ${selectedClientIds.length} client${selectedClientIds.length > 1 ? 's' : ''}!`,
          'success'
        );
      }
    } catch {
      showToast('Could not save workout plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TrainerShell activeView="trainer_workout_builder" title="Workout plan builder">
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Library */}
        <aside className="lg:col-span-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-md">Exercise library</h2>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              {filteredLibrary.length}
            </span>
          </div>
          <input
            type="search"
            value={libSearch}
            onChange={(e) => setLibSearch(e.target.value)}
            placeholder="Search exercise, alias (OHP, DB RDL), gear..."
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
          />
          <select
            value={muscleFilter}
            onChange={(e) => setMuscleFilter(e.target.value)}
            aria-label="Filter by exercise category"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-sm font-medium"
          >
            <option value="All">All 14 categories</option>
            {ALL_EXERCISE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1">
            {(['All', 'Beginner', 'Intermediate', 'Advanced'] as Array<'All' | ExerciseDifficulty>).map((diff) => (
              <button
                key={diff}
                type="button"
                onClick={() => setDifficultyFilter(diff)}
                className={`px-2 py-1 rounded-sm text-label-sm border ${
                  difficultyFilter === diff
                    ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                {diff}
              </button>
            ))}
          </div>
          <select
            value={equipmentFilter}
            onChange={(e) => setEquipmentFilter(e.target.value)}
            aria-label="Filter by equipment"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
          >
            {[
              'All',
              'Bodyweight',
              'Dumbbell',
              'Barbell',
              'Cable',
              'Machine',
              'Kettlebell',
              'Bands & Straps',
              'Cardio & Mat',
            ].map((eq) => (
              <option key={eq} value={eq}>
                {eq === 'All' ? 'All equipment' : eq}
              </option>
            ))}
          </select>
          <select
            value={targetMuscleFilter}
            onChange={(e) => setTargetMuscleFilter(e.target.value)}
            aria-label="Filter by target muscle"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
          >
            <option value="All">All target muscles</option>
            {ALL_TARGET_MUSCLES.map((tm) => (
              <option key={tm} value={tm}>
                {tm}
              </option>
            ))}
          </select>
          <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto">
            {filteredLibrary.slice(0, 60).map((ex) => (
              <button
                key={ex.id}
                type="button"
                draggable
                onDragStart={(ev) => ev.dataTransfer.setData('text/plain', ex.id)}
                onClick={() => addExerciseToActiveDay(ex)}
                className="p-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary text-left flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-label-md font-medium truncate">
                    {ex.name}
                    {hasVerifiedExerciseDemo(ex) ? ' · 3D' : ''}
                  </p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                    {ex.category || ex.muscleGroup} · {ex.equipment} · {ex.difficulty}
                  </p>
                </div>
                <Icon name="add" className="text-[18px] shrink-0" />
              </button>
            ))}
          </div>
        </aside>

        {/* Center Board */}
        <section
          onDragOver={(ev) => ev.preventDefault()}
          onDrop={(ev) => {
            ev.preventDefault();
            const exId = ev.dataTransfer.getData('text/plain');
            const found = allExercises.find((e) => e.id === exId);
            if (found) addExerciseToActiveDay(found);
          }}
          className="lg:col-span-6 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="flex-1 min-w-[200px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 font-headline text-title-md"
            />
            <button
              type="button"
              onClick={() => setAiDrawerOpen((v) => !v)}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/40 dark:border-dark-primary/40 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center gap-1.5"
            >
              <Icon name="smart_toy" className="text-[18px]" />
              <span>{aiDrawerOpen ? 'Hide AI Builder' : 'AI Workout Copilot'}</span>
            </button>
            <button
              type="button"
              disabled={history.length === 0}
              onClick={() => {
                const prev = history[history.length - 1];
                if (prev) {
                  setHistory((h) => h.slice(0, -1));
                  setDays(prev);
                }
              }}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md disabled:opacity-40"
            >
              Undo
            </button>
          </div>

          {aiDrawerOpen && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-headline text-label-md">
                  AI Workout Copilot · Catalog 3D-mapped &amp; requires your review before applying
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRunWorkoutCopilot('volume_up')}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                  >
                    +15% volume
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunWorkoutCopilot('volume_down')}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                  >
                    -15% volume
                  </button>
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => handleRunWorkoutCopilot('regen_day')}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                  >
                    Regenerate Day {activeDayIdx + 1}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={aiExpMode}
                  onChange={(e) => setAiExpMode(e.target.value as typeof aiExpMode)}
                  className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                >
                  <option value="beginner">Beginner progression</option>
                  <option value="intermediate">Intermediate split</option>
                  <option value="advanced">Advanced periodized</option>
                  <option value="custom">Custom coaching structure</option>
                </select>
                <select
                  value={aiEquipment}
                  onChange={(e) => setAiEquipment(e.target.value as typeof aiEquipment)}
                  className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                >
                  <option value="full_gym">Full Gym</option>
                  <option value="home_dumbbells">Home Dumbbells</option>
                  <option value="bodyweight">Bodyweight</option>
                </select>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Describe split, client injuries, equipment, or progressive overload target..."
                  className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                />
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => handleRunWorkoutCopilot('generate')}
                  className="px-3.5 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-50"
                >
                  {aiLoading ? 'Generating...' : 'Generate Draft'}
                </button>
              </div>

              {pendingWorkoutDraft && (
                <div className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-primary/40 dark:border-dark-primary/40 p-3 flex flex-col gap-2">
                  <p className="text-label-md font-semibold">
                    Draft preview: {pendingWorkoutDraft.payload.title} ({pendingWorkoutDraft.payload.days.length} days · {pendingWorkoutDraft.payload.weeksCount}w)
                  </p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {pendingWorkoutDraft.payload.coachSummary}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTitle(pendingWorkoutDraft.payload.title);
                        setGoalTag(pendingWorkoutDraft.payload.goalTag || goalTag);
                        setLevel(pendingWorkoutDraft.payload.level || level);
                        setWeeksCount(Math.max(1, pendingWorkoutDraft.payload.weeksCount || 4));
                        commitDays(attach3dExerciseDemosToDays(pendingWorkoutDraft.payload.days).days);
                        setActiveDayIdx(0);
                        if (firebaseUser) {
                          const st = loadTrainerCopilotState(firebaseUser.uid);
                          updateTrainerCopilotDraftStatus(st, {
                            draftId: pendingWorkoutDraft.id,
                            status: 'approved',
                            approvedAtIso: new Date().toISOString(),
                          });
                        }
                        setPendingWorkoutDraft(null);
                        showToast('Applied draft into builder board. Review and assign when ready.', 'success');
                      }}
                      className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Apply Draft to Builder
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingWorkoutDraft(null)}
                      className="px-3 py-1.5 rounded-sm border border-light-border dark:border-dark-border text-label-sm"
                    >
                      Dismiss preview
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {swapPicker && swapPicker.dayIdx === activeDayIdx && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/40 dark:border-dark-primary/40 p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="text-label-md font-semibold">
                  3D Catalog Alternatives for {swapPicker.targetName}
                </p>
                <button type="button" onClick={() => setSwapPicker(null)} className="text-label-sm">
                  Close
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {swapPicker.alternatives.map((alt, i) => (
                  <button
                    key={`${alt.name}-${i}`}
                    type="button"
                    onClick={() => {
                      commitDays(
                        days.map((d, dI) =>
                          dI === swapPicker.dayIdx
                            ? {
                                ...d,
                                exercises: d.exercises.map((item, eI) =>
                                  eI === swapPicker.exIdx ? { ...alt, sets: item.sets, reps: item.reps, restSec: item.restSec } : item
                                ),
                              }
                            : d
                        )
                      );
                      setSwapPicker(null);
                      showToast(`Replaced ${swapPicker.targetName} with ${alt.name}`, 'success');
                    }}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border hover:border-light-primary text-label-sm font-medium"
                  >
                    {alt.name} ({alt.videoSource === 'calotrix_3d' ? '3D' : 'Custom'})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2 overflow-x-auto pb-1">
            {days.map((d, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setActiveDayIdx(i)}
                className={`px-3 py-1.5 rounded-md text-label-md whitespace-nowrap border ${
                  i === activeDayIdx
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                }`}
              >
                {d.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const idx = days.length;
                commitDays([
                  ...days,
                  { dayIndex: idx, label: `Day ${idx + 1}`, focus: 'Strength', durationMin: 45, exercises: [] },
                ]);
                setActiveDayIdx(idx);
              }}
              className="px-3 py-1.5 rounded-md border border-dashed border-light-border dark:border-dark-border text-label-md"
            >
              + Add day
            </button>
          </div>

          <div className="flex flex-col gap-2.5">
            {(days[activeDayIdx]?.exercises || []).map((ex, ei) => {
              const videoSource = ex.videoSource || 'calotrix_3d';
              return (
                <div
                  key={`${ex.name}-${ei}`}
                  className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-body-md">{ex.name}</p>
                      {ex.whySelected && (
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          {ex.whySelected}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => handleAiExerciseSwap(ex, ei)}
                        className="px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                      >
                        AI Swap (3D)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? { ...d, exercises: d.exercises.filter((_, idx) => idx !== ei) }
                                : d
                            )
                          )
                        }
                      >
                        <Icon name="close" className="text-[18px]" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="text-label-sm">
                      Sets
                      <input
                        type="number"
                        value={ex.sets}
                        onChange={(e) =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei ? { ...item, sets: Number(e.target.value) || 1 } : item
                                    ),
                                  }
                                : d
                            )
                          )
                        }
                        className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 tabular-nums"
                      />
                    </label>
                    <label className="text-label-sm">
                      Reps
                      <input
                        type="text"
                        value={ex.reps}
                        onChange={(e) =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei ? { ...item, reps: e.target.value } : item
                                    ),
                                  }
                                : d
                            )
                          )
                        }
                        className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 tabular-nums"
                      />
                    </label>
                    <label className="text-label-sm">
                      Rest (s)
                      <input
                        type="number"
                        value={ex.restSec}
                        onChange={(e) =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei ? { ...item, restSec: Number(e.target.value) || 60 } : item
                                    ),
                                  }
                                : d
                            )
                          )
                        }
                        className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="pt-2 border-t border-light-border dark:border-dark-border grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <div className="sm:col-span-4 grid grid-cols-2 p-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
                      <button
                        type="button"
                        onClick={() =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei ? { ...item, videoSource: 'calotrix_3d' } : item
                                    ),
                                  }
                                : d
                            )
                          )
                        }
                        className={`py-1 rounded-sm text-label-sm font-semibold ${
                          videoSource === 'calotrix_3d'
                            ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                            : 'text-light-text-secondary dark:text-dark-text-secondary'
                        }`}
                      >
                        Calotrix 3D
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commitDays(
                            days.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei ? { ...item, videoSource: 'trainer' } : item
                                    ),
                                  }
                                : d
                            )
                          )
                        }
                        className={`py-1 rounded-sm text-label-sm font-semibold ${
                          videoSource === 'trainer'
                            ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                            : 'text-light-text-secondary dark:text-dark-text-secondary'
                        }`}
                      >
                        Trainer video
                      </button>
                    </div>
                    <input
                      type="url"
                      value={ex.videoUrl || ''}
                      onChange={(e) =>
                        commitDays(
                          days.map((d, i) =>
                            i === activeDayIdx
                              ? {
                                  ...d,
                                  exercises: d.exercises.map((item, idx) =>
                                    idx === ei ? { ...item, videoUrl: e.target.value } : item
                                  ),
                                }
                              : d
                          )
                        )
                      }
                      placeholder="Trainer video URL or upload MP4/WebM"
                      className="sm:col-span-5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                    />
                    <label className="sm:col-span-3 min-h-[34px] px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium inline-flex items-center justify-center gap-1 cursor-pointer">
                      <Icon name="upload_file" className="text-[16px]" />
                      <span>{uploadingVideoExIdx === ei ? 'Uploading...' : 'Upload clip'}</span>
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
                        disabled={uploadingVideoExIdx === ei}
                        className="sr-only"
                        onChange={async (ev) => {
                          const file = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!file || !firebaseUser) return;
                          setUploadingVideoExIdx(ei);
                          try {
                            const storageRef = await uploadExerciseVideoFile({
                              ownerId: firebaseUser.uid,
                              file,
                              clientId: selectedClientIds[0] || '',
                              sharedWithClient: true,
                            });
                            commitDays(
                              days.map((d, i) =>
                                i === activeDayIdx
                                  ? {
                                      ...d,
                                      exercises: d.exercises.map((item, idx) =>
                                        idx === ei
                                          ? { ...item, videoSource: 'trainer', videoUrl: storageRef }
                                          : item
                                      ),
                                    }
                                  : d
                              )
                            );
                            showToast('Compressed clip uploaded and attached to exercise', 'success');
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : 'Could not upload exercise video.',
                              'error'
                            );
                          } finally {
                            setUploadingVideoExIdx(null);
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Summary & Assign */}
        <aside className="lg:col-span-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4 h-fit">
          <div>
            <h2 className="font-headline text-title-md">Weekly muscle sets</h2>
            <div className="flex flex-col gap-1.5 mt-2">
              {muscleSummary.map(([muscle, sets]) => (
                <div key={muscle} className="flex justify-between text-label-md">
                  <span>{muscle}</span>
                  <span className="font-headline tabular-nums">{sets} sets</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-label-sm">
              Category folder
              <select
                value={goalTag}
                onChange={(e) => setGoalTag(e.target.value)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              >
                <option value="Muscle gain">Muscle gain</option>
                <option value="Fat loss">Fat loss</option>
                <option value="Recomposition">Recomposition</option>
                <option value="Beginner">Beginner</option>
                <option value="General">General</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-label-sm">
              Weeks
              <input
                type="number"
                min={1}
                max={16}
                value={weeksCount}
                onChange={(e) => setWeeksCount(Math.max(1, Math.min(16, Number(e.target.value) || 4)))}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md tabular-nums"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-label-sm">
            Start date
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-label-sm">Assign to clients ({selectedClientIds.length})</span>
              {activeClients.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedClientIds(
                      selectedClientIds.length === activeClients.length
                        ? []
                        : activeClients.map((c) => c.clientId)
                    )
                  }
                  className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                >
                  {selectedClientIds.length === activeClients.length ? 'Clear' : 'Select all'}
                </button>
              )}
            </div>
            <div className="max-h-36 overflow-y-auto flex flex-col gap-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2">
              {activeClients.length === 0 ? (
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  No active clients yet
                </span>
              ) : (
                activeClients.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-label-md py-0.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedClientIds.includes(c.clientId)}
                      onChange={() => toggleClientSelection(c.clientId)}
                      className="w-4 h-4 accent-[#C6F24E]"
                    />
                    <span className="truncate">{c.clientName}</span>
                  </label>
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={saving || selectedClientIds.length === 0}
            onClick={() => handleSave(false)}
            className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
          >
            {selectedClientIds.length > 1
              ? `Bulk assign (${selectedClientIds.length})`
              : 'Assign to client'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="w-full min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md"
          >
            Save as template
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => exportPlanAsPng(draftWorkoutPlan, 'workout')}
              className="min-h-[38px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Export PNG
            </button>
            <button
              type="button"
              onClick={() => exportPlanAsPdf(draftWorkoutPlan, 'workout')}
              className="min-h-[38px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Export PDF
            </button>
          </div>
        </aside>
      </div>
    </TrainerShell>
  );
};

// 2. 3-Pane Trainer Diet Plan Builder
export const TrainerDietBuilderView: React.FC = () => {
  const {
    firebaseUser,
    trainerClientLinks,
    selectedClientLink,
    allFoods,
    recipes,
    builderDietPreset,
    setBuilderDietPreset,
    setCurrentView,
    showToast,
  } = useApp();

  const activeClients = trainerClientLinks.filter((l) => l.status === 'active');
  const [title, setTitle] = useState('1,800 kcal High-Protein Indian Plan');
  const [targetKcal, setTargetKcal] = useState(1800);
  const [targetProtein, setTargetProtein] = useState(140);
  const [targetCarbs, setTargetCarbs] = useState(190);
  const [targetFat, setTargetFat] = useState(55);
  const [targetFiberG, setTargetFiberG] = useState(30);
  const [isVegetarian, setIsVegetarian] = useState(true);
  const [dietGoal, setDietGoal] = useState('Fat loss');
  const [startDate, setStartDate] = useState(todayDateIso());
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>(
    selectedClientLink?.clientId ? [selectedClientLink.clientId] : []
  );
  const [slotConfigs, setSlotConfigs] = useState<MealSlotConfig[]>(DEFAULT_MEAL_SLOTS);
  const [activeSlot, setActiveSlot] = useState<string>('lunch');
  const [newSlotOpen, setNewSlotOpen] = useState(false);
  const [customSlotName, setCustomSlotName] = useState('');
  const [customSlotTime, setCustomSlotTime] = useState('6:30 pm');
  const [libTab, setLibTab] = useState<'foods' | 'recipes'>('foods');
  const [foodSearch, setFoodSearch] = useState('');
  const [altDrafts, setAltDrafts] = useState<Record<number, string>>({});
  const [days, setDays] = useState<DietPlanDay[]>([
    {
      dayIndex: 0,
      label: 'Day 1',
      meals: [
        {
          slot: 'breakfast',
          slotLabel: 'Breakfast',
          timeLabel: '8:00 am',
          summary: 'Kanda Poha + Boiled Eggs',
          calories: 405,
          protein: 19,
          carbs: 45,
          fat: 17,
          alternatives: ['2 Moong Dal Chilla + Mint Chutney', '50g Masala Oats + 150g Curd'],
        },
      ],
    },
  ]);
  const [saving, setSaving] = useState(false);
  const [clientPermission, setClientPermission] = useState<TrainerEditPermission>('swaps_only');

  // Contextual AI Diet Copilot states
  const [aiDietOpen, setAiDietOpen] = useState(false);
  const [aiDietPrompt, setAiDietPrompt] = useState('');
  const [aiDietBasedOnPrev, setAiDietBasedOnPrev] = useState(false);
  const [aiDietLoading, setAiDietLoading] = useState(false);
  const [replaceFrom, setReplaceFrom] = useState('');
  const [replaceTo, setReplaceTo] = useState('');
  const [pendingDietDraft, setPendingDietDraft] = useState<Extract<TrainerCopilotDraft, { draftType: 'diet_plan' }> | null>(null);
  const [mealAltPicker, setMealAltPicker] = useState<{
    mealIdx: number;
    sourceSummary: string;
    alternatives: ReturnType<typeof buildDietMealAlternativesDeterministic>['alternatives'];
  } | null>(null);

  useEffect(() => {
    if (!builderDietPreset) return;
    setTitle(builderDietPreset.title);
    setTargetKcal(builderDietPreset.targetKcal);
    setTargetProtein(builderDietPreset.targetProtein);
    setTargetCarbs(builderDietPreset.targetCarbs);
    setTargetFat(builderDietPreset.targetFat);
    setTargetFiberG(builderDietPreset.targetFiberG || 28);
    setIsVegetarian(Boolean(builderDietPreset.isVegetarian));
    setDietGoal(builderDietPreset.goal || 'Fat loss');
    if (builderDietPreset.days.length > 0) {
      setDays(builderDietPreset.days);
    }
    setBuilderDietPreset(null);
    showToast('Loaded AI Copilot diet draft into builder (review before sending)', 'info');
  }, [builderDietPreset, setBuilderDietPreset, showToast]);

  const day = days[0];
  const dayTotals = useMemo(() => recalculateDietDayTotals(day), [day]);

  const activeSlotConfig = slotConfigs.find((s) => s.id === activeSlot) || slotConfigs[0];

  const filteredFoods = useMemo(() => {
    const q = foodSearch.trim().toLowerCase();
    return allFoods.filter(
      (f) => !q || f.name.toLowerCase().includes(q) || (f.category || '').toLowerCase().includes(q)
    );
  }, [allFoods, foodSearch]);

  const addItemToSlot = (item: { name: string; calories: number; protein: number; carbs: number; fat: number }) => {
    const nextMeal: DietMealSlotItem = {
      slot: activeSlotConfig.id,
      slotLabel: activeSlotConfig.label,
      timeLabel: activeSlotConfig.timeLabel,
      summary: item.name,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
      alternatives: [],
    };
    setDays((prev) => [{ ...prev[0], meals: [...prev[0].meals, nextMeal] }]);
  };

  const handleAddAlternative = (mealIdx: number) => {
    const text = (altDrafts[mealIdx] || '').trim();
    if (!text) return;
    setDays((prev) => [
      {
        ...prev[0],
        meals: prev[0].meals.map((m, idx) =>
          idx === mealIdx ? { ...m, alternatives: [...(m.alternatives || []), text] } : m
        ),
      },
    ]);
    setAltDrafts((prev) => ({ ...prev, [mealIdx]: '' }));
  };

  const handleRunDietCopilot = async (mode: 'generate' | 'regen_slot') => {
    if (!firebaseUser) return;
    const primaryClientId = selectedClientIds[0] || selectedClientLink?.clientId;
    setAiDietLoading(true);
    try {
      const promptText =
        mode === 'regen_slot'
          ? `Regenerate ${activeSlotConfig.label} meal only for ${aiDietPrompt.trim() || `${targetKcal} kcal plan`}`
          : aiDietPrompt.trim() || `Create a ${targetKcal} kcal ${isVegetarian ? 'vegetarian' : 'mixed'} diet plan`;

      const res = await runTrainerCopilotWithAI({
        prompt: promptText,
        intent: mode === 'regen_slot' ? 'diet_section_regen' : 'diet_plan',
        ...(primaryClientId ? { clientId: primaryClientId } : {}),
        screenContext: 'diet_builder',
        localDate: todayDateIso(),
        ...(mode === 'regen_slot' ? { sectionTarget: { dayIndex: 0, mealSlot: activeSlotConfig.id } } : {}),
        modificationParams: {
          targetKcal,
          targetProtein,
          targetCarbs,
          targetFat,
          targetFiberG,
          dietType: isVegetarian ? 'vegetarian' : 'mixed',
          goal: dietGoal,
          basedOnPreviousPlan: aiDietBasedOnPrev,
        },
        currentDietDraft: {
          title,
          targetKcal,
          targetProtein,
          targetCarbs,
          targetFat,
          targetFiberG,
          isVegetarian,
          days,
        },
      });
      if (res.draft && res.draft.draftType === 'diet_plan') {
        const st = loadTrainerCopilotState(firebaseUser.uid);
        upsertTrainerCopilotDraft(st, res.draft);
        setPendingDietDraft(res.draft);
        showToast('AI diet draft ready for preview — apply manually when ready.', 'success');
      } else {
        showToast(res.reply, 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Diet Copilot failed.', 'error');
    } finally {
      setAiDietLoading(false);
    }
  };

  const handleSyncMacrosDeterministic = (nextTargets?: {
    targetKcal?: number;
    targetProtein?: number;
    targetCarbs?: number;
    targetFat?: number;
  }) => {
    const res = adjustDietPlanMacrosDeterministic({
      days,
      currentTargets: {
        targetKcal: Math.max(1200, dayTotals.calories || targetKcal),
        targetProtein: Math.max(45, dayTotals.protein || targetProtein),
        targetCarbs: Math.max(40, dayTotals.carbs || targetCarbs),
        targetFat: Math.max(25, dayTotals.fat || targetFat),
        targetFiberG,
      },
      nextTargets: {
        targetKcal: nextTargets?.targetKcal ?? targetKcal,
        targetProtein: nextTargets?.targetProtein ?? targetProtein,
        targetCarbs: nextTargets?.targetCarbs ?? targetCarbs,
        targetFat: nextTargets?.targetFat ?? targetFat,
        targetFiberG,
      },
    });
    setDays(res.days);
    setTargetKcal(res.targetKcal);
    setTargetProtein(res.targetProtein);
    setTargetCarbs(res.targetCarbs);
    setTargetFat(res.targetFat);
    showToast(res.summaryNote, 'success');
  };

  const toggleDietClient = (cid: string) => {
    setSelectedClientIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  };

  const draftDietPlan = {
    id: 'draft-diet',
    ownerId: firebaseUser?.uid || '',
    trainerId: firebaseUser?.uid || '',
    clientId: selectedClientIds[0] || '',
    title: title.trim() || 'Diet plan',
    targetKcal,
    targetProtein,
    targetCarbs,
    targetFat,
    targetFiberG,
    isVegetarian,
    folder: dietGoal,
    isTemplate: false,
    status: 'active' as const,
    startDate,
    days,
  };

  const handleSave = async (asTemplate: boolean) => {
    if (!firebaseUser || !title.trim()) return;
    if (!asTemplate && selectedClientIds.length === 0) return;
    setSaving(true);
    try {
      if (asTemplate) {
        await saveDietPlan({
          ownerId: firebaseUser.uid,
          trainerId: firebaseUser.uid,
          clientId: '',
          title: title.trim(),
          targetKcal,
          targetProtein,
          targetCarbs,
          targetFat,
          targetFiberG,
          isVegetarian,
          folder: dietGoal,
          isTemplate: true,
          status: 'active',
          startDate,
          days,
          trainerPermissions: { clientCanEdit: clientPermission },
          versionMeta: {
            version: 1,
            source: 'trainer',
            approvalStatus: 'approved',
            approvedBy: firebaseUser.uid,
          },
        });
        showToast('Saved diet template', 'success');
        setCurrentView('trainer_templates');
      } else {
        await bulkAssignDietPlan({
          plan: {
            ownerId: firebaseUser.uid,
            trainerId: firebaseUser.uid,
            title: title.trim(),
            targetKcal,
            targetProtein,
            targetCarbs,
            targetFat,
            targetFiberG,
            isVegetarian,
            folder: dietGoal,
            status: 'active',
            startDate,
            days,
            trainerPermissions: { clientCanEdit: clientPermission },
            versionMeta: {
              version: 1,
              source: 'trainer',
              approvalStatus: 'approved',
              approvedBy: firebaseUser.uid,
            },
          },
          clientIds: selectedClientIds,
          startDate,
        });
        showToast(
          `Sent diet plan to ${selectedClientIds.length} client${selectedClientIds.length > 1 ? 's' : ''}!`,
          'success'
        );
      }
    } catch {
      showToast('Could not save diet plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TrainerShell activeView="trainer_diet_builder" title="Diet plan builder">
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
        <aside className="lg:col-span-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3 h-fit">
          <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised">
            <button
              type="button"
              onClick={() => setLibTab('foods')}
              className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                libTab === 'foods' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
              }`}
            >
              Foods ({allFoods.length})
            </button>
            <button
              type="button"
              onClick={() => setLibTab('recipes')}
              className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                libTab === 'recipes' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
              }`}
            >
              Recipes
            </button>
          </div>
          {libTab === 'foods' && (
            <input
              type="search"
              value={foodSearch}
              onChange={(e) => setFoodSearch(e.target.value)}
              placeholder="Search Indian foods..."
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
            />
          )}
          <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto">
            {libTab === 'foods'
              ? filteredFoods.slice(0, 50).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => addItemToSlot(f)}
                    className="p-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary text-left flex justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-label-md font-medium truncate">{f.name}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {f.calories} kcal · P {f.protein}g
                      </p>
                    </div>
                    <Icon name="add" className="text-[18px] shrink-0" />
                  </button>
                ))
              : recipes.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      addItemToSlot({
                        name: r.title,
                        calories: r.calories,
                        protein: r.protein,
                        carbs: r.carbs,
                        fat: r.fat,
                      })
                    }
                    className="p-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-left flex justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-label-md font-medium truncate">{r.title}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {r.calories} kcal · P {r.protein}g
                      </p>
                    </div>
                    <Icon name="add" className="text-[18px] shrink-0" />
                  </button>
                ))}
          </div>
        </aside>

        <section className="lg:col-span-6 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="flex-1 min-w-[200px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 font-headline text-title-md"
            />
            <button
              type="button"
              onClick={() => setAiDietOpen((v) => !v)}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/40 dark:border-dark-primary/40 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center gap-1.5"
            >
              <Icon name="smart_toy" className="text-[18px]" />
              <span>{aiDietOpen ? 'Hide AI Builder' : 'AI Diet Copilot'}</span>
            </button>
            <button
              type="button"
              onClick={() => setCurrentView('trainer_import_plan')}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Import WhatsApp/PDF
            </button>
          </div>

          {aiDietOpen && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-headline text-label-md">
                  AI Diet Copilot · Verified Indian catalog &amp; deterministic macros
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSyncMacrosDeterministic({ targetProtein: targetProtein + 15 })}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                  >
                    +15g Protein &amp; scale
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSyncMacrosDeterministic()}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                  >
                    Scale meals to target
                  </button>
                  <button
                    type="button"
                    disabled={aiDietLoading}
                    onClick={() => handleRunDietCopilot('regen_slot')}
                    className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                  >
                    Regenerate {activeSlotConfig.label}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-label-sm">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isVegetarian}
                    onChange={(e) => setIsVegetarian(e.target.checked)}
                    className="accent-[#C6F24E]"
                  />
                  <span>Vegetarian Indian meals</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiDietBasedOnPrev}
                    onChange={(e) => setAiDietBasedOnPrev(e.target.checked)}
                    className="accent-[#C6F24E]"
                  />
                  <span>Build from previous plan</span>
                </label>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={aiDietPrompt}
                  onChange={(e) => setAiDietPrompt(e.target.value)}
                  placeholder="Describe goal, dietary preference, fiber/protein target, or meal change..."
                  className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                />
                <button
                  type="button"
                  disabled={aiDietLoading}
                  onClick={() => handleRunDietCopilot('generate')}
                  className="px-3.5 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-50"
                >
                  {aiDietLoading ? 'Generating...' : 'Generate Draft'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="text"
                  value={replaceFrom}
                  onChange={(e) => setReplaceFrom(e.target.value)}
                  placeholder="Replace ingredient (e.g. Paneer)"
                  className="flex-1 min-w-[140px] rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1 text-label-sm"
                />
                <input
                  type="text"
                  value={replaceTo}
                  onChange={(e) => setReplaceTo(e.target.value)}
                  placeholder="With food (optional)"
                  className="flex-1 min-w-[140px] rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1 text-label-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!replaceFrom.trim()) return;
                    const res = replaceIngredientInDietDraftDeterministic({
                      days,
                      dayIndex: 0,
                      replaceFrom: replaceFrom.trim(),
                      ...(replaceTo.trim() ? { replaceTo: replaceTo.trim() } : {}),
                      preferences: { dietType: isVegetarian ? 'vegetarian' : 'mixed' },
                      catalogFoods: allFoods,
                    });
                    setDays(res.days);
                    showToast(
                      res.replacedCount > 0
                        ? `Replaced ${res.replacedCount} meal item(s) with ${res.replacementName}`
                        : `No matching "${replaceFrom}" found in plan.`,
                      res.replacedCount > 0 ? 'success' : 'info'
                    );
                  }}
                  className="px-3 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold"
                >
                  Replace Ingredient
                </button>
              </div>

              {pendingDietDraft && (
                <div className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-primary/40 dark:border-dark-primary/40 p-3 flex flex-col gap-2">
                  <p className="text-label-md font-semibold">
                    Draft preview: {pendingDietDraft.payload.title} ({pendingDietDraft.payload.targetKcal} kcal · P {pendingDietDraft.payload.targetProtein}g)
                  </p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {pendingDietDraft.payload.coachSummary}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTitle(pendingDietDraft.payload.title);
                        setTargetKcal(pendingDietDraft.payload.targetKcal);
                        setTargetProtein(pendingDietDraft.payload.targetProtein);
                        setTargetCarbs(pendingDietDraft.payload.targetCarbs);
                        setTargetFat(pendingDietDraft.payload.targetFat);
                        setTargetFiberG(pendingDietDraft.payload.targetFiberG || 28);
                        setIsVegetarian(Boolean(pendingDietDraft.payload.isVegetarian));
                        setDietGoal(pendingDietDraft.payload.goal || dietGoal);
                        if (pendingDietDraft.payload.days.length > 0) {
                          setDays(pendingDietDraft.payload.days);
                        }
                        if (firebaseUser) {
                          const st = loadTrainerCopilotState(firebaseUser.uid);
                          updateTrainerCopilotDraftStatus(st, {
                            draftId: pendingDietDraft.id,
                            status: 'approved',
                            approvedAtIso: new Date().toISOString(),
                          });
                        }
                        setPendingDietDraft(null);
                        showToast('Applied AI diet draft into builder. Review and send when ready.', 'success');
                      }}
                      className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Apply Draft to Builder
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDietDraft(null)}
                      className="px-3 py-1.5 rounded-sm border border-light-border dark:border-dark-border text-label-sm"
                    >
                      Dismiss preview
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {mealAltPicker && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/40 dark:border-dark-primary/40 p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="text-label-md font-semibold">
                  Catalog Alternatives for {mealAltPicker.sourceSummary}
                </p>
                <button type="button" onClick={() => setMealAltPicker(null)} className="text-label-sm">
                  Close
                </button>
              </div>
              <div className="flex flex-col gap-1.5">
                {mealAltPicker.alternatives.map((alt, aI) => (
                  <div
                    key={`${alt.name}-${aI}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                  >
                    <span>
                      <strong>{alt.name}</strong> ({alt.servingLabel}) · {alt.calories} kcal · P {alt.protein}g
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const label = `${alt.name} (${alt.servingLabel})`;
                          setDays((prev) => [
                            {
                              ...prev[0],
                              meals: prev[0].meals.map((m, idx) =>
                                idx === mealAltPicker.mealIdx
                                  ? { ...m, alternatives: [...(m.alternatives || []), label] }
                                  : m
                              ),
                            },
                          ]);
                          showToast(`Added "${label}" to meal alternatives`, 'success');
                        }}
                        className="px-2 py-0.5 rounded-sm border border-light-border dark:border-dark-border font-medium"
                      >
                        + Add swap
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDays((prev) => [
                            {
                              ...prev[0],
                              meals: prev[0].meals.map((m, idx) =>
                                idx === mealAltPicker.mealIdx
                                  ? {
                                      ...m,
                                      summary: `${alt.name} (${alt.servingLabel})`,
                                      calories: alt.calories,
                                      protein: alt.protein,
                                      carbs: alt.carbs,
                                      fat: alt.fat,
                                      fiber: alt.fiber,
                                    }
                                  : m
                              ),
                            },
                          ]);
                          setMealAltPicker(null);
                          showToast(`Replaced meal with ${alt.name}`, 'success');
                        }}
                        className="px-2 py-0.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold"
                      >
                        Use meal
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5">
              {slotConfigs.map((slot) => (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => setActiveSlot(slot.id)}
                  className={`px-3 py-1.5 rounded-md text-label-sm border ${
                    activeSlot === slot.id
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                  }`}
                >
                  {slot.label} · {slot.timeLabel}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setNewSlotOpen((v) => !v)}
                className="px-2.5 py-1.5 rounded-md border border-dashed border-light-border dark:border-dark-border text-label-sm font-medium"
              >
                + Slot
              </button>
            </div>

            <div className="flex items-center gap-2 text-label-sm">
              <span className="text-light-text-secondary dark:text-dark-text-secondary">
                {activeSlotConfig.label} time:
              </span>
              <input
                type="text"
                value={activeSlotConfig.timeLabel}
                onChange={(e) => {
                  const nextTime = e.target.value;
                  setSlotConfigs((prev) =>
                    prev.map((s) => (s.id === activeSlotConfig.id ? { ...s, timeLabel: nextTime } : s))
                  );
                }}
                className="w-28 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-sm"
              />
            </div>

            {newSlotOpen && (
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {EXTRA_MEAL_SLOT_PRESETS.filter((p) => !slotConfigs.some((s) => s.id === p.id)).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSlotConfigs((prev) => [...prev, preset]);
                        setActiveSlot(preset.id);
                        setNewSlotOpen(false);
                      }}
                      className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm"
                    >
                      + {preset.label} ({preset.timeLabel})
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customSlotName}
                    onChange={(e) => setCustomSlotName(e.target.value)}
                    placeholder="Custom slot (e.g. Post-Workout)"
                    className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                  />
                  <input
                    type="text"
                    value={customSlotTime}
                    onChange={(e) => setCustomSlotTime(e.target.value)}
                    placeholder="6:30 pm"
                    className="w-24 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = customSlotName.trim();
                      if (!clean) return;
                      const slug =
                        clean
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '_')
                          .replace(/^_+|_+$/g, '')
                          .slice(0, 32) || `slot_${Date.now()}`;
                      if (!slotConfigs.some((s) => s.id === slug)) {
                        setSlotConfigs((prev) => [...prev, { id: slug, label: clean, timeLabel: customSlotTime || '6:30 pm' }]);
                      }
                      setActiveSlot(slug);
                      setCustomSlotName('');
                      setNewSlotOpen(false);
                    }}
                    className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {day.meals.map((m, idx) => (
              <div
                key={idx}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-label-sm uppercase text-light-primary-text dark:text-dark-primary-text">
                      {m.slotLabel || m.slot} · {m.timeLabel}
                    </span>
                    <p className="font-medium text-body-md">{m.summary}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      {m.calories} kcal · P {m.protein}g · C {m.carbs}g · F {m.fat}g
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const res = buildDietMealAlternativesDeterministic({
                          dayIndex: 0,
                          mealIndex: idx,
                          meal: m,
                          preferences: { dietType: isVegetarian ? 'vegetarian' : 'mixed' },
                          catalogFoods: allFoods,
                        });
                        setMealAltPicker({
                          mealIdx: idx,
                          sourceSummary: m.summary,
                          alternatives: res.alternatives,
                        });
                      }}
                      className="px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                    >
                      AI Alternatives
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDays((prev) => [{ ...prev[0], meals: prev[0].meals.filter((_, i) => i !== idx) }])
                      }
                    >
                      <Icon name="delete_outline" />
                    </button>
                  </div>
                </div>

                {/* Alternatives authoring */}
                <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
                  {(m.alternatives || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {(m.alternatives || []).map((alt, ai) => (
                        <span
                          key={ai}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm"
                        >
                          <span>Alt: {alt}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setDays((prev) => [
                                {
                                  ...prev[0],
                                  meals: prev[0].meals.map((mealItem, mIdx) =>
                                    mIdx === idx
                                      ? {
                                          ...mealItem,
                                          alternatives: (mealItem.alternatives || []).filter((_, aIdx) => aIdx !== ai),
                                        }
                                      : mealItem
                                  ),
                                },
                              ])
                            }
                            aria-label="Remove alternative"
                            className="text-light-text-secondary dark:text-dark-text-secondary"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={altDrafts[idx] || ''}
                      onChange={(e) => setAltDrafts((prev) => ({ ...prev, [idx]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddAlternative(idx);
                        }
                      }}
                      placeholder="Add swap alternative (e.g. 2 Egg Omelette + Toast)"
                      className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1 text-label-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddAlternative(idx)}
                      className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold"
                    >
                      + Alt
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="lg:col-span-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4 h-fit">
          <div>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Plan total</p>
            <p
              className={`font-display text-headline-lg tabular-nums ${
                dayTotals.calories > targetKcal + 150 ? 'text-light-warning dark:text-dark-warning' : ''
              }`}
            >
              {dayTotals.calories} / {targetKcal} kcal
            </p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums mt-1">
              P {dayTotals.protein}g · C {dayTotals.carbs}g · F {dayTotals.fat}g
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2 text-label-sm flex flex-col gap-1">
              Daily target (kcal)
              <input
                type="number"
                value={targetKcal}
                onChange={(e) => setTargetKcal(Number(e.target.value) || 1800)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 tabular-nums"
              />
            </label>
            <label className="text-label-sm flex flex-col gap-1">
              Protein (g)
              <input
                type="number"
                value={targetProtein}
                onChange={(e) => setTargetProtein(Number(e.target.value) || 120)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm flex flex-col gap-1">
              Carbs (g)
              <input
                type="number"
                value={targetCarbs}
                onChange={(e) => setTargetCarbs(Number(e.target.value) || 180)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm flex flex-col gap-1">
              Fat (g)
              <input
                type="number"
                value={targetFat}
                onChange={(e) => setTargetFat(Number(e.target.value) || 55)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm flex flex-col gap-1">
              Fiber (g)
              <input
                type="number"
                value={targetFiberG}
                onChange={(e) => setTargetFiberG(Number(e.target.value) || 28)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 tabular-nums"
              />
            </label>
          </div>

          <label className="text-label-sm flex flex-col gap-1">
            Start date
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-label-sm">Assign to clients ({selectedClientIds.length})</span>
              {activeClients.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedClientIds(
                      selectedClientIds.length === activeClients.length
                        ? []
                        : activeClients.map((c) => c.clientId)
                    )
                  }
                  className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                >
                  {selectedClientIds.length === activeClients.length ? 'Clear' : 'Select all'}
                </button>
              )}
            </div>
            <div className="max-h-36 overflow-y-auto flex flex-col gap-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2">
              {activeClients.length === 0 ? (
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  No active clients yet
                </span>
              ) : (
                activeClients.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-label-md py-0.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedClientIds.includes(c.clientId)}
                      onChange={() => toggleDietClient(c.clientId)}
                      className="w-4 h-4 accent-[#C6F24E]"
                    />
                    <span className="truncate">{c.clientName}</span>
                  </label>
                ))
              )}
            </div>
          </div>

          <label className="text-label-sm flex flex-col gap-1">
            Client customization permission
            <select
              value={clientPermission}
              onChange={(e) => setClientPermission(e.target.value as TrainerEditPermission)}
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            >
              <option value="swaps_only">Swaps allowed (recommended)</option>
              <option value="locked">Locked by coach (no self swaps)</option>
              <option value="editable">Client can edit / swap</option>
            </select>
          </label>

          <button
            type="button"
            disabled={saving || selectedClientIds.length === 0}
            onClick={() => handleSave(false)}
            className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
          >
            {selectedClientIds.length > 1
              ? `Bulk assign (${selectedClientIds.length})`
              : 'Send to client'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="w-full min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md"
          >
            Save as template
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => exportPlanAsPng(draftDietPlan, 'diet')}
              className="min-h-[38px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Export PNG
            </button>
            <button
              type="button"
              onClick={() => exportPlanAsPdf(draftDietPlan, 'diet')}
              className="min-h-[38px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Export PDF
            </button>
          </div>
        </aside>
      </div>
    </TrainerShell>
  );
};

// 3. Templates Library
export const TrainerTemplatesView: React.FC = () => {
  const { workoutPlans, dietPlans, setCurrentView, showToast } = useApp();
  const [tab, setTab] = useState<'workout' | 'diet'>('workout');
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
    kind: 'workout' | 'diet';
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const workoutTemplates = workoutPlans.filter((p) => p.isTemplate);
  const dietTemplates = dietPlans.filter((p) => p.isTemplate);

  return (
    <TrainerShell activeView="trainer_templates" title="Templates">
      <div className="max-w-5xl mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('workout')}
              className={`px-4 py-2 rounded-md text-label-md font-semibold border ${
                tab === 'workout'
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              Workout ({workoutTemplates.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('diet')}
              className={`px-4 py-2 rounded-md text-label-md font-semibold border ${
                tab === 'diet'
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              Diet ({dietTemplates.length})
            </button>
          </div>
          <button
            type="button"
            onClick={() => setCurrentView(tab === 'workout' ? 'trainer_workout_builder' : 'trainer_diet_builder')}
            className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            + New template
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {tab === 'workout' ? (
            workoutTemplates.length === 0 ? (
              <div className="col-span-full">
                <EmptyState
                  icon="fitness_center"
                  title="No workout templates saved yet"
                  description="Save any workout split as a reusable template to assign across multiple clients."
                  actionLabel="Create workout template"
                  onAction={() => setCurrentView('trainer_workout_builder')}
                />
              </div>
            ) : (
              workoutTemplates.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
                >
                  <div>
                    <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text">
                      {t.folder || 'Strength'}
                    </span>
                    <h2 className="font-headline text-title-md">{t.title}</h2>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {t.days.length} days · {t.weeksCount} weeks
                    </p>
                  </div>
                  <div className="flex gap-2 mt-auto">
                    <button
                      type="button"
                      onClick={() => setCurrentView('trainer_workout_builder')}
                      className="flex-1 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised text-label-md font-medium"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${t.title}`}
                      onClick={() => setPendingDelete({ id: t.id, title: t.title, kind: 'workout' })}
                      className="min-w-[40px] min-h-[40px] px-3 py-2 rounded-md text-light-error dark:text-dark-error hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-center"
                    >
                      <Icon name="delete_outline" />
                    </button>
                  </div>
                </div>
              ))
            )
          ) : dietTemplates.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                icon="restaurant_menu"
                title="No diet templates saved yet"
                description="Save structured meal frameworks as templates to reuse during client onboarding."
                actionLabel="Create diet template"
                onAction={() => setCurrentView('trainer_diet_builder')}
              />
            </div>
          ) : (
            dietTemplates.map((t) => (
              <div
                key={t.id}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
              >
                <div>
                  <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text">
                    {t.targetKcal} kcal
                  </span>
                  <h2 className="font-headline text-title-md">{t.title}</h2>
                </div>
                <div className="flex gap-2 mt-auto">
                  <button
                    type="button"
                    onClick={() => setCurrentView('trainer_diet_builder')}
                    className="flex-1 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised text-label-md font-medium"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${t.title}`}
                    onClick={() => setPendingDelete({ id: t.id, title: t.title, kind: 'diet' })}
                    className="min-w-[40px] min-h-[40px] px-3 py-2 rounded-md text-light-error dark:text-dark-error hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-center"
                  >
                    <Icon name="delete_outline" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Delete ${pendingDelete?.kind === 'diet' ? 'diet' : 'workout'} template?`}
        description={
          pendingDelete
            ? `"${pendingDelete.title}" will be permanently removed from your template library.`
            : ''
        }
        confirmLabel="Delete template"
        tone="danger"
        busy={deleting}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setDeleting(true);
          try {
            if (pendingDelete.kind === 'workout') {
              await deleteWorkoutPlan(pendingDelete.id);
            } else {
              await deleteDietPlan(pendingDelete.id);
            }
            showToast('Template deleted', 'info');
            setPendingDelete(null);
          } finally {
            setDeleting(false);
          }
        }}
      />
    </TrainerShell>
  );
};

// 4. Trainer Recipes Studio
export const TrainerRecipesView: React.FC = () => {
  const { firebaseUser, recipes, showToast } = useApp();
  const [title, setTitle] = useState('');
  const [calories, setCalories] = useState('340');
  const [protein, setProtein] = useState('28');
  const [photoMediaUrl, setPhotoMediaUrl] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [recipePendingDelete, setRecipePendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [deletingRecipe, setDeletingRecipe] = useState(false);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    const compressed = await compressImageFile(file, 720, 0.72);
    const uri = await uploadMediaFile({
      ownerId: firebaseUser.uid,
      category: 'recipe',
      mimeType: compressed.mimeType,
      dataUrl: compressed.dataUrl,
    });
    setPhotoMediaUrl(uri);
    showToast('Photo uploaded', 'success');
  };

  return (
    <TrainerShell activeView="trainer_recipes" title="Recipes">
      <div className="max-w-6xl mx-auto flex flex-col gap-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            {drawerOpen ? 'Close editor' : '+ Create recipe'}
          </button>
        </div>

        {drawerOpen && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!firebaseUser || !title.trim()) return;
              await saveRecipe({
                ownerId: firebaseUser.uid,
                title: title.trim(),
                photoUrl: photoMediaUrl,
                servings: 1,
                calories: Number(calories) || 300,
                protein: Number(protein) || 20,
                carbs: 30,
                fat: 10,
                ingredients: ['Coach recipe ingredients'],
                steps: ['Prepare fresh and serve warm.'],
                isPublic: true,
              });
              setTitle('');
              setPhotoMediaUrl('');
              setDrawerOpen(false);
              showToast('Coach recipe published!', 'success');
            }}
            className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Recipe title"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
            />
            <input
              type="number"
              value={calories}
              onChange={(e) => setCalories(e.target.value)}
              placeholder="kcal"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 tabular-nums"
            />
            <input type="file" accept="image/*" onChange={handlePhoto} className="text-label-sm" />
            <button
              type="submit"
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
            >
              Publish recipe
            </button>
          </form>
        )}

        {recipes.length === 0 ? (
          <EmptyState
            icon="menu_book"
            title="No coach recipes published yet"
            description="Publish high-protein macro-friendly Indian meals your clients can log in one tap."
            actionLabel="Create recipe"
            onAction={() => setDrawerOpen(true)}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {recipes.map((r) => (
              <div
                key={r.id}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden flex flex-col"
              >
                <div className="h-36">
                  <MediaImage src={r.photoUrl} alt={r.title} />
                </div>
                <div className="p-4 flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-headline text-title-md">{r.title}</h2>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums mt-1">
                      {r.calories} kcal · P {r.protein}g
                    </p>
                  </div>
                  {r.ownerId === firebaseUser?.uid && (
                    <button
                      type="button"
                      aria-label={`Delete ${r.title}`}
                      onClick={() => setRecipePendingDelete({ id: r.id, title: r.title })}
                      className="min-w-[36px] min-h-[36px] rounded-md text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error flex items-center justify-center"
                    >
                      <Icon name="delete_outline" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(recipePendingDelete)}
        title="Delete coach recipe?"
        description={
          recipePendingDelete
            ? `"${recipePendingDelete.title}" will be permanently removed from recipes.`
            : ''
        }
        confirmLabel="Delete recipe"
        tone="danger"
        busy={deletingRecipe}
        onCancel={() => {
          if (!deletingRecipe) setRecipePendingDelete(null);
        }}
        onConfirm={async () => {
          if (!recipePendingDelete) return;
          setDeletingRecipe(true);
          try {
            await deleteRecipe(recipePendingDelete.id);
            showToast('Recipe deleted', 'info');
            setRecipePendingDelete(null);
          } finally {
            setDeletingRecipe(false);
          }
        }}
      />
    </TrainerShell>
  );
};

// 5. AI Import a Plan + Review
export const TrainerImportPlanView: React.FC = () => {
  const { importedDraftText, setImportedDraftText, setImportedPlanDraft, setCurrentView, showToast } = useApp();
  const [planType, setPlanType] = useState<'auto' | 'diet' | 'workout'>('auto');
  const [loading, setLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileBase64, setFileBase64] = useState<string | undefined>(undefined);
  const [fileMime, setFileMime] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState('');

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    if (file.type.startsWith('text/') || file.name.endsWith('.csv') || file.name.endsWith('.txt')) {
      const r = new FileReader();
      r.onload = () => setImportedDraftText(String(r.result || ''));
      r.readAsText(file);
    } else {
      const r = new FileReader();
      r.onload = () => {
        setFileBase64(String(r.result || ''));
        setFileMime(file.type || 'application/pdf');
      };
      r.readAsDataURL(file);
    }
  };

  const handleConvert = async () => {
    if (!importedDraftText.trim() && !fileBase64) {
      showToast('Paste a WhatsApp plan or upload a file first.', 'error');
      return;
    }
    setLoading(true);
    try {
      const parsed = await importPlanWithAI({
        rawText: importedDraftText,
        fileBase64,
        mimeType: fileMime,
        planType,
      });
      setImportedPlanDraft(parsed);
      setCurrentView('trainer_import_review');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI plan conversion failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <TrainerShell activeView="trainer_import_plan" title="Import a plan with AI">
      <div className="max-w-3xl mx-auto rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col gap-5">
        <div className="flex gap-2">
          {(['auto', 'diet', 'workout'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setPlanType(t)}
              className={`px-3.5 py-2 rounded-md text-label-md capitalize border ${
                planType === t
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                  : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
              }`}
            >
              {t === 'auto' ? 'Auto-detect' : `${t} plan`}
            </button>
          ))}
        </div>

        <input ref={fileRef} type="file" accept=".txt,.csv,.pdf,image/*" onChange={handleFile} className="hidden" />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="p-5 rounded-lg border-2 border-dashed border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised flex flex-col items-center gap-2 text-center"
        >
          <Icon name="upload_file" className="text-[28px] text-light-primary-text dark:text-dark-primary-text" />
          <span className="text-body-md font-medium">
            {fileName ? `Loaded: ${fileName}` : 'Upload PDF, image, TXT, or CSV'}
          </span>
        </button>

        <textarea
          rows={8}
          value={importedDraftText}
          onChange={(e) => setImportedDraftText(e.target.value)}
          placeholder="Or paste your WhatsApp / Google Docs diet or workout plan here..."
          className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 text-body-md"
        />

        <button
          type="button"
          disabled={loading}
          onClick={handleConvert}
          className="min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {loading ? 'Converting with Gemini AI...' : 'Convert to Calotrix plan'}
        </button>
      </div>
    </TrainerShell>
  );
};

export const TrainerImportReviewView: React.FC = () => {
  const {
    firebaseUser,
    importedDraftText,
    importedPlanDraft,
    setImportedPlanDraft,
    trainerClientLinks,
    setCurrentView,
    showToast,
  } = useApp();

  const [startDate, setStartDate] = useState(todayDateIso());
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  if (!importedPlanDraft) {
    return (
      <TrainerShell activeView="trainer_import_review" title="Review imported plan">
        <div className="p-8 text-center">
          <button
            type="button"
            onClick={() => setCurrentView('trainer_import_plan')}
            className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold"
          >
            Back to Import
          </button>
        </div>
      </TrainerShell>
    );
  }

  const activeClients = trainerClientLinks.filter((l) => l.status === 'active');

  const handlePersist = async (asTemplate: boolean) => {
    if (!firebaseUser) return;
    if (!asTemplate && selectedClientIds.length === 0) return;
    setSaving(true);
    try {
      if (importedPlanDraft.detectedType === 'workout') {
        const mappedDays = importedPlanDraft.workoutDays.map((d, i) => ({
          dayIndex: i,
          label: d.dayLabel,
          focus: d.focus,
          durationMin: d.durationMin,
          exercises: d.exercises.map((e) => ({
            name: e.name,
            muscleGroup: d.focus || 'General',
            sets: e.sets,
            reps: e.reps,
            restSec: e.restSec,
          })),
        }));
        if (asTemplate) {
          await saveWorkoutPlan({
            ownerId: firebaseUser.uid,
            trainerId: firebaseUser.uid,
            clientId: '',
            title: importedPlanDraft.title,
            weeksCount: 4,
            isTemplate: true,
            status: 'active',
            startDate,
            days: mappedDays,
          });
        } else {
          await bulkAssignWorkoutPlan({
            plan: {
              ownerId: firebaseUser.uid,
              trainerId: firebaseUser.uid,
              title: importedPlanDraft.title,
              weeksCount: 4,
              status: 'active',
              startDate,
              days: mappedDays,
            },
            clientIds: selectedClientIds,
            startDate,
          });
        }
      } else {
        const mappedDays = [
          {
            dayIndex: 0,
            label: 'Day 1',
            meals: importedPlanDraft.meals.map((m) => ({
              slot: m.slot,
              timeLabel: m.timeLabel,
              summary: m.summary,
              calories: m.calories,
              protein: m.protein,
              carbs: m.carbs,
              fat: m.fat,
            })),
          },
        ];
        if (asTemplate) {
          await saveDietPlan({
            ownerId: firebaseUser.uid,
            trainerId: firebaseUser.uid,
            clientId: '',
            title: importedPlanDraft.title,
            targetKcal: importedPlanDraft.targetKcal,
            isTemplate: true,
            status: 'active',
            startDate,
            days: mappedDays,
          });
        } else {
          await bulkAssignDietPlan({
            plan: {
              ownerId: firebaseUser.uid,
              trainerId: firebaseUser.uid,
              title: importedPlanDraft.title,
              targetKcal: importedPlanDraft.targetKcal,
              status: 'active',
              startDate,
              days: mappedDays,
            },
            clientIds: selectedClientIds,
            startDate,
          });
        }
      }
      showToast(
        asTemplate
          ? 'Saved to Templates'
          : `Assigned imported plan to ${selectedClientIds.length} client${selectedClientIds.length > 1 ? 's' : ''}!`,
        'success'
      );
      setCurrentView(asTemplate ? 'trainer_templates' : 'trainer_clients');
    } catch {
      showToast('Could not save imported plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TrainerShell activeView="trainer_import_review" title="Review AI imported plan">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md">Original source text</h2>
          <pre className="whitespace-pre-wrap text-label-md text-light-text-secondary dark:text-dark-text-secondary font-body">
            {importedDraftText || '(Uploaded document/image)'}
          </pre>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4">
          <input
            type="text"
            value={importedPlanDraft.title}
            onChange={(e) => setImportedPlanDraft({ ...importedPlanDraft, title: e.target.value })}
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 font-headline text-title-md"
          />

          {importedPlanDraft.detectedType === 'diet'
            ? importedPlanDraft.meals.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-md p-3 border ${
                    m.isUncertain
                      ? 'border-light-warning dark:border-dark-warning bg-light-warning/5 dark:bg-dark-warning/5'
                      : 'border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised'
                  }`}
                >
                  <div className="flex justify-between">
                    <span className="text-label-sm uppercase font-semibold">{m.slot}</span>
                    {m.isUncertain && (
                      <span className="text-label-sm text-light-warning dark:text-dark-warning font-semibold">
                        Check: {m.uncertainReason || 'portion'}
                      </span>
                    )}
                  </div>
                  <p className="font-medium text-body-md mt-1">{m.summary}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {m.calories} kcal · P {m.protein}g · C {m.carbs}g · F {m.fat}g
                  </p>
                </div>
              ))
            : importedPlanDraft.workoutDays.map((d, i) => (
                <div
                  key={i}
                  className="rounded-md p-3 border border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised"
                >
                  <p className="font-headline text-title-md">{d.dayLabel}</p>
                  <ul className="mt-2 flex flex-col gap-1">
                    {d.exercises.map((ex, ei) => (
                      <li key={ei} className="text-label-md flex justify-between">
                        <span>{ex.name}</span>
                        <span className="tabular-nums">{ex.sets} × {ex.reps}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}

          <div className="flex flex-col gap-3 pt-2 border-t border-light-border dark:border-dark-border">
            <label className="flex flex-col gap-1 text-label-sm">
              Start date
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
              />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-label-sm">Assign to clients ({selectedClientIds.length})</span>
              <div className="max-h-32 overflow-y-auto flex flex-col gap-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2">
                {activeClients.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-label-md cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedClientIds.includes(c.clientId)}
                      onChange={() =>
                        setSelectedClientIds((prev) =>
                          prev.includes(c.clientId)
                            ? prev.filter((id) => id !== c.clientId)
                            : [...prev, c.clientId]
                        )
                      }
                      className="w-4 h-4 accent-[#C6F24E]"
                    />
                    <span className="truncate">{c.clientName}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving || selectedClientIds.length === 0}
                onClick={() => handlePersist(false)}
                className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
              >
                {selectedClientIds.length > 1 ? `Bulk assign (${selectedClientIds.length})` : 'Assign'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handlePersist(true)}
                className="px-4 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md"
              >
                Save template
              </button>
            </div>
          </div>
        </section>
      </div>
    </TrainerShell>
  );
};
