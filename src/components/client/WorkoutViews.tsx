import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { ALL_EXERCISE_CATEGORIES } from '../../data/exercises.ts';
import { generateWorkoutPlanWithAI } from '../../services/aiService.ts';
import {
  deleteWorkoutPlan,
  saveWorkoutPlan,
  saveWorkoutSession,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import {
  clearWorkoutDraft,
  enqueuePendingWorkout,
  flushPendingWorkouts,
  getPendingWorkouts,
  loadWorkoutDraft,
  saveWorkoutDraft,
} from '../../services/offlineWorkoutStore.ts';
import {
  EquipmentProfile,
  ExerciseDef,
  ExerciseDifficulty,
  PlanExercise,
  SessionExerciseLog,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutPlanDay,
  WorkoutSession,
} from '../../types/calotrix.ts';
import { dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import {
  findExerciseSubstitutions,
  searchAndFilterExercises,
} from '../../utils/workoutIntelligence.ts';
import {
  buildWorkoutProgressSnapshot,
  getMondayWeekKey,
} from '../../utils/workoutProgress.ts';
import { ClientBottomNav, ConfirmDialog, EmptyState, Icon } from '../shared/CommonUI.tsx';
import { MuscleActivationMap } from './MuscleActivationMap.tsx';
import { hapticImpact } from '../../lib/haptics.ts';

const DEFAULT_DAY_EXERCISES: PlanExercise[] = [
  { exerciseId: 'ex-bench-press', name: 'Bench press (barbell)', muscleGroup: 'Chest', category: 'Chest', sets: 4, reps: '8-10', restSec: 90 },
  { exerciseId: 'ex-incline-db', name: 'Incline dumbbell press', muscleGroup: 'Chest', category: 'Chest', sets: 3, reps: '10-12', restSec: 90 },
  { exerciseId: 'ex-lateral-raise', name: 'Cable lateral raise', muscleGroup: 'Shoulders', category: 'Shoulders', sets: 3, reps: '12-15', restSec: 60 },
  { exerciseId: 'ex-triceps-pushdown', name: 'Triceps rope pushdown', muscleGroup: 'Arms', category: 'Triceps', sets: 3, reps: '12-15', restSec: 60 },
];

const DIFFICULTY_FILTERS: Array<'All' | ExerciseDifficulty> = ['All', 'Beginner', 'Intermediate', 'Advanced'];
const EQUIPMENT_GROUP_FILTERS = [
  'All',
  'Bodyweight',
  'Dumbbell',
  'Barbell',
  'Cable',
  'Machine',
  'Kettlebell',
  'Bands & Straps',
  'Cardio & Mat',
] as const;

const GOAL_CHOICES = [
  { id: 'build_muscle', label: 'Build muscle', tag: 'Muscle gain' },
  { id: 'lose_fat', label: 'Lose fat', tag: 'Fat loss' },
  { id: 'strength', label: 'Build strength', tag: 'Strength' },
  { id: 'maintain', label: 'Stay active', tag: 'General fitness' },
] as const;

const MUSCLE_GROUP_CHOICES = [
  'Chest',
  'Back',
  'Shoulders',
  'Arms',
  'Legs',
  'Glutes',
  'Core',
  'Full Body',
  'Cardio',
];

function playRestCompleteSoundAndVibrate() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([200, 100, 200]);
    }
  } catch {
    // Ignore vibration errors
  }

  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + duration + 0.02);
    };
    playTone(880, 0, 0.14);
    playTone(1174.66, 0.17, 0.22);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Ignore Web Audio restrictions
  }
}

function parseDefaultReps(repsText?: string): number {
  const match = String(repsText || '').match(/\d+/);
  const num = match ? Number(match[0]) : 10;
  return Number.isFinite(num) && num > 0 ? Math.min(200, num) : 10;
}

function stripVideoFieldsFromDays(days: WorkoutPlanDay[]): WorkoutPlanDay[] {
  return days.map((d, idx) => ({
    ...d,
    dayIndex: idx,
    exercises: (d.exercises || []).map((ex) => {
      const clean: PlanExercise = {
        ...(ex.exerciseId ? { exerciseId: ex.exerciseId } : {}),
        name: ex.name,
        muscleGroup: ex.muscleGroup || 'Full Body',
        ...(ex.category ? { category: ex.category } : {}),
        sets: Math.max(1, Math.min(10, Math.round(Number(ex.sets) || 3))),
        reps: String(ex.reps || '10-12').trim() || '10-12',
        restSec: Math.max(15, Math.min(300, Math.round(Number(ex.restSec) || 60))),
        ...(ex.targetWeightKg && ex.targetWeightKg > 0
          ? { targetWeightKg: Number(ex.targetWeightKg) }
          : {}),
        ...(ex.notes ? { notes: ex.notes } : {}),
        ...(ex.whySelected ? { whySelected: ex.whySelected } : {}),
      };
      return clean;
    }),
  }));
}

interface ExercisePrRecord {
  name: string;
  weightKg: number;
  reps: number;
  date: string;
}

interface ExerciseHistoryEntry {
  sessionId: string;
  date: string;
  sessionTitle: string;
  bestWeightKg: number;
  bestReps: number;
  completedSets: number;
  setsSummary: string;
}

function computeWorkoutAnalytics(sessions: WorkoutSession[]) {
  const sorted = [...sessions].sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
  const today = todayDateIso();
  const mondayIso = getMondayWeekKey(today);
  const thisWeekSessions = sorted.filter((s) => s.sessionDate >= mondayIso && s.sessionDate <= today);

  // Weekly consistency over last 4 weeks
  const weeks = [0, 1, 2, 3].map((offset) => getMondayWeekKey(dateOffsetIso(-offset * 7)));
  const activeWeeksCount = weeks.filter((wkStart, idx) => {
    const wkEnd = idx === 0 ? today : dateOffsetIso(-(idx - 1) * 7);
    return sorted.some((s) => s.sessionDate >= wkStart && s.sessionDate <= wkEnd);
  }).length;
  const consistencyPct = sorted.length > 0 ? Math.round((activeWeeksCount / 4) * 100) : 0;

  // PRs and per-exercise chronological history
  const prsMap = new Map<string, ExercisePrRecord>();
  const exerciseHistoryMap = new Map<string, ExerciseHistoryEntry[]>();

  for (const s of sorted) {
    for (const ex of s.exercises || []) {
      const cleanName = (ex.name || '').trim();
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      const completedSets = (ex.sets || []).filter((st) => st.completed);
      if (completedSets.length === 0) continue;

      let bestWt = 0;
      let bestRp = 0;
      for (const st of completedSets) {
        const wt = Number(st.weightKg) || 0;
        const rp = Number(st.reps) || 0;
        if (wt > bestWt || (wt === bestWt && rp > bestRp)) {
          bestWt = wt;
          bestRp = rp;
        }
        const existingPr = prsMap.get(key);
        if (
          !existingPr ||
          wt > existingPr.weightKg ||
          (wt === existingPr.weightKg && rp > existingPr.reps)
        ) {
          prsMap.set(key, {
            name: cleanName,
            weightKg: wt,
            reps: rp,
            date: s.sessionDate,
          });
        }
      }

      const list = exerciseHistoryMap.get(cleanName) || [];
      list.push({
        sessionId: s.id,
        date: s.sessionDate,
        sessionTitle: s.title,
        bestWeightKg: bestWt,
        bestReps: bestRp,
        completedSets: completedSets.length,
        setsSummary: completedSets
          .map((st) => (st.weightKg > 0 ? `${st.reps}×${st.weightKg}kg` : `${st.reps} reps`))
          .join(' · '),
      });
      exerciseHistoryMap.set(cleanName, list);
    }
  }

  const personalRecords = Array.from(prsMap.values()).sort(
    (a, b) => b.weightKg - a.weightKg || b.reps - a.reps
  );

  const exerciseNames = Array.from(exerciseHistoryMap.keys()).sort((a, b) => a.localeCompare(b));

  return {
    sortedSessions: sorted,
    totalWorkouts: sorted.length,
    thisWeekCount: thisWeekSessions.length,
    activeWeeksCount,
    consistencyPct,
    personalRecords,
    exerciseHistoryMap,
    exerciseNames,
  };
}

// 1. Main Workout Screen (Today / Plans / Progress + Exercise Library Drawer + Create Plan Sheet)
export const ClientWorkoutView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    coachWorkoutPlan,
    personalWorkoutPlans,
    activePersonalWorkoutPlan,
    workoutPlans,
    workoutSessions,
    allExercises,
    selectedPlanDayIndex,
    setSelectedPlanDayIndex,
    setSelectedExercise,
    openPlanBuilder,
    setCurrentView,
    showToast,
  } = useApp();

  const [tab, setTab] = useState<'today' | 'plans' | 'progress'>('today');
  const [planSource, setPlanSource] = useState<'coach' | 'personal'>(() =>
    coachWorkoutPlan ? 'coach' : 'personal'
  );
  const [libraryOpen, setLibraryOpen] = useState(false);

  // Create Workout Plan bottom sheet state
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [createMode, setCreateMode] = useState<'choice' | 'ai' | 'manual'>('choice');
  const [aiGoal, setAiGoal] = useState<'lose_fat' | 'build_muscle' | 'strength' | 'maintain'>(
    (profile?.goal === 'lose_fat' || profile?.goal === 'build_muscle' || profile?.goal === 'maintain'
      ? profile.goal
      : 'build_muscle')
  );
  const [aiExperience, setAiExperience] = useState<WorkoutExperienceLevel>(
    profile?.experienceLevel === 'beginner' || profile?.experienceLevel === 'advanced'
      ? profile.experienceLevel
      : 'intermediate'
  );
  const [aiEquipment, setAiEquipment] = useState<EquipmentProfile>(
    profile?.equipmentProfile || 'full_gym'
  );
  const [aiDaysPerWeek, setAiDaysPerWeek] = useState<number>(
    Math.max(2, Math.min(6, profile?.trainingDaysPerWeek || 4))
  );
  const [aiPreferenceText, setAiPreferenceText] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [manualTitle, setManualTitle] = useState('My Workout Plan');

  // Plan delete confirmation
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);

  // Progress & History filters
  const [selectedHistoryExercise, setSelectedHistoryExercise] = useState<string>('');
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  // Library search filters (No 3D/video filters)
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [equipmentFilter, setEquipmentFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | ExerciseDifficulty>('All');

  useEffect(() => {
    if (coachWorkoutPlan && !activePersonalWorkoutPlan) {
      setPlanSource('coach');
    } else if (!coachWorkoutPlan && activePersonalWorkoutPlan) {
      setPlanSource('personal');
    }
  }, [coachWorkoutPlan, activePersonalWorkoutPlan]);

  const displayedPlan: WorkoutPlan | null =
    planSource === 'coach' && coachWorkoutPlan
      ? coachWorkoutPlan
      : activePersonalWorkoutPlan || coachWorkoutPlan || null;

  const isDisplayingCoachPlan = Boolean(
    displayedPlan && coachWorkoutPlan && displayedPlan.id === coachWorkoutPlan.id
  );

  const safeDayIndex = displayedPlan?.days?.length
    ? Math.min(selectedPlanDayIndex, displayedPlan.days.length - 1)
    : 0;
  const activeDay = displayedPlan?.days?.[safeDayIndex];

  const activeDraft = firebaseUser ? loadWorkoutDraft(firebaseUser.uid) : null;
  const hasMatchingDraft = Boolean(
    activeDraft &&
      displayedPlan &&
      activeDay &&
      activeDraft.planId === displayedPlan.id &&
      activeDraft.title === activeDay.label
  );

  const analytics = useMemo(() => computeWorkoutAnalytics(workoutSessions), [workoutSessions]);

  useEffect(() => {
    if (!selectedHistoryExercise && analytics.exerciseNames.length > 0) {
      setSelectedHistoryExercise(analytics.exerciseNames[0]);
    }
  }, [selectedHistoryExercise, analytics.exerciseNames]);

  const weekStrip = useMemo(() => {
    const monday = getMondayWeekKey(todayDateIso(profile?.timezone));
    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const base = new Date(`${monday}T12:00:00Z`);
    const today = todayDateIso(profile?.timezone);
    const completedDates = new Set(workoutSessions.map((s) => s.sessionDate));
    return labels.map((lbl, idx) => {
      const d = new Date(base);
      d.setUTCDate(base.getUTCDate() + idx);
      const iso = d.toISOString().slice(0, 10);
      return {
        label: lbl,
        iso,
        done: completedDates.has(iso),
        isToday: iso === today,
      };
    });
  }, [workoutSessions, profile?.timezone]);

  const filteredExercises = useMemo(
    () =>
      searchAndFilterExercises(allExercises, {
        query: libSearch,
        category: muscleFilter,
        difficulty: difficultyFilter,
        equipmentGroup: equipmentFilter,
      }),
    [allExercises, libSearch, muscleFilter, difficultyFilter, equipmentFilter]
  );

  const handleOpenPlayerForPlan = (plan: WorkoutPlan, dayIndex = 0) => {
    setSelectedPlanDayIndex(dayIndex);
    try {
      if (firebaseUser) {
        localStorage.setItem(`calotrix_selected_workout_plan_${firebaseUser.uid}`, plan.id);
      }
    } catch {
      // Ignore storage errors
    }
    setCurrentView('client_workout_player');
  };

  const handleOpenCreateSheet = () => {
    setCreateMode('choice');
    setManualTitle('My Workout Plan');
    setCreateSheetOpen(true);
  };

  const handleGenerateAiPlan = async () => {
    if (!firebaseUser) return;
    setAiGenerating(true);
    try {
      const mappedGoal = aiGoal === 'strength' ? 'build_muscle' : aiGoal;
      const progressSnapshot = buildWorkoutProgressSnapshot({
        profile: profile || null,
        activeWorkoutPlan: displayedPlan,
        workoutPlans,
        workoutSessions,
        progressLogs: [],
        weeklyCheckIns: [],
        mealLogs: [],
        checkMode: 'initial',
      });
      const generated = await generateWorkoutPlanWithAI({
        goal: mappedGoal,
        progressRate: profile?.progressRate || 'moderate',
        activityLevel: profile?.activityLevel || 'moderately_active',
        trainingType: aiGoal === 'strength' ? 'strength' : profile?.trainingType || 'strength',
        trainingDaysPerWeek: aiDaysPerWeek,
        workoutDurationMin: profile?.workoutDurationMin || 45,
        weightKg: profile?.weightKg || 70,
        heightCm: profile?.heightCm || 170,
        bodyFatPct: profile?.bodyFatPct,
        trainingPlace: aiEquipment === 'full_gym' ? 'Gym' : aiEquipment === 'home_dumbbells' ? 'Home' : 'Home',
        injuries: profile?.injuries,
        experienceLevel: aiExperience,
        equipmentProfile: aiEquipment,
        naturalLanguagePrompt: [
          aiGoal === 'strength' ? 'Focus on compound strength progression.' : '',
          aiPreferenceText.trim(),
        ]
          .filter(Boolean)
          .join(' '),
        progressContext: progressSnapshot,
      });

      const cleanDays = stripVideoFieldsFromDays(generated.days);
      // Mark other personal plans as draft, never touching coach-assigned plans
      for (const p of personalWorkoutPlans) {
        if (p.status === 'active') {
          await saveWorkoutPlan({ ...p, status: 'draft' }, p.id);
        }
      }
      const newPlanId = await saveWorkoutPlan({
        ownerId: firebaseUser.uid,
        title: generated.title || `${GOAL_CHOICES.find((g) => g.id === aiGoal)?.tag || 'Custom'} ${aiDaysPerWeek}-Day Plan`,
        goalTag: GOAL_CHOICES.find((g) => g.id === aiGoal)?.tag || generated.goalTag,
        level: aiExperience[0].toUpperCase() + aiExperience.slice(1),
        weeksCount: generated.weeksCount || 4,
        folder: 'AI Plans',
        isTemplate: false,
        status: 'active',
        days: cleanDays,
      });

      setCreateSheetOpen(false);
      setPlanSource('personal');
      setSelectedPlanDayIndex(0);
      showToast('AI workout plan created! Review or customize any exercise.', 'success');

      openPlanBuilder({
        id: newPlanId,
        ownerId: firebaseUser.uid,
        title: generated.title,
        goalTag: GOAL_CHOICES.find((g) => g.id === aiGoal)?.tag || generated.goalTag,
        level: aiExperience[0].toUpperCase() + aiExperience.slice(1),
        weeksCount: generated.weeksCount || 4,
        folder: 'AI Plans',
        isTemplate: false,
        status: 'active',
        days: cleanDays,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not generate AI workout plan.', 'error');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleStartManualPlan = () => {
    if (!firebaseUser) return;
    setCreateSheetOpen(false);
    openPlanBuilder({
      id: '',
      ownerId: firebaseUser.uid,
      title: manualTitle.trim() || 'My Custom Split',
      goalTag: 'Custom',
      level: 'Intermediate',
      weeksCount: 4,
      folder: 'Personal Plans',
      isTemplate: false,
      status: 'active',
      days: [
        {
          dayIndex: 0,
          label: 'Day 1 · Push',
          focus: 'Chest, Shoulders & Triceps',
          durationMin: 45,
          exercises: [],
        },
      ],
    });
  };

  const handleActivatePersonalPlan = async (plan: WorkoutPlan) => {
    try {
      for (const p of personalWorkoutPlans) {
        if (p.id !== plan.id && p.status === 'active') {
          await saveWorkoutPlan({ ...p, status: 'draft' }, p.id);
        }
      }
      await saveWorkoutPlan({ ...plan, status: 'active' }, plan.id);
      setPlanSource('personal');
      setSelectedPlanDayIndex(0);
      showToast(`Activated "${plan.title}"`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to activate plan.', 'error');
    }
  };

  const handleDuplicatePersonalPlan = async (plan: WorkoutPlan) => {
    if (!firebaseUser) return;
    try {
      await saveWorkoutPlan({
        ownerId: firebaseUser.uid,
        title: `${plan.title} (Copy)`,
        goalTag: plan.goalTag,
        level: plan.level,
        weeksCount: plan.weeksCount,
        folder: 'Personal Plans',
        isTemplate: false,
        status: 'draft',
        days: stripVideoFieldsFromDays(plan.days),
      });
      showToast('Plan duplicated to Personal Plans.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not duplicate plan.', 'error');
    }
  };

  const handleConfirmDeletePersonalPlan = async () => {
    if (!deletingPlanId) return;
    try {
      await deleteWorkoutPlan(deletingPlanId);
      setDeletingPlanId(null);
      showToast('Workout plan deleted.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete plan.', 'error');
    }
  };

  const targetWeeklyFreq = displayedPlan?.days?.length || profile?.trainingDaysPerWeek || 4;

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background pb-28">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2">
        <div>
          <h1 className="font-headline text-display-md">Workout</h1>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Plan, track sets & measure strength
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            aria-label="Exercise catalog"
            className="min-h-[40px] px-2.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold flex items-center gap-1"
          >
            <Icon name="menu_book" className="text-[17px]" />
            <span>Exercises</span>
          </button>
          <button
            type="button"
            onClick={handleOpenCreateSheet}
            className="min-h-[40px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold flex items-center gap-1"
          >
            <span>+ Create Workout Plan</span>
          </button>
        </div>
      </header>

      <div className="px-page-margin mb-3">
        <div className="grid grid-cols-3 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          {(['today', 'plans', 'progress'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`min-h-[40px] rounded-sm text-label-md font-semibold capitalize transition ${
                tab === t
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: TODAY */}
      {tab === 'today' && (
        <main className="px-page-margin flex flex-col gap-4">
          {/* 7-day completion strip */}
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 grid grid-cols-7 gap-1 text-center">
            {weekStrip.map((d) => (
              <div key={d.iso} className="flex flex-col items-center gap-1">
                <span className="text-[11px] font-medium text-light-text-secondary dark:text-dark-text-secondary">
                  {d.label}
                </span>
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold ${
                    d.done
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : d.isToday
                        ? 'border-2 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text'
                        : 'bg-light-background dark:bg-dark-background text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {d.done ? '✓' : d.iso.slice(-2)}
                </div>
              </div>
            ))}
          </div>

          {/* Switcher if user has both Coach Plan and Personal Plan */}
          {coachWorkoutPlan && activePersonalWorkoutPlan && (
            <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
              <button
                type="button"
                onClick={() => {
                  setPlanSource('coach');
                  setSelectedPlanDayIndex(0);
                }}
                className={`min-h-[38px] rounded-sm text-label-sm font-semibold ${
                  planSource === 'coach'
                    ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Coach Assigned
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlanSource('personal');
                  setSelectedPlanDayIndex(0);
                }}
                className={`min-h-[38px] rounded-sm text-label-sm font-semibold ${
                  planSource === 'personal'
                    ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                My Personal Plan
              </button>
            </div>
          )}

          {!displayedPlan ? (
            <EmptyState
              icon="fitness_center"
              title="No workout plan yet"
              description="Generate a custom split with AI in seconds or build your own days and exercises."
              actionLabel="+ Create Workout Plan"
              onAction={handleOpenCreateSheet}
            />
          ) : (
            <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        isDisplayingCoachPlan
                          ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text'
                          : 'bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      {isDisplayingCoachPlan ? 'Assigned by Coach' : 'Personal Plan'}
                    </span>
                    {displayedPlan.goalTag && (
                      <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                        {displayedPlan.goalTag}
                      </span>
                    )}
                  </div>
                  <h2 className="font-headline text-headline-md mt-1 truncate">{displayedPlan.title}</h2>
                </div>
                {!isDisplayingCoachPlan && (
                  <button
                    type="button"
                    onClick={() => openPlanBuilder(displayedPlan)}
                    className="min-h-[36px] px-3 rounded-md border border-light-border dark:border-dark-border text-label-sm font-semibold shrink-0 flex items-center gap-1"
                  >
                    <Icon name="edit" className="text-[15px]" />
                    <span>Edit</span>
                  </button>
                )}
              </div>

              {/* Day switcher pills */}
              {displayedPlan.days.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {displayedPlan.days.map((d, idx) => (
                    <button
                      key={`${d.label}-${idx}`}
                      type="button"
                      onClick={() => setSelectedPlanDayIndex(idx)}
                      className={`min-h-[38px] px-3 rounded-md text-label-sm font-semibold whitespace-nowrap border transition ${
                        idx === safeDayIndex
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                          : 'bg-light-background dark:bg-dark-background border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              )}

              {activeDay ? (
                <>
                  <div className="flex items-center justify-between text-label-sm text-light-text-secondary dark:text-dark-text-secondary pt-1">
                    <span className="font-medium">{activeDay.focus || activeDay.label}</span>
                    <span className="tabular-nums">
                      {activeDay.exercises.length} exercises · ~{activeDay.durationMin || 45} min
                    </span>
                  </div>

                  {activeDay.exercises.length === 0 ? (
                    <div className="rounded-md bg-light-background dark:bg-dark-background p-3 text-body-sm text-light-text-secondary dark:text-dark-text-secondary">
                      No exercises added to this day yet.
                      {!isDisplayingCoachPlan && (
                        <button
                          type="button"
                          onClick={() => openPlanBuilder(displayedPlan)}
                          className="ml-2 font-semibold text-light-primary-text dark:text-dark-primary-text underline"
                        >
                          Add exercises
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col divide-y divide-light-border dark:divide-dark-border rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border">
                      {activeDay.exercises.map((ex, i) => {
                        const libMatch = allExercises.find(
                          (item) =>
                            (ex.exerciseId && item.id === ex.exerciseId) ||
                            item.name.toLowerCase() === ex.name.toLowerCase()
                        );
                        return (
                          <button
                            key={`${ex.name}-${i}`}
                            type="button"
                            onClick={() => {
                              if (libMatch) {
                                setSelectedExercise(libMatch);
                                setCurrentView('client_exercise_detail');
                              } else {
                                showToast(`${ex.name} · ${ex.sets} sets × ${ex.reps}`, 'info');
                              }
                            }}
                            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left min-h-[52px]"
                          >
                            <div className="min-w-0">
                              <p className="text-body-md font-medium truncate">{ex.name}</p>
                              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                                {ex.muscleGroup}
                                {ex.targetWeightKg ? ` · Target ${ex.targetWeightKg} kg` : ''}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-label-md font-semibold tabular-nums">
                                {ex.sets} × {ex.reps}
                              </p>
                              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                                {ex.restSec}s rest
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenPlayerForPlan(displayedPlan, safeDayIndex)}
                    className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline text-title-md flex items-center justify-center gap-2 mt-1"
                  >
                    <Icon name="play_arrow" />
                    <span>{hasMatchingDraft ? 'Resume Workout' : 'Start Workout'}</span>
                  </button>
                </>
              ) : (
                <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary">
                  This plan has no workout days configured yet.
                </p>
              )}
            </section>
          )}

          {/* Compact Recent History preview */}
          {analytics.sortedSessions.length > 0 && (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-title-md">Recent workouts</h2>
                <button
                  type="button"
                  onClick={() => setTab('progress')}
                  className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text min-h-[36px]"
                >
                  View Progress →
                </button>
              </div>
              {analytics.sortedSessions.slice(0, 3).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setExpandedSessionId(s.id);
                    setTab('progress');
                  }}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex items-center justify-between text-left"
                >
                  <div className="min-w-0">
                    <p className="text-body-md font-semibold truncate">{s.title}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      {s.sessionDate} · {Math.max(1, Math.round((s.durationSec || 0) / 60))} min
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-label-md font-semibold">{Math.round(s.totalVolumeKg)} kg</p>
                    {s.prsCount > 0 && (
                      <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                        {s.prsCount} PR{s.prsCount > 1 ? 's' : ''}
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </section>
          )}
        </main>
      )}

      {/* TAB 2: PLANS (Coach-assigned vs Personal separation) */}
      {tab === 'plans' && (
        <main className="px-page-margin flex flex-col gap-5">
          {coachWorkoutPlan && (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-title-md">Coach-Assigned Plan</h2>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center gap-1">
                  <Icon name="lock" className="text-[12px]" />
                  Coach Controlled
                </span>
              </div>
              <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-primary/40 dark:border-dark-primary/40 p-4 flex flex-col gap-3">
                <div>
                  <h3 className="font-headline text-headline-md">{coachWorkoutPlan.title}</h3>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {coachWorkoutPlan.days.length} days · {coachWorkoutPlan.weeksCount} weeks
                    {coachWorkoutPlan.goalTag ? ` · ${coachWorkoutPlan.goalTag}` : ''}
                  </p>
                </div>
                <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Your coach prescribes this plan. Start any day to record your actual reps and weights — your workout history stays intact even when your coach updates the plan.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {coachWorkoutPlan.days.map((d, idx) => (
                    <button
                      key={`${d.label}-${idx}`}
                      type="button"
                      onClick={() => handleOpenPlayerForPlan(coachWorkoutPlan, idx)}
                      className="min-h-[38px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm font-semibold"
                    >
                      Start {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">My Personal Plans</h2>
              <button
                type="button"
                onClick={handleOpenCreateSheet}
                className="min-h-[36px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
              >
                + New Plan
              </button>
            </div>

            {personalWorkoutPlans.length === 0 ? (
              <EmptyState
                icon="edit_note"
                title="No personal plans yet"
                description="Create your own split with AI or build every day manually."
                actionLabel="+ Create Workout Plan"
                onAction={handleOpenCreateSheet}
              />
            ) : (
              personalWorkoutPlans.map((plan) => {
                const isActive = plan.status === 'active';
                return (
                  <div
                    key={plan.id}
                    className={`rounded-xl bg-light-surface dark:bg-dark-surface border p-4 flex flex-col gap-3 ${
                      isActive
                        ? 'border-light-primary dark:border-dark-primary'
                        : 'border-light-border dark:border-dark-border'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-headline text-title-md truncate">{plan.title}</h3>
                          {isActive && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                          {plan.days.length} days · {plan.weeksCount} wks
                          {plan.goalTag ? ` · ${plan.goalTag}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenPlayerForPlan(plan, 0)}
                        className="min-h-[40px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold flex items-center gap-1"
                      >
                        <Icon name="play_arrow" className="text-[16px]" />
                        <span>Start</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openPlanBuilder(plan)}
                        className="min-h-[40px] px-3 rounded-md border border-light-border dark:border-dark-border text-label-sm font-semibold"
                      >
                        Edit
                      </button>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => handleActivatePersonalPlan(plan)}
                          className="min-h-[40px] px-3 rounded-md border border-light-border dark:border-dark-border text-label-sm font-semibold"
                        >
                          Set Active
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDuplicatePersonalPlan(plan)}
                        className="min-h-[40px] px-3 rounded-md border border-light-border dark:border-dark-border text-label-sm font-semibold"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingPlanId(plan.id)}
                        className="min-h-[40px] px-3 rounded-md border border-light-border dark:border-dark-border text-light-error dark:text-dark-error text-label-sm font-semibold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>
        </main>
      )}

      {/* TAB 3: PROGRESS & HISTORY */}
      {tab === 'progress' && (
        <main className="px-page-margin flex flex-col gap-5">
          {/* Top Summary Metrics */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Total Workouts
              </p>
              <p className="font-headline text-headline-lg tabular-nums mt-0.5">
                {analytics.totalWorkouts}
              </p>
            </div>
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                This Week
              </p>
              <p className="font-headline text-headline-lg tabular-nums mt-0.5">
                {analytics.thisWeekCount} / {targetWeeklyFreq}
              </p>
            </div>
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Consistency (4 wks)
              </p>
              <p className="font-headline text-headline-lg tabular-nums mt-0.5">
                {analytics.consistencyPct}%
              </p>
              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {analytics.activeWeeksCount} of 4 active weeks
              </p>
            </div>
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Tracked PRs
              </p>
              <p className="font-headline text-headline-lg tabular-nums mt-0.5">
                {analytics.personalRecords.length}
              </p>
              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Exercises with bests
              </p>
            </div>
          </div>

          {analytics.totalWorkouts === 0 ? (
            <EmptyState
              icon="trending_up"
              title="No completed workouts yet"
              description="Complete a workout to track your strength PRs, weekly frequency, and session history."
              actionLabel="Go to Today"
              onAction={() => setTab('today')}
            />
          ) : (
            <>
              {/* Personal Records */}
              {analytics.personalRecords.length > 0 && (
                <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2.5">
                  <h2 className="font-headline text-title-md">Personal Records (PRs)</h2>
                  <div className="flex flex-col divide-y divide-light-border dark:divide-dark-border">
                    {analytics.personalRecords.slice(0, 8).map((pr) => (
                      <div key={pr.name} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-body-md font-medium truncate">{pr.name}</p>
                          <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {pr.date}
                          </p>
                        </div>
                        <span className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums shrink-0">
                          {pr.weightKg > 0 ? `${pr.weightKg} kg × ${pr.reps}` : `${pr.reps} reps`}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Exercise-Wise History */}
              {analytics.exerciseNames.length > 0 && (
                <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-headline text-title-md">Exercise History</h2>
                  </div>
                  <select
                    value={selectedHistoryExercise}
                    onChange={(e) => setSelectedHistoryExercise(e.target.value)}
                    aria-label="Select exercise for history"
                    className="w-full min-h-[44px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-md"
                  >
                    {analytics.exerciseNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <div className="flex flex-col divide-y divide-light-border dark:divide-dark-border">
                    {(analytics.exerciseHistoryMap.get(selectedHistoryExercise) || []).map((entry) => (
                      <div key={`${entry.sessionId}-${entry.date}`} className="py-2.5 flex flex-col gap-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-label-md font-semibold tabular-nums">{entry.date}</span>
                          <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums">
                            Best:{' '}
                            {entry.bestWeightKg > 0
                              ? `${entry.bestWeightKg} kg × ${entry.bestReps}`
                              : `${entry.bestReps} reps`}
                          </span>
                        </div>
                        <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          {entry.setsSummary}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Workout History */}
              <section className="flex flex-col gap-2.5">
                <h2 className="font-headline text-title-md">Workout History</h2>
                {analytics.sortedSessions.map((s) => {
                  const isExpanded = expandedSessionId === s.id;
                  const completedSetsCount = s.exercises.reduce(
                    (sum, ex) => sum + ex.sets.filter((st) => st.completed).length,
                    0
                  );
                  return (
                    <div
                      key={s.id}
                      className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedSessionId(isExpanded ? null : s.id)}
                        className="w-full p-3.5 flex items-center justify-between gap-2 text-left min-h-[60px]"
                      >
                        <div className="min-w-0">
                          <p className="font-headline text-title-md truncate">{s.title}</p>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {s.sessionDate} · {Math.max(1, Math.round((s.durationSec || 0) / 60))} min ·{' '}
                            {completedSetsCount} sets
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right tabular-nums">
                            <p className="text-label-md font-semibold">{Math.round(s.totalVolumeKg)} kg</p>
                            {s.prsCount > 0 && (
                              <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                                {s.prsCount} PR{s.prsCount > 1 ? 's' : ''}
                              </p>
                            )}
                          </div>
                          <Icon name={isExpanded ? 'expand_less' : 'expand_more'} />
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-3.5 pb-3.5 pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2.5 bg-light-background/50 dark:bg-dark-background/50">
                          {s.exercises.map((ex, ei) => (
                            <div key={`${ex.name}-${ei}`} className="flex flex-col gap-1">
                              <p className="text-body-md font-semibold">{ex.name}</p>
                              <div className="flex flex-wrap gap-1.5">
                                {ex.sets.map((st, si) => (
                                  <span
                                    key={si}
                                    className={`text-[11px] px-2 py-1 rounded-sm tabular-nums ${
                                      st.completed
                                        ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text font-medium'
                                        : 'bg-light-surface dark:bg-dark-surface text-light-text-secondary dark:text-dark-text-secondary'
                                    }`}
                                  >
                                    S{st.setNumber}: {st.reps} reps
                                    {st.weightKg > 0 ? ` · ${st.weightKg} kg` : ''}
                                    {st.completed ? ' ✓' : ''}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                          {s.notes && (
                            <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary italic">
                              Notes: {s.notes}
                            </p>
                          )}
                          {s.trainerComment && (
                            <div className="rounded-md bg-light-primary/10 dark:bg-dark-primary/10 p-2.5 text-body-sm">
                              <span className="font-semibold">Coach feedback:</span> {s.trainerComment}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </>
          )}
        </main>
      )}

      {/* CREATE WORKOUT PLAN BOTTOM SHEET */}
      {createSheetOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[460px] rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-headline-md">
                {createMode === 'choice'
                  ? 'Create Workout Plan'
                  : createMode === 'ai'
                    ? 'AI Workout Planner'
                    : 'Manual Workout Plan'}
              </h2>
              <button
                type="button"
                onClick={() => setCreateSheetOpen(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-light-background dark:bg-dark-background flex items-center justify-center"
              >
                <Icon name="close" />
              </button>
            </div>

            {createMode === 'choice' && (
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => setCreateMode('ai')}
                  className="w-full p-4 rounded-xl border border-light-primary dark:border-dark-primary bg-light-primary/10 dark:bg-dark-primary/10 text-left flex items-start gap-3"
                >
                  <Icon
                    name="auto_awesome"
                    className="text-light-primary-text dark:text-dark-primary-text mt-0.5"
                  />
                  <div>
                    <p className="font-headline text-title-md">Generate with AI</p>
                    <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      Pick your goal, equipment, and workout days. Edit every exercise, set, and rep afterward.
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode('manual')}
                  className="w-full p-4 rounded-xl border border-light-border dark:border-dark-border bg-light-background dark:bg-dark-background text-left flex items-start gap-3"
                >
                  <Icon name="edit_note" className="mt-0.5" />
                  <div>
                    <p className="font-headline text-title-md">Build Manually</p>
                    <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      Create any split (Push/Pull/Legs, Chest/Back, or custom days) from scratch.
                    </p>
                  </div>
                </button>
              </div>
            )}

            {createMode === 'ai' && (
              <div className="flex flex-col gap-3.5">
                <div>
                  <label className="text-label-sm font-semibold block mb-1.5">Fitness goal</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {GOAL_CHOICES.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setAiGoal(g.id)}
                        className={`min-h-[40px] px-3 rounded-md border text-label-sm font-semibold ${
                          aiGoal === g.id
                            ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                            : 'bg-light-background dark:bg-dark-background border-light-border dark:border-dark-border'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-label-sm font-semibold block mb-1">Experience</label>
                    <select
                      value={aiExperience}
                      onChange={(e) => setAiExperience(e.target.value as WorkoutExperienceLevel)}
                      className="w-full min-h-[42px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                    >
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-label-sm font-semibold block mb-1">Days / week</label>
                    <select
                      value={aiDaysPerWeek}
                      onChange={(e) => setAiDaysPerWeek(Number(e.target.value))}
                      className="w-full min-h-[42px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm tabular-nums"
                    >
                      {[2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          {n} days / week
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-label-sm font-semibold block mb-1">Available equipment</label>
                  <select
                    value={aiEquipment}
                    onChange={(e) => setAiEquipment(e.target.value as EquipmentProfile)}
                    className="w-full min-h-[42px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                  >
                    <option value="full_gym">Full Gym</option>
                    <option value="home_dumbbells">Home Dumbbells</option>
                    <option value="bodyweight">Bodyweight Only</option>
                  </select>
                </div>

                <div>
                  <label className="text-label-sm font-semibold block mb-1">
                    Split or preferences (optional)
                  </label>
                  <input
                    type="text"
                    value={aiPreferenceText}
                    onChange={(e) => setAiPreferenceText(e.target.value)}
                    placeholder="e.g., Push Pull Legs, focus on shoulders, 45 min"
                    className="w-full min-h-[42px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                  />
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCreateMode('choice')}
                    className="min-h-[46px] px-4 rounded-md border border-light-border dark:border-dark-border text-label-md font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={aiGenerating}
                    onClick={handleGenerateAiPlan}
                    className="flex-1 min-h-[46px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline text-title-md disabled:opacity-60"
                  >
                    {aiGenerating ? 'Generating Plan...' : 'Generate Workout Plan'}
                  </button>
                </div>
              </div>
            )}

            {createMode === 'manual' && (
              <div className="flex flex-col gap-3.5">
                <div>
                  <label className="text-label-sm font-semibold block mb-1">Plan name</label>
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="e.g., Push Pull Legs"
                    className="w-full min-h-[44px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-md"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateMode('choice')}
                    className="min-h-[46px] px-4 rounded-md border border-light-border dark:border-dark-border text-label-md font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleStartManualPlan}
                    className="flex-1 min-h-[46px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline text-title-md"
                  >
                    Open Split Editor
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* EXERCISE LIBRARY DRAWER (No 3D/video controls) */}
      {libraryOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[460px] h-[85vh] rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-headline-md">Exercise Library ({filteredExercises.length})</h2>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                aria-label="Close library"
                className="w-9 h-9 rounded-full bg-light-background dark:bg-dark-background flex items-center justify-center"
              >
                <Icon name="close" />
              </button>
            </div>
            <input
              type="text"
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              placeholder="Search exercise, muscle, or equipment..."
              className="w-full min-h-[42px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-md"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={muscleFilter}
                onChange={(e) => setMuscleFilter(e.target.value)}
                aria-label="Filter by category"
                className="min-h-[36px] px-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm"
              >
                <option value="All">All Muscles</option>
                {ALL_EXERCISE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={equipmentFilter}
                onChange={(e) => setEquipmentFilter(e.target.value)}
                aria-label="Filter by equipment"
                className="min-h-[36px] px-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm"
              >
                {EQUIPMENT_GROUP_FILTERS.map((eq) => (
                  <option key={eq} value={eq}>
                    {eq === 'All' ? 'All Equipment' : eq}
                  </option>
                ))}
              </select>
              <select
                value={difficultyFilter}
                onChange={(e) => setDifficultyFilter(e.target.value as 'All' | ExerciseDifficulty)}
                aria-label="Filter by difficulty"
                className="min-h-[36px] px-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm"
              >
                {DIFFICULTY_FILTERS.map((df) => (
                  <option key={df} value={df}>
                    {df === 'All' ? 'All Levels' : df}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 overflow-y-auto flex flex-col gap-2">
              {filteredExercises.slice(0, 60).map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => {
                    setLibraryOpen(false);
                    setSelectedExercise(ex);
                    setCurrentView('client_exercise_detail');
                  }}
                  className="rounded-lg bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border p-3 flex items-center justify-between gap-2 text-left"
                >
                  <div className="min-w-0">
                    <p className="text-body-md font-semibold truncate">{ex.name}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {ex.category || ex.muscleGroup} · {ex.equipment} · {ex.difficulty}
                    </p>
                  </div>
                  <Icon name="chevron_right" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingPlanId)}
        title="Delete workout plan?"
        description="Your completed workout history will stay saved, and this plan template will be removed."
        confirmLabel="Delete Plan"
        tone="danger"
        onCancel={() => setDeletingPlanId(null)}
        onConfirm={handleConfirmDeletePersonalPlan}
      />

      <ClientBottomNav active="client_workout" />
    </div>
  );
};

// 2. Daily Workout Execution & Live Set Tracking
export const ClientWorkoutPlayerView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    activeWorkoutPlan,
    workoutPlans,
    selectedPlanDayIndex,
    workoutSessions,
    allExercises,
    clientLinks,
    setSelectedExercise,
    setCurrentView,
    showToast,
  } = useApp();

  const activeLink = clientLinks.find((l) => l.status === 'active');

  const targetPlan = useMemo(() => {
    if (firebaseUser) {
      try {
        const chosenId = localStorage.getItem(`calotrix_selected_workout_plan_${firebaseUser.uid}`);
        if (chosenId) {
          const hit = workoutPlans.find((p) => p.id === chosenId);
          if (hit) return hit;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return activeWorkoutPlan;
  }, [firebaseUser, workoutPlans, activeWorkoutPlan]);

  const dayDef =
    targetPlan?.days?.[selectedPlanDayIndex] || targetPlan?.days?.[0];
  const planExercises = dayDef?.exercises?.length ? dayDef.exercises : DEFAULT_DAY_EXERCISES;

  const buildFreshExLogs = (): SessionExerciseLog[] => {
    return planExercises.map((ex) => {
      const prevSession = workoutSessions.find((s) =>
        s.exercises.some((e) => e.name.toLowerCase() === ex.name.toLowerCase())
      );
      const prevEx = prevSession?.exercises.find(
        (e) => e.name.toLowerCase() === ex.name.toLowerCase()
      );
      const defaultReps = parseDefaultReps(ex.reps);
      return {
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        note: '',
        sets: Array.from({ length: Math.max(1, ex.sets) }, (_, i) => {
          const prevSet = prevEx?.sets?.[i];
          const initWeight = prevSet?.weightKg ?? ex.targetWeightKg ?? 0;
          const initReps = prevSet?.reps ?? defaultReps;
          return {
            setNumber: i + 1,
            previousLabel: prevSet
              ? `${prevSet.weightKg}kg × ${prevSet.reps}`
              : ex.targetWeightKg
                ? `Target ${ex.targetWeightKg}kg × ${ex.reps}`
                : `Target ${ex.reps}`,
            targetReps: ex.reps,
            ...(ex.targetWeightKg ? { targetWeightKg: ex.targetWeightKg } : {}),
            weightKg: initWeight,
            reps: initReps,
            completed: false,
          };
        }),
      };
    });
  };

  const sessionTitle = dayDef?.label || targetPlan?.title || 'Workout Session';
  const initialDraft = firebaseUser ? loadWorkoutDraft(firebaseUser.uid) : null;
  const draftMatchesThisSession = Boolean(
    initialDraft &&
      initialDraft.planId === (targetPlan?.id || '') &&
      initialDraft.title === sessionTitle
  );

  const [exLogs, setExLogs] = useState<SessionExerciseLog[]>(() =>
    draftMatchesThisSession && initialDraft ? initialDraft.exLogs : buildFreshExLogs()
  );
  const [elapsedSec, setElapsedSec] = useState(() =>
    draftMatchesThisSession && initialDraft ? initialDraft.elapsedSec : 0
  );
  const [sessionNotes, setSessionNotes] = useState('');
  const [restSec, setRestSec] = useState(0);
  const [restMuted, setRestMuted] = useState(() => Boolean(profile?.restTimerMuted));
  const [saving, setSaving] = useState(false);
  const [addExerciseModalOpen, setAddExerciseModalOpen] = useState(false);
  const [addExSearch, setAddExSearch] = useState('');
  const [customExName, setCustomExName] = useState('');
  const [swapTargetIdx, setSwapTargetIdx] = useState<number | null>(null);
  const [zeroSetsConfirmOpen, setZeroSetsConfirmOpen] = useState(false);

  const elapsedAnchorRef = useRef(
    Date.now() - (draftMatchesThisSession && initialDraft ? initialDraft.elapsedSec : 0) * 1000
  );
  const restEndsAtRef = useRef(0);
  const prevRestSecRef = useRef(0);
  const restSkippedRef = useRef(false);

  const startRest = (sec: number) => {
    restEndsAtRef.current = sec > 0 ? Date.now() + sec * 1000 : 0;
    setRestSec(Math.max(0, sec));
  };

  useEffect(() => {
    if (profile?.restTimerMuted !== undefined) {
      setRestMuted(Boolean(profile.restTimerMuted));
    }
  }, [profile?.restTimerMuted]);

  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      setElapsedSec(Math.max(0, Math.floor((now - elapsedAnchorRef.current) / 1000)));
      const end = restEndsAtRef.current;
      setRestSec(end > now ? Math.ceil((end - now) / 1000) : 0);
    };
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('calotrix:app-resume', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('calotrix:app-resume', tick);
    };
  }, []);

  useEffect(() => {
    const prev = prevRestSecRef.current;
    prevRestSecRef.current = restSec;
    if (prev > 0 && restSec === 0) {
      if (restSkippedRef.current) {
        restSkippedRef.current = false;
        return;
      }
      if (!restMuted) {
        playRestCompleteSoundAndVibrate();
      }
      showToast('Rest complete — next set!', 'info');
    }
  }, [restSec, restMuted, showToast]);

  // Auto-save workout draft continuously so users never lose progress
  useEffect(() => {
    if (!firebaseUser) return;
    saveWorkoutDraft(firebaseUser.uid, {
      planId: targetPlan?.id || '',
      title: sessionTitle,
      exIndex: 0,
      elapsedSec,
      exLogs,
      savedAt: Date.now(),
    });
  }, [firebaseUser, exLogs, elapsedSec, targetPlan?.id, sessionTitle]);

  useEffect(() => {
    const handleOnline = async () => {
      if (!firebaseUser) return;
      const synced = await flushPendingWorkouts(firebaseUser.uid, saveWorkoutSession);
      if (synced > 0) {
        showToast(`Synced ${synced} offline workout session(s)`, 'success');
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [firebaseUser, showToast]);

  const progressMetrics = useMemo(() => {
    let totalSets = 0;
    let completedSets = 0;
    let totalVolumeKg = 0;
    for (const ex of exLogs) {
      for (const st of ex.sets) {
        totalSets += 1;
        if (st.completed) {
          completedSets += 1;
          totalVolumeKg += (Number(st.weightKg) || 0) * (Number(st.reps) || 0);
        }
      }
    }
    const pct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;
    return { totalSets, completedSets, totalVolumeKg: Math.round(totalVolumeKg), pct };
  }, [exLogs]);

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  const updateSetField = (
    exIdx: number,
    setIdx: number,
    field: 'weightKg' | 'reps',
    value: number
  ) => {
    setExLogs((prev) =>
      prev.map((ex, ei) =>
        ei === exIdx
          ? {
              ...ex,
              sets: ex.sets.map((st, si) =>
                si === setIdx ? { ...st, [field]: Math.max(0, value) } : st
              ),
            }
          : ex
      )
    );
  };

  const toggleSetCompleted = (exIdx: number, setIdx: number) => {
    const planMatch = planExercises[exIdx] || planExercises.find((p) => p.name === exLogs[exIdx]?.name);
    const defaultRest = planMatch?.restSec || 90;
    setExLogs((prev) =>
      prev.map((ex, ei) => {
        if (ei !== exIdx) return ex;
        const wasDone = ex.sets[setIdx]?.completed;
        if (!wasDone) {
          restSkippedRef.current = false;
          startRest(defaultRest);
          void hapticImpact('medium');
        }
        return {
          ...ex,
          sets: ex.sets.map((st, si) =>
            si === setIdx ? { ...st, completed: !st.completed } : st
          ),
        };
      })
    );
  };

  const handleAddSet = (exIdx: number) => {
    setExLogs((prev) =>
      prev.map((ex, ei) => {
        if (ei !== exIdx) return ex;
        const last = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            {
              setNumber: ex.sets.length + 1,
              previousLabel: last?.previousLabel || 'Extra set',
              ...(last?.targetReps ? { targetReps: last.targetReps } : {}),
              ...(last?.targetWeightKg ? { targetWeightKg: last.targetWeightKg } : {}),
              weightKg: last?.weightKg ?? 0,
              reps: last?.reps ?? 10,
              completed: false,
            },
          ],
        };
      })
    );
  };

  const handleRemoveSet = (exIdx: number, setIdx: number) => {
    setExLogs((prev) =>
      prev.map((ex, ei) => {
        if (ei !== exIdx || ex.sets.length <= 1) return ex;
        const filtered = ex.sets
          .filter((_, si) => si !== setIdx)
          .map((st, idx) => ({ ...st, setNumber: idx + 1 }));
        return { ...ex, sets: filtered };
      })
    );
  };

  const handleToggleRestMute = () => {
    const next = !restMuted;
    setRestMuted(next);
    if (firebaseUser) {
      updateUserProfile(firebaseUser.uid, { restTimerMuted: next }).catch(() => {});
    }
    showToast(next ? 'Rest timer alerts muted' : 'Rest timer sound & vibration on', 'info');
  };

  const commitFinishSession = async () => {
    if (!firebaseUser) return;
    setSaving(true);
    let totalVolumeKg = 0;
    let prsCount = 0;

    exLogs.forEach((ex) => {
      let bestSessionWeight = 0;
      let bestSessionReps = 0;
      ex.sets.forEach((st) => {
        if (st.completed) {
          totalVolumeKg += (Number(st.weightKg) || 0) * (Number(st.reps) || 0);
          if (
            st.weightKg > bestSessionWeight ||
            (st.weightKg === bestSessionWeight && st.reps > bestSessionReps)
          ) {
            bestSessionWeight = st.weightKg;
            bestSessionReps = st.reps;
          }
        }
      });

      if (bestSessionWeight > 0 || bestSessionReps > 0) {
        const histBestWt = workoutSessions.reduce((max, s) => {
          const found = s.exercises.find((e) => e.name.toLowerCase() === ex.name.toLowerCase());
          const m = found
            ? Math.max(...found.sets.map((st) => (st.completed ? st.weightKg : 0)), 0)
            : 0;
          return Math.max(max, m);
        }, 0);
        if (bestSessionWeight > histBestWt && bestSessionWeight > 0) {
          prsCount += 1;
        }
      }
    });

    const payload = {
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareWorkouts),
      planId: targetPlan?.id || '',
      title: sessionTitle,
      sessionDate: todayDateIso(profile?.timezone),
      durationSec: Math.max(10, elapsedSec),
      totalVolumeKg: Math.round(totalVolumeKg),
      prsCount,
      exercises: exLogs,
      notes: sessionNotes.trim() || undefined,
    };

    try {
      await saveWorkoutSession(payload);
      clearWorkoutDraft(firebaseUser.uid);
      showToast(
        prsCount > 0 ? `Workout saved with ${prsCount} new PR${prsCount > 1 ? 's' : ''}!` : 'Workout saved to history!',
        'success'
      );
      setCurrentView('client_workout');
    } catch {
      enqueuePendingWorkout(firebaseUser.uid, payload);
      clearWorkoutDraft(firebaseUser.uid);
      showToast('Saved offline — will sync automatically when reconnected.', 'info');
      setCurrentView('client_workout');
    } finally {
      setSaving(false);
    }
  };

  const handleFinishClick = () => {
    if (progressMetrics.completedSets === 0) {
      setZeroSetsConfirmOpen(true);
      return;
    }
    void commitFinishSession();
  };

  const quickLibMatches = useMemo(
    () => searchAndFilterExercises(allExercises, { query: addExSearch }).slice(0, 25),
    [allExercises, addExSearch]
  );

  const swapAlternatives = useMemo(() => {
    if (swapTargetIdx === null || !exLogs[swapTargetIdx]) return [];
    return findExerciseSubstitutions({
      targetExercise: {
        name: exLogs[swapTargetIdx].name,
        muscleGroup: exLogs[swapTargetIdx].muscleGroup || 'Full Body',
        sets: exLogs[swapTargetIdx].sets.length,
        reps: exLogs[swapTargetIdx].sets[0]?.targetReps || '10-12',
        restSec: 90,
      },
      equipmentProfile: profile?.equipmentProfile || 'full_gym',
      limit: 5,
    });
  }, [swapTargetIdx, exLogs, profile?.equipmentProfile]);

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background pb-28 flex flex-col">
      {/* Top sticky workout progress header */}
      <header className="sticky top-0 z-30 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur border-b border-light-border dark:border-dark-border px-page-margin py-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCurrentView('client_workout')}
            aria-label="Back to workout overview"
            className="w-10 h-10 rounded-full bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
          >
            <Icon name="arrow_back" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="font-headline text-title-md truncate">{sessionTitle}</h1>
            <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              {mins}:{secs} elapsed · Auto-saved
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleFinishClick}
            className="min-h-[40px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold shrink-0 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Finish Workout'}
          </button>
        </div>

        {/* Completion Progress Bar */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
            <span>
              {progressMetrics.completedSets} / {progressMetrics.totalSets} sets completed ({progressMetrics.pct}%)
            </span>
            <span className="text-light-text-secondary dark:text-dark-text-secondary">
              {progressMetrics.totalVolumeKg} kg volume
            </span>
          </div>
          <div className="h-2 rounded-full bg-light-background dark:bg-dark-background overflow-hidden">
            <div
              className="h-full bg-light-primary dark:bg-dark-primary transition-all duration-300"
              style={{ width: `${progressMetrics.pct}%` }}
            />
          </div>
        </div>

        {/* Rest timer bar when active */}
        {restSec > 0 && (
          <div className="rounded-md bg-light-primary/15 dark:bg-dark-primary/15 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums">
              Rest: {Math.floor(restSec / 60)}:{String(restSec % 60).padStart(2, '0')}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleRestMute}
                aria-label={restMuted ? 'Unmute rest timer' : 'Mute rest timer'}
                className="min-h-[32px] px-2 rounded border border-light-border dark:border-dark-border text-[11px] font-semibold"
              >
                {restMuted ? 'Muted' : 'Sound On'}
              </button>
              <button
                type="button"
                onClick={() => startRest(restSec + 30)}
                className="min-h-[32px] px-2.5 rounded border border-light-border dark:border-dark-border text-[11px] font-semibold"
              >
                +30s
              </button>
              <button
                type="button"
                onClick={() => {
                  restSkippedRef.current = true;
                  startRest(0);
                }}
                className="min-h-[32px] px-2.5 rounded bg-light-surface dark:bg-dark-surface text-[11px] font-semibold"
              >
                Skip
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="px-page-margin pt-4 flex flex-col gap-3.5">
        {exLogs.map((ex, ei) => {
          const planEx =
            planExercises[ei] ||
            planExercises.find((p) => p.name.toLowerCase() === ex.name.toLowerCase());
          const doneCount = ex.sets.filter((s) => s.completed).length;
          const allDone = doneCount === ex.sets.length && ex.sets.length > 0;
          const libMatch = allExercises.find(
            (e) =>
              (planEx?.exerciseId && e.id === planEx.exerciseId) ||
              e.name.toLowerCase() === ex.name.toLowerCase()
          );

          return (
            <section
              key={`${ex.name}-${ei}`}
              className={`rounded-xl bg-light-surface dark:bg-dark-surface border p-3.5 flex flex-col gap-2.5 transition ${
                allDone
                  ? 'border-light-primary/60 dark:border-dark-primary/60'
                  : 'border-light-border dark:border-dark-border'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-headline text-title-md truncate">{ex.name}</h2>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0 ${
                        allDone
                          ? 'bg-light-primary/20 dark:bg-dark-primary/20 text-light-primary-text dark:text-dark-primary-text'
                          : 'bg-light-background dark:bg-dark-background text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      {doneCount}/{ex.sets.length} sets
                    </span>
                  </div>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums mt-0.5">
                    Target: {planEx ? `${planEx.sets} sets × ${planEx.reps}` : `${ex.sets.length} sets`}
                    {planEx?.targetWeightKg ? ` · ${planEx.targetWeightKg} kg` : ''}
                    {planEx?.restSec ? ` · ${planEx.restSec}s rest` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSwapTargetIdx(ei)}
                    aria-label={`Swap ${ex.name}`}
                    className="min-h-[34px] px-2 rounded border border-light-border dark:border-dark-border text-[11px] font-semibold"
                  >
                    Swap
                  </button>
                  {libMatch && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedExercise(libMatch);
                        setCurrentView('client_exercise_detail');
                      }}
                      aria-label={`Exercise guide for ${ex.name}`}
                      className="min-h-[34px] px-2 rounded border border-light-border dark:border-dark-border text-[11px] font-semibold"
                    >
                      Guide
                    </button>
                  )}
                </div>
              </div>

              {/* Set column header */}
              <div className="grid grid-cols-[32px_1fr_76px_68px_44px_30px] gap-1.5 items-center text-[11px] font-semibold text-light-text-secondary dark:text-dark-text-secondary px-1">
                <span>Set</span>
                <span>Target / Prev</span>
                <span className="text-center">Kg</span>
                <span className="text-center">Reps</span>
                <span className="text-center">Done</span>
                <span />
              </div>

              {/* Set rows */}
              <div className="flex flex-col gap-1.5">
                {ex.sets.map((st, si) => (
                  <div
                    key={si}
                    className={`grid grid-cols-[32px_1fr_76px_68px_44px_30px] gap-1.5 items-center rounded-md px-1 py-1 transition ${
                      st.completed
                        ? 'bg-light-primary/10 dark:bg-dark-primary/10'
                        : 'bg-light-background/70 dark:bg-dark-background/70'
                    }`}
                  >
                    <span className="text-label-md font-semibold text-center tabular-nums">
                      {st.setNumber}
                    </span>
                    <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary truncate tabular-nums">
                      {st.previousLabel || (st.targetReps ? `Target ${st.targetReps}` : '—')}
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      min="0"
                      aria-label={`Set ${st.setNumber} weight kg`}
                      value={st.weightKg === 0 ? '' : st.weightKg}
                      placeholder="0"
                      onChange={(e) =>
                        updateSetField(ei, si, 'weightKg', Number(e.target.value) || 0)
                      }
                      className="w-full min-h-[42px] px-2 rounded border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface text-center text-body-md font-semibold tabular-nums"
                    />
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      aria-label={`Set ${st.setNumber} reps`}
                      value={st.reps === 0 ? '' : st.reps}
                      placeholder="0"
                      onChange={(e) =>
                        updateSetField(ei, si, 'reps', Math.round(Number(e.target.value) || 0))
                      }
                      className="w-full min-h-[42px] px-2 rounded border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface text-center text-body-md font-semibold tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => toggleSetCompleted(ei, si)}
                      aria-label={`Mark set ${st.setNumber} completed`}
                      className={`w-11 h-11 rounded-md flex items-center justify-center transition ${
                        st.completed
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      <Icon name="check" />
                    </button>
                    <button
                      type="button"
                      disabled={ex.sets.length <= 1}
                      onClick={() => handleRemoveSet(ei, si)}
                      aria-label={`Remove set ${st.setNumber}`}
                      className="h-11 flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary disabled:opacity-25"
                    >
                      <Icon name="close" className="text-[16px]" />
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => handleAddSet(ei)}
                className="min-h-[38px] rounded-md border border-dashed border-light-border dark:border-dark-border text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary"
              >
                + Add Set
              </button>
            </section>
          );
        })}

        <button
          type="button"
          onClick={() => setAddExerciseModalOpen(true)}
          className="w-full min-h-[44px] rounded-md border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface text-label-md font-semibold"
        >
          + Add Exercise to Session
        </button>

        <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
          <label className="text-label-sm font-semibold block mb-1">Session notes (optional)</label>
          <textarea
            rows={2}
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder="How did the workout feel? Any weight PRs or adjustments..."
            className="w-full px-3 py-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
          />
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleFinishClick}
          className="w-full min-h-[50px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline text-title-md disabled:opacity-60"
        >
          {saving ? 'Saving Session...' : `Finish Workout (${progressMetrics.completedSets}/${progressMetrics.totalSets} sets)`}
        </button>
      </main>

      {/* Mid-workout Swap Sheet */}
      {swapTargetIdx !== null && exLogs[swapTargetIdx] && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[440px] rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">
                Swap {exLogs[swapTargetIdx].name}
              </h2>
              <button
                type="button"
                onClick={() => setSwapTargetIdx(null)}
                className="w-9 h-9 rounded-full bg-light-background dark:bg-dark-background flex items-center justify-center"
              >
                <Icon name="close" />
              </button>
            </div>
            <p className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary">
              Replaces this exercise in today&apos;s session only (your plan template stays untouched).
            </p>
            <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto">
              {swapAlternatives.map((alt) => (
                <button
                  key={alt.exercise.id}
                  type="button"
                  onClick={() => {
                    setExLogs((prev) =>
                      prev.map((item, idx) =>
                        idx === swapTargetIdx
                          ? { ...item, name: alt.exercise.name, muscleGroup: alt.exercise.muscleGroup }
                          : item
                      )
                    );
                    setSwapTargetIdx(null);
                    showToast(`Swapped to ${alt.exercise.name} for this session`, 'info');
                  }}
                  className="p-3 rounded-lg bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-left"
                >
                  <p className="font-semibold text-body-md">{alt.exercise.name}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {alt.exercise.equipment} · {alt.reason}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mid-workout Add Exercise Sheet */}
      {addExerciseModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[440px] rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3 max-h-[80vh]">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">Add Exercise</h2>
              <button
                type="button"
                onClick={() => setAddExerciseModalOpen(false)}
                className="w-9 h-9 rounded-full bg-light-background dark:bg-dark-background flex items-center justify-center"
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={customExName}
                onChange={(e) => setCustomExName(e.target.value)}
                placeholder="Type custom exercise name..."
                className="flex-1 min-h-[40px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
              />
              <button
                type="button"
                disabled={!customExName.trim()}
                onClick={() => {
                  const name = customExName.trim();
                  if (!name) return;
                  setExLogs((prev) => [
                    ...prev,
                    {
                      name,
                      muscleGroup: 'Full Body',
                      sets: [
                        { setNumber: 1, weightKg: 0, reps: 10, completed: false },
                        { setNumber: 2, weightKg: 0, reps: 10, completed: false },
                        { setNumber: 3, weightKg: 0, reps: 10, completed: false },
                      ],
                    },
                  ]);
                  setCustomExName('');
                  setAddExerciseModalOpen(false);
                }}
                className="min-h-[40px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-40"
              >
                Add
              </button>
            </div>
            <input
              type="text"
              value={addExSearch}
              onChange={(e) => setAddExSearch(e.target.value)}
              placeholder="Or search exercise library..."
              className="w-full min-h-[40px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
            />
            <div className="flex-1 overflow-y-auto flex flex-col gap-1.5">
              {quickLibMatches.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => {
                    setExLogs((prev) => [
                      ...prev,
                      {
                        name: ex.name,
                        muscleGroup: ex.muscleGroup,
                        sets: [
                          { setNumber: 1, weightKg: 0, reps: 10, completed: false },
                          { setNumber: 2, weightKg: 0, reps: 10, completed: false },
                          { setNumber: 3, weightKg: 0, reps: 10, completed: false },
                        ],
                      },
                    ]);
                    setAddExerciseModalOpen(false);
                  }}
                  className="p-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-left flex items-center justify-between"
                >
                  <div>
                    <p className="text-body-sm font-semibold">{ex.name}</p>
                    <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                      {ex.muscleGroup} · {ex.equipment}
                    </p>
                  </div>
                  <Icon name="add" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={zeroSetsConfirmOpen}
        title="No sets marked completed"
        description="Tap the check mark on completed sets before finishing, or save this workout as-is?"
        confirmLabel="Save Anyway"
        onCancel={() => setZeroSetsConfirmOpen(false)}
        onConfirm={() => {
          setZeroSetsConfirmOpen(false);
          void commitFinishSession();
        }}
      />
    </div>
  );
};

// 3. Exercise Guide (Muscle Diagram + Text Form Cues — Video Removed for V1)
export const ClientExerciseDetailView: React.FC = () => {
  const {
    firebaseUser,
    selectedExercise,
    setSelectedExercise,
    personalWorkoutPlans,
    activePersonalWorkoutPlan,
    selectedPlanDayIndex,
    allExercises,
    setCurrentView,
    showToast,
  } = useApp();
  const ex = selectedExercise || allExercises[0];

  const [targetDayIdx, setTargetDayIdx] = useState<number>(selectedPlanDayIndex || 0);

  useEffect(() => {
    if (activePersonalWorkoutPlan?.days?.length) {
      setTargetDayIdx(Math.min(selectedPlanDayIndex || 0, activePersonalWorkoutPlan.days.length - 1));
    }
  }, [activePersonalWorkoutPlan?.days?.length, selectedPlanDayIndex]);

  const alternativeExercises = useMemo(() => {
    const ids = ex.alternatives || [];
    if (ids.length === 0) return [];
    const byId = new Map(allExercises.map((item) => [item.id, item]));
    return ids.map((id) => byId.get(id)).filter((item): item is ExerciseDef => Boolean(item));
  }, [ex.alternatives, allExercises]);

  const editablePlan =
    personalWorkoutPlans.find((p) => p.status === 'active') || personalWorkoutPlans[0] || null;
  const canModifyPersonalPlan = Boolean(
    firebaseUser && editablePlan && editablePlan.ownerId === firebaseUser.uid && editablePlan.days.length > 0
  );

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCurrentView('client_workout')}
          aria-label="Back"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">Exercise Guide</h1>
        <div className="w-11" />
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col items-center justify-center gap-3">
          <MuscleActivationMap
            primaryMuscle={ex.primaryMuscle}
            muscleGroup={ex.category || ex.muscleGroup}
            targetMuscles={ex.targetMuscles}
            secondaryMuscleList={ex.secondaryMuscleList}
            secondaryMusclesText={ex.secondaryMuscles}
          />

          <div className="w-full pt-2.5 border-t border-light-border dark:border-dark-border text-left flex flex-col gap-1">
            <p className="font-headline text-headline-lg">{ex.name}</p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              {[
                ex.category || ex.muscleGroup,
                ex.equipment,
                ex.difficulty,
                ex.movementPattern ? ex.movementPattern.replace(/_/g, ' ') : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {ex.aliases && ex.aliases.length > 0 && (
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Also known as: {ex.aliases.join(', ')}
              </p>
            )}
          </div>
        </div>

        {ex.startingPosition && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-1.5">
            <h2 className="font-headline text-title-md">Starting position</h2>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              {ex.startingPosition}
            </p>
          </section>
        )}

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md">Form instructions</h2>
          <ol className="flex flex-col gap-2">
            {ex.instructions.map((step, i) => (
              <li key={i} className="text-body-md flex gap-2.5">
                <span className="font-headline text-light-primary-text dark:text-dark-primary-text tabular-nums">
                  {i + 1}.
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </section>

        {ex.commonMistakes && ex.commonMistakes.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
            <h2 className="font-headline text-title-md">Common mistakes</h2>
            <ul className="flex flex-col gap-1.5">
              {ex.commonMistakes.map((m, i) => (
                <li key={i} className="text-body-sm text-light-text-secondary dark:text-dark-text-secondary flex gap-2">
                  <span>•</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {alternativeExercises.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
            <h2 className="font-headline text-title-md">Alternatives</h2>
            <div className="flex flex-wrap gap-2">
              {alternativeExercises.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => setSelectedExercise(alt)}
                  className="min-h-[36px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm font-semibold"
                >
                  {alt.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {canModifyPersonalPlan && editablePlan && (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center gap-2">
            <select
              value={targetDayIdx}
              onChange={(e) => setTargetDayIdx(Number(e.target.value))}
              aria-label="Target personal plan day"
              className="flex-1 min-h-[42px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
            >
              {editablePlan.days.map((d, idx) => (
                <option key={idx} value={idx}>
                  {d.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={async () => {
                const updatedDays = editablePlan.days.map((d, idx) =>
                  idx === targetDayIdx
                    ? {
                        ...d,
                        exercises: [
                          ...d.exercises,
                          {
                            exerciseId: ex.id,
                            name: ex.name,
                            muscleGroup: ex.muscleGroup,
                            category: ex.category,
                            sets: 3,
                            reps: '10-12',
                            restSec: 90,
                          },
                        ],
                      }
                    : d
                );
                await saveWorkoutPlan({ ...editablePlan, days: updatedDays }, editablePlan.id);
                showToast(`Added ${ex.name} to ${editablePlan.days[targetDayIdx]?.label}`, 'success');
              }}
              className="min-h-[42px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
            >
              + Add to Plan
            </button>
          </div>
        )}
      </main>
    </div>
  );
};

// 4. Individual Flexible Workout Plan Builder (No Video Controls)
export const ClientPlanBuilderView: React.FC = () => {
  const {
    firebaseUser,
    personalWorkoutPlans,
    allExercises,
    editingWorkoutPlan,
    setEditingWorkoutPlan,
    setCurrentView,
    showToast,
  } = useApp();

  const existingPlanId = editingWorkoutPlan?.id || undefined;
  const [title, setTitle] = useState(editingWorkoutPlan?.title || 'My Workout Plan');
  const [goalTag, setGoalTag] = useState(editingWorkoutPlan?.goalTag || 'Muscle gain');
  const [weeksCount, setWeeksCount] = useState(editingWorkoutPlan?.weeksCount || 4);
  const [days, setDays] = useState<WorkoutPlanDay[]>(() =>
    editingWorkoutPlan?.days?.length
      ? stripVideoFieldsFromDays(editingWorkoutPlan.days)
      : [
          {
            dayIndex: 0,
            label: 'Day 1 · Push',
            focus: 'Chest & Shoulders',
            durationMin: 45,
            exercises: [...DEFAULT_DAY_EXERCISES],
          },
        ]
  );
  const [activeDayIdx, setActiveDayIdx] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [equipmentFilter, setEquipmentFilter] = useState('All');
  const [customExOpen, setCustomExOpen] = useState(false);
  const [customExName, setCustomExName] = useState('');
  const [customExMuscle, setCustomExMuscle] = useState('Chest');
  const [saving, setSaving] = useState(false);

  const safeDayIdx = Math.min(activeDayIdx, Math.max(0, days.length - 1));
  const currentDay = days[safeDayIdx];

  const filteredCatalog = useMemo(
    () =>
      searchAndFilterExercises(allExercises, {
        query: libSearch,
        category: muscleFilter,
        equipmentGroup: equipmentFilter,
      }),
    [allExercises, libSearch, muscleFilter, equipmentFilter]
  );

  const updateCurrentDay = (updater: (d: WorkoutPlanDay) => WorkoutPlanDay) => {
    setDays((prev) => prev.map((d, idx) => (idx === safeDayIdx ? updater(d) : d)));
  };

  const handleAddDay = () => {
    const nextIdx = days.length;
    setDays((prev) => [
      ...prev,
      {
        dayIndex: nextIdx,
        label: `Day ${nextIdx + 1}`,
        focus: 'Custom Split',
        durationMin: 45,
        exercises: [],
      },
    ]);
    setActiveDayIdx(nextIdx);
  };

  const handleDuplicateDay = (idx: number) => {
    const src = days[idx];
    if (!src) return;
    const copy: WorkoutPlanDay = {
      ...src,
      dayIndex: days.length,
      label: `${src.label} (Copy)`,
      exercises: src.exercises.map((e) => ({ ...e })),
    };
    const next = [...days, copy].map((d, i) => ({ ...d, dayIndex: i }));
    setDays(next);
    setActiveDayIdx(next.length - 1);
    showToast(`Duplicated "${src.label}"`, 'info');
  };

  const handleDeleteDay = (idx: number) => {
    if (days.length <= 1) {
      showToast('A workout plan needs at least 1 day.', 'info');
      return;
    }
    const next = days.filter((_, i) => i !== idx).map((d, i) => ({ ...d, dayIndex: i }));
    setDays(next);
    setActiveDayIdx(Math.max(0, Math.min(safeDayIdx, next.length - 1)));
  };

  const handleMoveExercise = (exIdx: number, direction: -1 | 1) => {
    if (!currentDay) return;
    const targetIdx = exIdx + direction;
    if (targetIdx < 0 || targetIdx >= currentDay.exercises.length) return;
    updateCurrentDay((d) => {
      const copy = [...d.exercises];
      const [moved] = copy.splice(exIdx, 1);
      copy.splice(targetIdx, 0, moved);
      return { ...d, exercises: copy };
    });
  };

  const handleAddFromCatalog = (ex: ExerciseDef) => {
    updateCurrentDay((d) => ({
      ...d,
      exercises: [
        ...d.exercises,
        {
          exerciseId: ex.id,
          name: ex.name,
          muscleGroup: ex.muscleGroup,
          category: ex.category,
          sets: 3,
          reps: '10-12',
          restSec: 90,
        },
      ],
    }));
    setPickerOpen(false);
    showToast(`Added ${ex.name}`, 'success');
  };

  const handleAddCustomExercise = () => {
    const trimmed = customExName.trim();
    if (!trimmed) return;
    updateCurrentDay((d) => ({
      ...d,
      exercises: [
        ...d.exercises,
        {
          name: trimmed,
          muscleGroup: customExMuscle,
          sets: 3,
          reps: '10-12',
          restSec: 90,
        },
      ],
    }));
    setCustomExName('');
    setCustomExOpen(false);
    showToast(`Added ${trimmed}`, 'success');
  };

  const handleSave = async () => {
    if (!firebaseUser) return;
    setSaving(true);
    try {
      const cleanDays = stripVideoFieldsFromDays(days);
      // Only deactivate other personal plans (never touch trainer-assigned plans)
      for (const p of personalWorkoutPlans) {
        if (p.id !== existingPlanId && p.status === 'active') {
          await saveWorkoutPlan({ ...p, status: 'draft' }, p.id);
        }
      }
      await saveWorkoutPlan(
        {
          ownerId: firebaseUser.uid,
          title: title.trim() || 'My Workout Plan',
          goalTag: goalTag.trim() || 'General fitness',
          level: editingWorkoutPlan?.level || 'Intermediate',
          weeksCount: Math.max(1, Math.min(52, weeksCount)),
          folder: editingWorkoutPlan?.folder || 'Personal Plans',
          isTemplate: false,
          status: 'active',
          days: cleanDays,
        },
        existingPlanId
      );
      setEditingWorkoutPlan(null);
      showToast('Workout plan saved!', 'success');
      setCurrentView('client_workout');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save workout plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background pb-24 flex flex-col">
      <header className="sticky top-0 z-20 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur border-b border-light-border dark:border-dark-border px-page-margin py-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setEditingWorkoutPlan(null);
            setCurrentView('client_workout');
          }}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">
          {existingPlanId ? 'Edit Workout Plan' : 'New Workout Plan'}
        </h1>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </header>

      <main className="px-page-margin pt-4 flex flex-col gap-4">
        {/* Plan Metadata */}
        <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-3">
          <div>
            <label className="text-label-sm font-semibold block mb-1">Plan Name</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Push Pull Legs"
              className="w-full min-h-[42px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-md font-semibold"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-label-sm font-semibold block mb-1">Goal</label>
              <input
                type="text"
                value={goalTag}
                onChange={(e) => setGoalTag(e.target.value)}
                placeholder="Muscle gain, Strength..."
                className="w-full min-h-[40px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
              />
            </div>
            <div>
              <label className="text-label-sm font-semibold block mb-1">Weeks</label>
              <input
                type="number"
                min={1}
                max={24}
                value={weeksCount}
                onChange={(e) => setWeeksCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
                className="w-full min-h-[40px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm tabular-nums"
              />
            </div>
          </div>
        </section>

        {/* Workout Days Pills */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {days.map((d, idx) => (
              <button
                key={`${idx}-${d.label}`}
                type="button"
                onClick={() => setActiveDayIdx(idx)}
                className={`min-h-[38px] px-3 rounded-md text-label-sm font-semibold whitespace-nowrap border ${
                  idx === safeDayIdx
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                }`}
              >
                {d.label}
              </button>
            ))}
            <button
              type="button"
              onClick={handleAddDay}
              className="min-h-[38px] px-3 rounded-md border border-dashed border-light-border dark:border-dark-border text-label-sm font-semibold whitespace-nowrap"
            >
              + Add Day
            </button>
          </div>

          {currentDay && (
            <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-light-text-secondary dark:text-dark-text-secondary block mb-1">
                    Day Name (Push, Pull, Legs...)
                  </label>
                  <input
                    type="text"
                    value={currentDay.label}
                    onChange={(e) =>
                      updateCurrentDay((d) => ({ ...d, label: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-light-text-secondary dark:text-dark-text-secondary block mb-1">
                    Focus
                  </label>
                  <input
                    type="text"
                    value={currentDay.focus}
                    onChange={(e) =>
                      updateCurrentDay((d) => ({ ...d, focus: e.target.value }))
                    }
                    placeholder="Chest & Triceps..."
                    className="w-full min-h-[40px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDuplicateDay(safeDayIdx)}
                  className="min-h-[36px] px-3 rounded-md border border-light-border dark:border-dark-border text-label-sm font-semibold"
                >
                  Duplicate Day
                </button>
                <button
                  type="button"
                  disabled={days.length <= 1}
                  onClick={() => handleDeleteDay(safeDayIdx)}
                  className="min-h-[36px] px-3 rounded-md border border-light-border dark:border-dark-border text-light-error dark:text-dark-error text-label-sm font-semibold disabled:opacity-40"
                >
                  Delete Day
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Exercises List for Active Day */}
        {currentDay && (
          <section className="flex flex-col gap-2.5">
            {currentDay.exercises.map((ex, ei) => (
              <div
                key={`${ei}-${ex.exerciseId || ex.name}`}
                className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label={`Exercise ${ei + 1} name`}
                    value={ex.name}
                    onChange={(e) =>
                      updateCurrentDay((d) => ({
                        ...d,
                        exercises: d.exercises.map((item, idx) =>
                          idx === ei ? { ...item, name: e.target.value } : item
                        ),
                      }))
                    }
                    className="flex-1 min-h-[38px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-md font-semibold"
                  />
                  <button
                    type="button"
                    disabled={ei === 0}
                    onClick={() => handleMoveExercise(ei, -1)}
                    aria-label="Move exercise up"
                    className="w-9 h-9 rounded-md border border-light-border dark:border-dark-border flex items-center justify-center disabled:opacity-30"
                  >
                    <Icon name="arrow_upward" className="text-[16px]" />
                  </button>
                  <button
                    type="button"
                    disabled={ei === currentDay.exercises.length - 1}
                    onClick={() => handleMoveExercise(ei, 1)}
                    aria-label="Move exercise down"
                    className="w-9 h-9 rounded-md border border-light-border dark:border-dark-border flex items-center justify-center disabled:opacity-30"
                  >
                    <Icon name="arrow_downward" className="text-[16px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentDay((d) => ({
                        ...d,
                        exercises: d.exercises.filter((_, idx) => idx !== ei),
                      }))
                    }
                    aria-label="Remove exercise"
                    className="w-9 h-9 rounded-md border border-light-border dark:border-dark-border text-light-error dark:text-dark-error flex items-center justify-center"
                  >
                    <Icon name="close" className="text-[16px]" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <div>
                    <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary block mb-0.5">
                      Sets
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={ex.sets}
                      onChange={(e) =>
                        updateCurrentDay((d) => ({
                          ...d,
                          exercises: d.exercises.map((item, idx) =>
                            idx === ei
                              ? { ...item, sets: Math.max(1, Math.min(10, Number(e.target.value) || 1)) }
                              : item
                          ),
                        }))
                      }
                      className="w-full min-h-[38px] px-2 rounded bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-center text-body-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary block mb-0.5">
                      Reps
                    </label>
                    <input
                      type="text"
                      value={ex.reps}
                      onChange={(e) =>
                        updateCurrentDay((d) => ({
                          ...d,
                          exercises: d.exercises.map((item, idx) =>
                            idx === ei ? { ...item, reps: e.target.value } : item
                          ),
                        }))
                      }
                      placeholder="8-12"
                      className="w-full min-h-[38px] px-2 rounded bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-center text-body-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary block mb-0.5">
                      Target kg
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={ex.targetWeightKg || ''}
                      placeholder="—"
                      onChange={(e) =>
                        updateCurrentDay((d) => ({
                          ...d,
                          exercises: d.exercises.map((item, idx) =>
                            idx === ei
                              ? {
                                  ...item,
                                  targetWeightKg:
                                    Number(e.target.value) > 0 ? Number(e.target.value) : undefined,
                                }
                              : item
                          ),
                        }))
                      }
                      className="w-full min-h-[38px] px-2 rounded bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-center text-body-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary block mb-0.5">
                      Rest (s)
                    </label>
                    <input
                      type="number"
                      min={15}
                      max={300}
                      step={15}
                      value={ex.restSec}
                      onChange={(e) =>
                        updateCurrentDay((d) => ({
                          ...d,
                          exercises: d.exercises.map((item, idx) =>
                            idx === ei
                              ? { ...item, restSec: Math.max(15, Math.min(300, Number(e.target.value) || 60)) }
                              : item
                          ),
                        }))
                      }
                      className="w-full min-h-[38px] px-2 rounded bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-center text-body-sm font-semibold tabular-nums"
                    />
                  </div>
                </div>
              </div>
            ))}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold"
              >
                + From Library
              </button>
              <button
                type="button"
                onClick={() => setCustomExOpen((v) => !v)}
                className="min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-dashed border-light-border dark:border-dark-border text-label-md font-semibold"
              >
                + Custom Exercise
              </button>
            </div>

            {customExOpen && (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
                <input
                  type="text"
                  value={customExName}
                  onChange={(e) => setCustomExName(e.target.value)}
                  placeholder="Exercise name (e.g., Landmine Press)"
                  className="w-full min-h-[40px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                />
                <div className="flex gap-2">
                  <select
                    value={customExMuscle}
                    onChange={(e) => setCustomExMuscle(e.target.value)}
                    className="flex-1 min-h-[40px] px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
                  >
                    {MUSCLE_GROUP_CHOICES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddCustomExercise}
                    className="min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Exercise Picker Sheet (No 3D/video controls) */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[460px] h-[80vh] rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">Add Exercise to {currentDay?.label}</h2>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="w-9 h-9 rounded-full bg-light-background dark:bg-dark-background flex items-center justify-center"
              >
                <Icon name="close" />
              </button>
            </div>
            <input
              type="text"
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              placeholder="Search exercise or muscle..."
              className="w-full min-h-[42px] px-3 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-body-sm"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={muscleFilter}
                onChange={(e) => setMuscleFilter(e.target.value)}
                className="min-h-[36px] px-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm"
              >
                <option value="All">All Muscles</option>
                {ALL_EXERCISE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={equipmentFilter}
                onChange={(e) => setEquipmentFilter(e.target.value)}
                className="min-h-[36px] px-2 rounded-md bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-label-sm"
              >
                {EQUIPMENT_GROUP_FILTERS.map((eq) => (
                  <option key={eq} value={eq}>
                    {eq === 'All' ? 'All Equipment' : eq}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 overflow-y-auto flex flex-col gap-1.5">
              {filteredCatalog.slice(0, 60).map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => handleAddFromCatalog(ex)}
                  className="p-3 rounded-lg bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border text-left flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-body-sm font-semibold truncate">{ex.name}</p>
                    <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                      {ex.category || ex.muscleGroup} · {ex.equipment}
                    </p>
                  </div>
                  <Icon name="add" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
