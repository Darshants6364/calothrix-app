import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { ALL_TARGET_MUSCLES } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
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
  ExerciseDifficulty,
  PlanExercise,
  SessionExerciseLog,
  WorkoutPlan,
  WorkoutPlanDay,
} from '../../types/calotrix.ts';
import {
  getExerciseClipUrl,
  IS_USING_TEMP_DEV_EXERCISE_CLIPS,
  isDirectVideoFileUrl,
  isYouTubeUrl,
  toYouTubeEmbedUrl,
} from '../../utils/exerciseMedia.ts';
import { dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import { FITNESS_GOAL_META, TRAINING_TYPE_META } from '../../utils/nutritionCalculator.ts';
import {
  buildWorkoutProgressSnapshot,
  deriveDefaultTrainingPlace,
  getWeeklyWorkoutPlanStatus,
} from '../../utils/workoutProgress.ts';
import { ClientBottomNav, Icon } from '../shared/CommonUI.tsx';

const DEFAULT_DAY_EXERCISES: PlanExercise[] = [
  { exerciseId: 'ex-bench-press', name: 'Bench press (barbell)', muscleGroup: 'Chest', sets: 4, reps: '8-10', restSec: 90, videoSource: 'calotrix_3d' },
  { exerciseId: 'ex-incline-db', name: 'Incline dumbbell press', muscleGroup: 'Chest', sets: 3, reps: '10-12', restSec: 90, videoSource: 'calotrix_3d' },
  { exerciseId: 'ex-lateral-raise', name: 'Cable lateral raise', muscleGroup: 'Shoulders', sets: 3, reps: '12-15', restSec: 60 },
  { exerciseId: 'ex-triceps-pushdown', name: 'Triceps rope pushdown', muscleGroup: 'Arms', sets: 3, reps: '12-15', restSec: 60 },
];

const DIFFICULTY_FILTERS: Array<'All' | ExerciseDifficulty> = ['All', 'Beginner', 'Intermediate', 'Advanced'];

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
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

const ExerciseVideoPanel: React.FC<{
  exerciseId?: string;
  clipId?: string;
  exerciseName?: string;
  muscleGroup?: string;
  targetMuscles?: string[];
  difficulty?: string;
  equipment?: string;
  trainerVideoUrl?: string;
  defaultSource?: 'calotrix_3d' | 'trainer';
}> = ({
  exerciseId,
  clipId,
  exerciseName,
  muscleGroup,
  targetMuscles = [],
  difficulty,
  equipment,
  trainerVideoUrl,
  defaultSource,
}) => {
  const clipUrl = getExerciseClipUrl(clipId || exerciseId, exerciseName);
  const resolvedTrainerUrl = (trainerVideoUrl || '').trim();
  const [videoFailed, setVideoFailed] = useState(false);
  const [source, setSource] = useState<'calotrix_3d' | 'trainer'>(
    () => defaultSource || (clipUrl ? 'calotrix_3d' : resolvedTrainerUrl ? 'trainer' : 'calotrix_3d')
  );

  useEffect(() => {
    setVideoFailed(false);
    setSource(defaultSource || (clipUrl ? 'calotrix_3d' : resolvedTrainerUrl ? 'trainer' : 'calotrix_3d'));
  }, [exerciseId, clipId, resolvedTrainerUrl, defaultSource, clipUrl]);

  const ytEmbed = resolvedTrainerUrl && isYouTubeUrl(resolvedTrainerUrl) ? toYouTubeEmbedUrl(resolvedTrainerUrl) : null;
  const directVideo = resolvedTrainerUrl ? isDirectVideoFileUrl(resolvedTrainerUrl) : false;

  const renderNoClipPlaceholder = (message: string, showTrainerSwitch: boolean) => (
    <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-4 text-center flex flex-col items-center gap-2.5">
      <div className="w-12 h-12 rounded-full bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center">
        <Icon name="fitness_center" className="text-[26px]" />
      </div>
      <div>
        {exerciseName && <p className="font-headline text-title-md">{exerciseName}</p>}
        <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
          {message}
        </p>
      </div>
      {(muscleGroup || difficulty || equipment) && (
        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
          {[muscleGroup, difficulty, equipment].filter(Boolean).join(' · ')}
        </p>
      )}
      {targetMuscles.length > 0 && (
        <div className="flex flex-wrap justify-center gap-1.5">
          {targetMuscles.map((tm) => (
            <span
              key={tm}
              className="px-2.5 py-0.5 rounded-sm bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text text-label-sm font-medium"
            >
              {tm}
            </span>
          ))}
        </div>
      )}
      {showTrainerSwitch && resolvedTrainerUrl && (
        <button
          type="button"
          onClick={() => setSource('trainer')}
          className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
        >
          Switch to Trainer video
        </button>
      )}
    </div>
  );

  return (
    <div className="w-full flex flex-col gap-3">
      <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
        <button
          type="button"
          onClick={() => setSource('calotrix_3d')}
          className={`py-1.5 rounded-sm text-label-sm font-semibold ${
            source === 'calotrix_3d'
              ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-text-secondary dark:text-dark-text-secondary'
          }`}
        >
          Calotrix 3D
        </button>
        <button
          type="button"
          onClick={() => setSource('trainer')}
          className={`py-1.5 rounded-sm text-label-sm font-semibold ${
            source === 'trainer'
              ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-text-secondary dark:text-dark-text-secondary'
          }`}
        >
          Trainer video
        </button>
      </div>

      {source === 'calotrix_3d' ? (
        clipUrl && !videoFailed ? (
          <div className="flex flex-col gap-2">
            <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-light-border dark:border-dark-border">
              <video
                key={clipUrl}
                src={clipUrl}
                autoPlay
                loop
                muted
                playsInline
                controls
                preload="auto"
                onLoadedData={(e) => {
                  e.currentTarget.play().catch(() => {});
                }}
                onError={() => setVideoFailed(true)}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-label-sm">
              <span className="text-light-text-secondary dark:text-dark-text-secondary">
                {IS_USING_TEMP_DEV_EXERCISE_CLIPS ? '720p loop clip (temp dev host)' : 'Calotrix 3D 720p loop'}
              </span>
              <a
                href={clipUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-light-primary-text dark:text-dark-primary-text font-semibold inline-flex items-center gap-1"
              >
                <span>Open link</span>
                <Icon name="open_in_new" className="text-[14px]" />
              </a>
            </div>
          </div>
        ) : (
          renderNoClipPlaceholder(
            videoFailed
              ? 'Could not load 3D video clip in this view — use target muscle guide below.'
              : '3D animation clip coming soon — target muscle guide below.',
            true
          )
        )
      ) : resolvedTrainerUrl ? (
        <div className="flex flex-col gap-2">
          {ytEmbed ? (
            <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-light-border dark:border-dark-border">
              <iframe
                src={ytEmbed}
                title="Trainer exercise video"
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          ) : directVideo ? (
            <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-light-border dark:border-dark-border">
              <video
                key={resolvedTrainerUrl}
                src={resolvedTrainerUrl}
                controls
                playsInline
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-4 text-center flex flex-col items-center gap-2">
              <Icon name="smart_display" className="text-[28px] text-light-primary-text dark:text-dark-primary-text" />
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary break-all">
                External video linked for this exercise
              </p>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-label-sm">
            <span className="text-light-text-secondary dark:text-dark-text-secondary truncate">
              {resolvedTrainerUrl}
            </span>
            <a
              href={resolvedTrainerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-light-primary-text dark:text-dark-primary-text font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <span>Open link</span>
              <Icon name="open_in_new" className="text-[14px]" />
            </a>
          </div>
        </div>
      ) : (
        renderNoClipPlaceholder('No trainer video URL set for this exercise yet.', false)
      )}
    </div>
  );
};

// 1. Client Workout Hub
export const ClientWorkoutView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    activeWorkoutPlan,
    selectedPlanDayIndex,
    setSelectedPlanDayIndex,
    autoGeneratingWorkoutPlan,
    workoutPlans,
    workoutSessions,
    allExercises,
    setSelectedExercise,
    setCurrentView,
    showToast,
  } = useApp();

  const { canCreatePlans, limits } = useEntitlements();
  const [tab, setTab] = useState<'today' | 'plans' | 'library'>('today');
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [targetMuscleFilter, setTargetMuscleFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | ExerciseDifficulty>('All');
  const [pendingSyncCount, setPendingSyncCount] = useState(() =>
    firebaseUser ? getPendingWorkouts(firebaseUser.uid).length : 0
  );

  const weeklyPlanStatus = useMemo(
    () => getWeeklyWorkoutPlanStatus(activeWorkoutPlan, workoutPlans, profile?.timezone),
    [activeWorkoutPlan, workoutPlans, profile?.timezone]
  );

  useEffect(() => {
    if (!firebaseUser) return;
    setPendingSyncCount(getPendingWorkouts(firebaseUser.uid).length);
  }, [firebaseUser, workoutSessions.length]);

  const todayIso = todayDateIso();
  const weekStrip = useMemo(
    () =>
      [-3, -2, -1, 0, 1, 2, 3].map((offset) => {
        const iso = dateOffsetIso(offset);
        const d = new Date(`${iso}T12:00:00`);
        const done = workoutSessions.some((s) => s.sessionDate === iso);
        return {
          iso,
          dayShort: d.toLocaleDateString('en-IN', { weekday: 'short' }),
          dateNum: d.getDate(),
          done,
        };
      }),
    [workoutSessions]
  );

  const safeDayIdx =
    activeWorkoutPlan?.days && selectedPlanDayIndex < activeWorkoutPlan.days.length
      ? selectedPlanDayIndex
      : 0;
  const todayDay = activeWorkoutPlan?.days?.[safeDayIdx] || activeWorkoutPlan?.days?.[0];

  const onboardingGoalLabel = FITNESS_GOAL_META[profile?.goal || 'maintain']?.label || 'Maintain Weight';
  const onboardingStyleLabel =
    TRAINING_TYPE_META[profile?.trainingType || 'strength']?.label || 'Gym / Weights';
  const onboardingDays = profile?.trainingDaysPerWeek ?? 4;
  const onboardingDuration = profile?.workoutDurationMin ?? 45;

  const filteredExercises = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return allExercises.filter((ex) => {
      const matchGroup = muscleFilter === 'All' || ex.muscleGroup === muscleFilter;
      const matchTarget = targetMuscleFilter === 'All' || ex.targetMuscles.includes(targetMuscleFilter);
      const matchDiff = difficultyFilter === 'All' || ex.difficulty === difficultyFilter;
      const matchQuery =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        ex.muscleGroup.toLowerCase().includes(q) ||
        ex.equipment.toLowerCase().includes(q) ||
        ex.targetMuscles.some((t) => t.toLowerCase().includes(q));
      return matchGroup && matchTarget && matchDiff && matchQuery;
    });
  }, [allExercises, libSearch, muscleFilter, targetMuscleFilter, difficultyFilter]);

  const handleActivatePlan = async (plan: WorkoutPlan) => {
    if (!firebaseUser) return;
    await Promise.all(
      workoutPlans
        .filter((p) => !p.isTemplate && p.ownerId === firebaseUser.uid && p.id !== plan.id && p.status === 'active')
        .map((p) => saveWorkoutPlan({ ...p, status: 'draft' }, p.id))
    );
    await saveWorkoutPlan({ ...plan, status: 'active' }, plan.id);
    setSelectedPlanDayIndex(0);
    showToast(`Activated "${plan.title}"`, 'success');
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-headline-lg">Workout</h1>
          <div className="flex items-center gap-2">
            {pendingSyncCount > 0 && (
              <span className="px-2.5 py-1 rounded-full bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                {pendingSyncCount} pending sync
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (!canCreatePlans && limits.freePlanCount !== null) {
                  showToast('Plan limit reached.', 'error');
                  return;
                }
                setCurrentView('client_plan_builder');
              }}
              className="min-h-[40px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Icon name="add" className="text-[18px]" />
              <span>Build</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          {[
            { id: 'today', label: 'Today' },
            { id: 'plans', label: 'My plans' },
            { id: 'library', label: 'Library' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`py-2 rounded-sm text-label-md font-semibold ${
                tab === t.id
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="px-page-margin pb-28 flex-1 flex flex-col gap-4">
        {tab === 'today' && (
          <>
            <div className="grid grid-cols-7 gap-1.5">
              {weekStrip.map((d) => (
                <div
                  key={d.iso}
                  className={`py-2 rounded-md border flex flex-col items-center gap-1 ${
                    d.iso === todayIso
                      ? 'border-light-primary dark:border-dark-primary bg-light-surface dark:bg-dark-surface'
                      : 'border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface'
                  }`}
                >
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {d.dayShort}
                  </span>
                  <span className="font-headline text-label-md tabular-nums">{d.dateNum}</span>
                  <span
                    className={`w-2 h-2 rounded-full ${
                      d.done ? 'bg-light-success dark:bg-dark-success' : 'bg-light-border dark:bg-dark-border'
                    }`}
                  />
                </div>
              ))}
            </div>

            {!activeWorkoutPlan ? (
              <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 p-5 flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                      Personalized AI Workout · Week {weeklyPlanStatus.weekNumber}
                    </span>
                    <h2 className="font-display text-headline-lg mt-1">
                      {autoGeneratingWorkoutPlan
                        ? `Preparing your ${onboardingStyleLabel} plan...`
                        : `${onboardingStyleLabel} · 1-Week Plan`}
                    </h2>
                    <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                      {autoGeneratingWorkoutPlan
                        ? `Building your Mon–Sun schedule (${onboardingGoalLabel} · ${onboardingDays}×/wk · ${onboardingDuration} min)...`
                        : `Mon–Sun schedule (${onboardingGoalLabel} · ${onboardingDays}×/wk · ${onboardingDuration} min) prepares automatically and checks every Sunday.`}
                    </p>
                  </div>
                  <div className="w-12 h-12 rounded-md bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center shrink-0">
                    {autoGeneratingWorkoutPlan ? (
                      <span className="w-5 h-5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                    ) : (
                      <Icon name="auto_awesome" className="text-[26px]" />
                    )}
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCurrentView('client_plan_builder')}
                    className="flex-1 min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                  >
                    Build manually
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentView('client_workout_player')}
                    className="flex-1 min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                  >
                    Quick Upper Push
                  </button>
                </div>
              </section>
            ) : (
              <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4">
                <div className="min-w-0">
                  <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                    {activeWorkoutPlan.title}
                  </span>
                  <h2 className="font-display text-headline-lg mt-1">
                    {todayDay?.label || 'Today'}
                  </h2>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {todayDay
                      ? `${todayDay.focus} · ${todayDay.exercises.length} exercises · ${todayDay.durationMin} min`
                      : 'Ready to train'}
                  </p>
                </div>

                {activeWorkoutPlan.days.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {activeWorkoutPlan.days.map((d, idx) => (
                      <button
                        key={`${d.label}-${idx}`}
                        type="button"
                        onClick={() => setSelectedPlanDayIndex(idx)}
                        className={`px-3 py-1.5 rounded-md text-label-sm font-semibold border whitespace-nowrap ${
                          safeDayIdx === idx
                            ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                            : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                        }`}
                      >
                        Day {idx + 1}
                      </button>
                    ))}
                  </div>
                )}

                <ul className="divide-y divide-light-border dark:divide-dark-border">
                  {(todayDay?.exercises || DEFAULT_DAY_EXERCISES).map((ex, i) => (
                    <li key={`${ex.name}-${i}`} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-body-md font-medium">{ex.name}</p>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          {ex.sets} sets × {ex.reps} reps · Rest {ex.restSec}s
                          {ex.videoUrl ? ' · Video linked' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const found =
                            allExercises.find(
                              (e) => (ex.exerciseId && e.id === ex.exerciseId) || e.name.toLowerCase() === ex.name.toLowerCase()
                            ) || allExercises[0];
                          setSelectedExercise(
                            ex.videoUrl ? { ...found, trainerVideoUrl: ex.videoUrl } : found
                          );
                          setCurrentView('client_exercise_detail');
                        }}
                        className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                      >
                        Guide
                      </button>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  onClick={() => setCurrentView('client_workout_player')}
                  className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
                >
                  Start workout
                </button>
              </section>
            )}

            {workoutSessions.length > 0 && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
                <h2 className="font-headline text-title-md">Recent sessions</h2>
                {workoutSessions.slice(0, 5).map((s) => (
                  <div key={s.id} className="flex flex-col gap-1.5 py-2 border-t border-light-border dark:border-dark-border first:border-t-0">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-body-md font-medium">{s.title}</p>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          {s.sessionDate} · {Math.round(s.durationSec / 60)} min
                        </p>
                      </div>
                      <span className="font-headline text-label-md tabular-nums text-light-success dark:text-dark-success">
                        {s.totalVolumeKg.toLocaleString()} kg
                      </span>
                    </div>
                    {s.trainerComment && (
                      <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5 text-label-sm">
                        <span className="font-semibold text-light-primary-text dark:text-dark-primary-text">Coach feedback: </span>
                        {s.trainerComment}
                      </p>
                    )}
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {tab === 'plans' && (
          <div className="flex flex-col gap-3">
            {workoutPlans.filter((p) => !p.isTemplate).length === 0 ? (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-3">
                <p className="text-body-md">
                  {autoGeneratingWorkoutPlan
                    ? 'Preparing your 1-week Mon–Sun workout plan...'
                    : 'No custom workout plans saved yet.'}
                </p>
                <button
                  type="button"
                  onClick={() => setCurrentView('client_plan_builder')}
                  className="mx-auto px-4 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md"
                >
                  Build manually
                </button>
              </div>
            ) : (
              <>
                {workoutPlans
                  .filter((p) => !p.isTemplate)
                  .map((plan) => (
                    <div
                      key={plan.id}
                      className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                            {plan.status === 'active' ? 'Active plan' : plan.goalTag || 'Plan'}
                          </span>
                          <h2 className="font-headline text-title-md">{plan.title}</h2>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                            {plan.days.length} training days · {plan.weeksCount} weeks
                            {plan.startDate ? ` · Starts ${plan.startDate}` : ''}
                          </p>
                        </div>
                        {plan.ownerId === firebaseUser?.uid && (
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteWorkoutPlan(plan.id);
                              showToast('Plan deleted', 'info');
                            }}
                            aria-label="Delete plan"
                            className="text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                          >
                            <Icon name="delete_outline" />
                          </button>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {plan.status !== 'active' && plan.ownerId === firebaseUser?.uid && (
                          <button
                            type="button"
                            onClick={() => handleActivatePlan(plan)}
                            className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                          >
                            Set active
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setCurrentView('client_workout_player')}
                          className="flex-1 min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                        >
                          Start session
                        </button>
                      </div>
                    </div>
                  ))}
              </>
            )}
          </div>
        )}

        {tab === 'library' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                {filteredExercises.length} of {allExercises.length} exercises
              </span>
              {(muscleFilter !== 'All' || targetMuscleFilter !== 'All' || difficultyFilter !== 'All' || libSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setLibSearch('');
                    setMuscleFilter('All');
                    setTargetMuscleFilter('All');
                    setDifficultyFilter('All');
                  }}
                  className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                >
                  Reset filters
                </button>
              )}
            </div>

            <input
              type="search"
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              placeholder="Search 170+ exercises, equipment, or muscle..."
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 text-body-md"
            />

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {['All', 'Chest', 'Back', 'Shoulders', 'Legs', 'Arms', 'Core', 'Cardio'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMuscleFilter(m)}
                  className={`px-3 py-1.5 rounded-full text-label-md border whitespace-nowrap ${
                    muscleFilter === m
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {DIFFICULTY_FILTERS.map((diff) => (
                <button
                  key={diff}
                  type="button"
                  onClick={() => setDifficultyFilter(diff)}
                  className={`px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap ${
                    difficultyFilter === diff
                      ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {diff === 'All' ? 'All levels' : diff}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {['All', ...ALL_TARGET_MUSCLES].map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => setTargetMuscleFilter(tm)}
                  className={`px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap ${
                    targetMuscleFilter === tm
                      ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {tm === 'All' ? 'Any target muscle' : tm}
                </button>
              ))}
            </div>

            {filteredExercises.slice(0, 60).map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => {
                  setSelectedExercise(ex);
                  setCurrentView('client_exercise_detail');
                }}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 text-left flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-headline text-title-md">{ex.name}</p>
                    <span className="px-2 py-0.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm">
                      {ex.difficulty}
                    </span>
                  </div>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {ex.muscleGroup} · {ex.equipment}
                  </p>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {ex.targetMuscles.slice(0, 3).map((tm) => (
                      <span
                        key={tm}
                        className="px-2 py-0.5 rounded-sm bg-light-primary/10 dark:bg-dark-primary/10 text-light-primary-text dark:text-dark-primary-text text-label-sm"
                      >
                        {tm}
                      </span>
                    ))}
                  </div>
                </div>
                <Icon name="chevron_right" className="shrink-0" />
              </button>
            ))}

            {filteredExercises.length > 60 && (
              <p className="text-center text-label-sm text-light-text-secondary dark:text-dark-text-secondary py-2">
                Showing first 60 of {filteredExercises.length} matching exercises. Refine search to view more.
              </p>
            )}
          </div>
        )}
      </main>

      <ClientBottomNav active="client_workout" />
    </div>
  );
};

// 2. Live Workout Player
export const ClientWorkoutPlayerView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    activeWorkoutPlan,
    selectedPlanDayIndex,
    workoutSessions,
    allExercises,
    clientLinks,
    setSelectedExercise,
    setCurrentView,
    showToast,
  } = useApp();

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const dayDef =
    activeWorkoutPlan?.days?.[selectedPlanDayIndex] || activeWorkoutPlan?.days?.[0];
  const planExercises = dayDef?.exercises?.length ? dayDef.exercises : DEFAULT_DAY_EXERCISES;

  const buildFreshExLogs = (): SessionExerciseLog[] => {
    return planExercises.map((ex) => {
      const prevSession = workoutSessions.find((s) =>
        s.exercises.some((e) => e.name.toLowerCase() === ex.name.toLowerCase())
      );
      const prevEx = prevSession?.exercises.find((e) => e.name.toLowerCase() === ex.name.toLowerCase());
      return {
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        note: '',
        sets: Array.from({ length: Math.max(1, ex.sets) }, (_, i) => {
          const prevSet = prevEx?.sets?.[i];
          return {
            setNumber: i + 1,
            previousLabel: prevSet ? `${prevSet.weightKg} × ${prevSet.reps}` : '—',
            weightKg: prevSet?.weightKg ?? 20,
            reps: prevSet?.reps ?? 10,
            completed: false,
          };
        }),
      };
    });
  };

  const initialDraft = firebaseUser ? loadWorkoutDraft(firebaseUser.uid) : null;
  const [exLogs, setExLogs] = useState<SessionExerciseLog[]>(
    () => initialDraft?.exLogs || buildFreshExLogs()
  );
  const [exIndex, setExIndex] = useState(() =>
    initialDraft ? Math.min(initialDraft.exIndex, Math.max(0, initialDraft.exLogs.length - 1)) : 0
  );
  const [elapsedSec, setElapsedSec] = useState(() => initialDraft?.elapsedSec || 0);
  const [draftRestored, setDraftRestored] = useState(() => Boolean(initialDraft));
  const [restSec, setRestSec] = useState(0);
  const [restMuted, setRestMuted] = useState(() => Boolean(profile?.restTimerMuted));
  const prevRestSecRef = useRef(0);
  const restSkippedRef = useRef(false);
  const [showNote, setShowNote] = useState(false);
  const [showSwap, setShowSwap] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = useState(() =>
    firebaseUser ? getPendingWorkouts(firebaseUser.uid).length : 0
  );

  useEffect(() => {
    if (profile?.restTimerMuted !== undefined) {
      setRestMuted(Boolean(profile.restTimerMuted));
    }
  }, [profile?.restTimerMuted]);

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec((s) => s + 1);
      setRestSec((r) => (r > 0 ? r - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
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

  useEffect(() => {
    if (!firebaseUser) return;
    saveWorkoutDraft(firebaseUser.uid, {
      planId: activeWorkoutPlan?.id || '',
      title: dayDef?.label || activeWorkoutPlan?.title || 'Upper Push',
      exIndex,
      elapsedSec,
      exLogs,
      savedAt: Date.now(),
    });
  }, [firebaseUser, exLogs, exIndex, elapsedSec, activeWorkoutPlan?.id, dayDef?.label]);

  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      if (!firebaseUser) return;
      const synced = await flushPendingWorkouts(firebaseUser.uid, saveWorkoutSession);
      setPendingSyncCount(getPendingWorkouts(firebaseUser.uid).length);
      if (synced > 0) {
        showToast(`Synced ${synced} offline workout session(s)`, 'success');
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [firebaseUser, showToast]);

  const currentEx = exLogs[exIndex];
  const matchedPlanEx =
    planExercises[exIndex] ||
    planExercises.find((pe) => currentEx && pe.name.toLowerCase() === currentEx.name.toLowerCase());
  const matchedLibEx =
    (currentEx &&
      allExercises.find(
        (e) =>
          (matchedPlanEx?.exerciseId && e.id === matchedPlanEx.exerciseId) ||
          e.name.toLowerCase() === currentEx.name.toLowerCase()
      )) ||
    allExercises[0];

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  const toggleSetDone = (setIdx: number) => {
    const defaultRest = matchedPlanEx?.restSec || 90;
    setExLogs((prev) =>
      prev.map((ex, ei) => {
        if (ei !== exIndex) return ex;
        const nextSets = ex.sets.map((st, si) =>
          si === setIdx ? { ...st, completed: !st.completed } : st
        );
        if (!ex.sets[setIdx].completed) {
          restSkippedRef.current = false;
          setRestSec(defaultRest);
        }
        return { ...ex, sets: nextSets };
      })
    );
  };

  const handleToggleRestMute = async () => {
    const next = !restMuted;
    setRestMuted(next);
    if (firebaseUser) {
      updateUserProfile(firebaseUser.uid, { restTimerMuted: next }).catch(() => {});
    }
    showToast(next ? 'Rest timer alerts muted' : 'Rest timer sound & vibration on', 'info');
  };

  const handleFinish = async () => {
    if (!firebaseUser) return;
    setSaving(true);
    let totalVolumeKg = 0;
    let prsCount = 0;
    exLogs.forEach((ex) => {
      let bestSessionWeight = 0;
      ex.sets.forEach((st) => {
        if (st.completed) {
          totalVolumeKg += st.weightKg * st.reps;
          if (st.weightKg > bestSessionWeight) bestSessionWeight = st.weightKg;
        }
      });
      if (bestSessionWeight > 0) {
        const histBest = workoutSessions.reduce((max, s) => {
          const found = s.exercises.find((e) => e.name === ex.name);
          const m = found ? Math.max(...found.sets.map((st) => (st.completed ? st.weightKg : 0)), 0) : 0;
          return Math.max(max, m);
        }, 0);
        if (bestSessionWeight > histBest) prsCount += 1;
      }
    });

    const payload = {
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareWorkouts),
      planId: activeWorkoutPlan?.id || '',
      title: dayDef?.label || activeWorkoutPlan?.title || 'Upper Push',
      sessionDate: todayDateIso(),
      durationSec: Math.max(60, elapsedSec),
      totalVolumeKg,
      prsCount,
      exercises: exLogs,
    };

    try {
      if (!isOnline) {
        enqueuePendingWorkout(firebaseUser.uid, payload);
        clearWorkoutDraft(firebaseUser.uid);
        showToast('Saved offline — will sync when online', 'info');
        setCurrentView('client_workout');
        return;
      }
      await saveWorkoutSession(payload);
      clearWorkoutDraft(firebaseUser.uid);
      showToast(`Workout saved · ${totalVolumeKg.toLocaleString()} kg volume`, 'success');
      setCurrentView('client_workout');
    } catch {
      enqueuePendingWorkout(firebaseUser.uid, payload);
      clearWorkoutDraft(firebaseUser.uid);
      showToast('Saved offline — will sync when online', 'info');
      setCurrentView('client_workout');
    } finally {
      setSaving(false);
    }
  };

  if (!currentEx) return null;

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2 border-b border-light-border dark:border-dark-border">
        <button
          type="button"
          onClick={() => setCurrentView('client_workout')}
          aria-label="Exit workout"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="close" />
        </button>
        <div className="text-center">
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Exercise {exIndex + 1} of {exLogs.length}
          </p>
          <p className="font-headline text-title-md tabular-nums">
            {mins}:{secs}
          </p>
          {(!isOnline || pendingSyncCount > 0) && (
            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
              {!isOnline ? 'Offline draft active' : `${pendingSyncCount} pending sync`}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleFinish}
          className="min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
        >
          {saving ? 'Saving...' : 'Finish'}
        </button>
      </header>

      <main className="px-page-margin py-4 pb-32 flex-1 flex flex-col gap-4">
        {draftRestored && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/40 dark:border-dark-primary/40 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Resumed in-progress workout draft
            </span>
            <button
              type="button"
              onClick={() => {
                if (firebaseUser) clearWorkoutDraft(firebaseUser.uid);
                setExLogs(buildFreshExLogs());
                setExIndex(0);
                setElapsedSec(0);
                setDraftRestored(false);
              }}
              className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
            >
              Discard draft
            </button>
          </div>
        )}
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
              {currentEx.muscleGroup}
            </span>
            <h1 className="font-headline text-headline-lg truncate">{currentEx.name}</h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowVideo((v) => !v)}
              className={`px-3 py-2 rounded-md border text-label-sm font-medium inline-flex items-center gap-1 ${
                showVideo
                  ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text'
                  : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
              }`}
            >
              <Icon name="play_circle" className="text-[16px]" />
              <span>Video</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedExercise(
                  matchedPlanEx?.videoUrl
                    ? { ...matchedLibEx, trainerVideoUrl: matchedPlanEx.videoUrl }
                    : matchedLibEx
                );
                setCurrentView('client_exercise_detail');
              }}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Form guide
            </button>
          </div>
        </div>

        {showVideo && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3">
            <ExerciseVideoPanel
              exerciseId={matchedLibEx.id}
              clipId={matchedLibEx.clipId}
              exerciseName={matchedLibEx.name}
              muscleGroup={matchedLibEx.muscleGroup}
              targetMuscles={matchedLibEx.targetMuscles}
              difficulty={matchedLibEx.difficulty}
              equipment={matchedLibEx.equipment}
              trainerVideoUrl={matchedPlanEx?.videoUrl || matchedLibEx.trainerVideoUrl}
              defaultSource={matchedPlanEx?.videoSource}
            />
          </section>
        )}

        {/* Action row */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowNote((v) => !v)}
            className="flex-1 min-h-[40px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Icon name="edit_note" className="text-[18px]" />
            <span>Note</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSwap((v) => !v)}
            className="flex-1 min-h-[40px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Icon name="swap_horiz" className="text-[18px]" />
            <span>Swap</span>
          </button>
          <button
            type="button"
            onClick={handleToggleRestMute}
            aria-label={restMuted ? 'Unmute rest timer sound' : 'Mute rest timer sound'}
            className="px-3 min-h-[40px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium inline-flex items-center justify-center gap-1"
          >
            <Icon name={restMuted ? 'volume_off' : 'volume_up'} className="text-[18px]" />
          </button>
        </div>

        {showNote && (
          <input
            type="text"
            value={currentEx.note || ''}
            onChange={(e) =>
              setExLogs((prev) =>
                prev.map((ex, i) => (i === exIndex ? { ...ex, note: e.target.value } : ex))
              )
            }
            placeholder="Add form cue or grip note..."
            className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary px-3 py-2 text-body-md"
          />
        )}

        {showSwap && (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
            <span className="text-label-sm font-semibold">Swap exercise with:</span>
            {allExercises.filter(
              (e) => e.name !== currentEx.name && (e.muscleGroup === currentEx.muscleGroup || true)
            )
              .slice(0, 6)
              .map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => {
                    setExLogs((prev) =>
                      prev.map((ex, i) =>
                        i === exIndex ? { ...ex, name: alt.name, muscleGroup: alt.muscleGroup } : ex
                      )
                    );
                    setShowSwap(false);
                    showToast(`Swapped to ${alt.name}`, 'info');
                  }}
                  className="p-2.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-md flex justify-between"
                >
                  <span>{alt.name}</span>
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">{alt.muscleGroup}</span>
                </button>
              ))}
          </div>
        )}

        {/* Set Table */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="grid grid-cols-12 text-label-sm text-light-text-secondary dark:text-dark-text-secondary px-1">
            <span className="col-span-1">Set</span>
            <span className="col-span-3">Prev</span>
            <span className="col-span-2 text-center">kg</span>
            <span className="col-span-2 text-center">Reps</span>
            <span className="col-span-2 text-center">RPE</span>
            <span className="col-span-2 text-right">Done</span>
          </div>

          {currentEx.sets.map((st, si) => (
            <div
              key={st.setNumber}
              className={`grid grid-cols-12 items-center gap-1 p-1.5 rounded-md ${
                st.completed ? 'bg-light-success/10 dark:bg-dark-success/10' : ''
              }`}
            >
              <span className="col-span-1 font-headline text-title-md tabular-nums pl-0.5">{st.setNumber}</span>
              <span className="col-span-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                {st.previousLabel}
              </span>
              <input
                type="number"
                value={st.weightKg}
                onChange={(e) =>
                  setExLogs((prev) =>
                    prev.map((ex, ei) =>
                      ei === exIndex
                        ? {
                            ...ex,
                            sets: ex.sets.map((s, idx) =>
                              idx === si ? { ...s, weightKg: Number(e.target.value) || 0 } : s
                            ),
                          }
                        : ex
                    )
                  )
                }
                className="col-span-2 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border py-1.5 text-center font-headline text-label-md tabular-nums"
              />
              <input
                type="number"
                value={st.reps}
                onChange={(e) =>
                  setExLogs((prev) =>
                    prev.map((ex, ei) =>
                      ei === exIndex
                        ? {
                            ...ex,
                            sets: ex.sets.map((s, idx) =>
                              idx === si ? { ...s, reps: Number(e.target.value) || 0 } : s
                            ),
                          }
                        : ex
                    )
                  )
                }
                className="col-span-2 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border py-1.5 text-center font-headline text-label-md tabular-nums"
              />
              <select
                value={st.rpe ?? ''}
                onChange={(e) =>
                  setExLogs((prev) =>
                    prev.map((ex, ei) =>
                      ei === exIndex
                        ? {
                            ...ex,
                            sets: ex.sets.map((s, idx) =>
                              idx === si
                                ? { ...s, rpe: e.target.value ? Number(e.target.value) : undefined }
                                : s
                            ),
                          }
                        : ex
                    )
                  )
                }
                aria-label={`Set ${st.setNumber} RPE`}
                className="col-span-2 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border py-1.5 text-center text-label-sm tabular-nums"
              >
                <option value="">—</option>
                <option value="6">6</option>
                <option value="7">7</option>
                <option value="8">8</option>
                <option value="9">9</option>
                <option value="10">10</option>
              </select>
              <div className="col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => toggleSetDone(si)}
                  aria-label={`Mark set ${st.setNumber} done`}
                  className={`w-10 h-9 rounded-sm flex items-center justify-center ${
                    st.completed
                      ? 'bg-light-success dark:bg-dark-success text-white'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border'
                  }`}
                >
                  <Icon name="check" className="text-[18px]" />
                </button>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={() =>
              setExLogs((prev) =>
                prev.map((ex, ei) =>
                  ei === exIndex
                    ? {
                        ...ex,
                        sets: [
                          ...ex.sets,
                          {
                            setNumber: ex.sets.length + 1,
                            previousLabel: '—',
                            weightKg: ex.sets[ex.sets.length - 1]?.weightKg ?? 20,
                            reps: ex.sets[ex.sets.length - 1]?.reps ?? 10,
                            completed: false,
                          },
                        ],
                      }
                    : ex
                )
              )
            }
            className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
          >
            + Add set
          </button>
        </section>

        {/* Prev / Next Exercise */}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={exIndex === 0}
            onClick={() => setExIndex((i) => Math.max(0, i - 1))}
            className="flex-1 min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium disabled:opacity-40"
          >
            Previous exercise
          </button>
          <button
            type="button"
            disabled={exIndex >= exLogs.length - 1}
            onClick={() => setExIndex((i) => Math.min(exLogs.length - 1, i + 1))}
            className="flex-1 min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium disabled:opacity-40"
          >
            Next exercise
          </button>
        </div>
      </main>

      {/* Sticky Rest Timer */}
      {restSec > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 w-[92%] max-w-[400px] rounded-xl bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary px-4 py-3 shadow-xl flex items-center justify-between gap-3">
          <div>
            <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text">Rest timer</p>
            <p className="font-display text-headline-lg tabular-nums">
              {Math.floor(restSec / 60)}:{String(restSec % 60).padStart(2, '0')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleRestMute}
              aria-label={restMuted ? 'Unmute rest timer' : 'Mute rest timer'}
              className="w-9 h-9 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center"
            >
              <Icon name={restMuted ? 'volume_off' : 'volume_up'} className="text-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => setRestSec((r) => r + 30)}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              +30s
            </button>
            <button
              type="button"
              onClick={() => {
                restSkippedRef.current = true;
                setRestSec(0);
              }}
              className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Skip
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// 3. Exercise Detail Screen
export const ClientExerciseDetailView: React.FC = () => {
  const { firebaseUser, selectedExercise, activeWorkoutPlan, allExercises, setCurrentView, showToast } = useApp();
  const ex = selectedExercise || allExercises[0];

  const matchedPlanExercise = useMemo(() => {
    if (!activeWorkoutPlan) return undefined;
    for (const day of activeWorkoutPlan.days || []) {
      const hit = day.exercises.find(
        (item) => (item.exerciseId && item.exerciseId === ex.id) || item.name.toLowerCase() === ex.name.toLowerCase()
      );
      if (hit) return hit;
    }
    return undefined;
  }, [activeWorkoutPlan, ex.id, ex.name]);

  const clipUrl = getExerciseClipUrl(ex.clipId || ex.id, ex.name);
  const resolvedTrainerUrl = matchedPlanExercise?.videoUrl || ex.trainerVideoUrl || '';

  const [mediaTab, setMediaTab] = useState<'diagram' | 'video'>(
    () => (clipUrl || resolvedTrainerUrl ? 'video' : 'diagram')
  );

  useEffect(() => {
    setMediaTab(clipUrl || resolvedTrainerUrl ? 'video' : 'diagram');
  }, [ex.id, clipUrl, resolvedTrainerUrl]);

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCurrentView('client_workout')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">Exercise guide</h1>
        <div className="w-10" />
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setMediaTab('diagram')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              mediaTab === 'diagram' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Muscle map
          </button>
          <button
            type="button"
            onClick={() => setMediaTab('video')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              mediaTab === 'video' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Video demo
          </button>
        </div>

        <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col items-center justify-center text-center gap-3">
          {mediaTab === 'video' ? (
            <ExerciseVideoPanel
              exerciseId={ex.id}
              clipId={ex.clipId}
              exerciseName={ex.name}
              muscleGroup={ex.muscleGroup}
              targetMuscles={ex.targetMuscles}
              difficulty={ex.difficulty}
              equipment={ex.equipment}
              trainerVideoUrl={resolvedTrainerUrl}
              defaultSource={matchedPlanExercise?.videoSource}
            />
          ) : (
            <div className="py-4 flex flex-col items-center gap-2">
              <div className="w-16 h-16 rounded-full bg-light-primary/20 dark:bg-dark-primary/20 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center">
                <Icon name="accessibility_new" className="text-[34px]" />
              </div>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Primary: {ex.muscleGroup} · Secondary: {ex.secondaryMuscles}
              </p>
            </div>
          )}

          <div className="w-full pt-1 border-t border-light-border dark:border-dark-border text-left">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="font-headline text-headline-lg">{ex.name}</p>
              <span className="px-2.5 py-0.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold">
                {ex.difficulty}
              </span>
            </div>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-1">
              Equipment: {ex.equipment} · Primary: {ex.muscleGroup}
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {ex.targetMuscles.map((tm) => (
                <span
                  key={tm}
                  className="px-2 py-0.5 rounded-sm bg-light-primary/10 dark:bg-dark-primary/10 text-light-primary-text dark:text-dark-primary-text text-label-sm"
                >
                  {tm}
                </span>
              ))}
            </div>
          </div>
        </div>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md">Step-by-step instructions</h2>
          <ol className="flex flex-col gap-2">
            {ex.instructions.map((step, i) => (
              <li key={i} className="text-body-md flex gap-2.5">
                <span className="font-headline text-light-primary-text dark:text-dark-primary-text tabular-nums">{i + 1}.</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-warning dark:text-dark-warning">Common mistakes</h2>
          <ul className="flex flex-col gap-1.5 list-disc pl-5 text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            {ex.commonMistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </section>

        <button
          type="button"
          onClick={async () => {
            if (!firebaseUser) return;
            const newItem: PlanExercise = {
              exerciseId: ex.id,
              name: ex.name,
              muscleGroup: ex.muscleGroup,
              sets: 3,
              reps: '10-12',
              restSec: 90,
              ...(ex.clipId ? { videoSource: 'calotrix_3d' as const } : {}),
              ...(resolvedTrainerUrl ? { videoUrl: resolvedTrainerUrl } : {}),
            };
            if (activeWorkoutPlan && activeWorkoutPlan.ownerId === firebaseUser.uid) {
              const updatedDays = activeWorkoutPlan.days.map((d, idx) =>
                idx === 0 ? { ...d, exercises: [...d.exercises, newItem] } : d
              );
              await saveWorkoutPlan({ ...activeWorkoutPlan, days: updatedDays }, activeWorkoutPlan.id);
            } else {
              await saveWorkoutPlan({
                ownerId: firebaseUser.uid,
                title: 'My Custom Split',
                goalTag: 'Strength',
                level: 'Intermediate',
                weeksCount: 4,
                isTemplate: false,
                status: 'active',
                days: [{ dayIndex: 0, label: 'Day 1', focus: ex.muscleGroup, durationMin: 45, exercises: [newItem] }],
              });
            }
            showToast(`Added ${ex.name} to your active plan`, 'success');
            setCurrentView('client_workout');
          }}
          className="mt-auto w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Add to workout
        </button>
      </main>
    </div>
  );
};

// 4. Client Plan Builder
export const ClientPlanBuilderView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    activeWorkoutPlan,
    workoutPlans,
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
    mealLogs,
    allExercises,
    setSelectedPlanDayIndex,
    setCurrentView,
    showToast,
  } = useApp();
  const [title, setTitle] = useState('4-Day Upper / Lower Split');
  const [goalTag, setGoalTag] = useState('Custom');
  const [level, setLevel] = useState('Intermediate');
  const [days, setDays] = useState<WorkoutPlanDay[]>([
    { dayIndex: 0, label: 'Mon · Upper Push', focus: 'Chest & Shoulders', durationMin: 45, exercises: [...DEFAULT_DAY_EXERCISES] },
  ]);
  const [activeDayIdx, setActiveDayIdx] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerDifficulty, setPickerDifficulty] = useState<'All' | ExerciseDifficulty>('All');
  const [pickerMuscle, setPickerMuscle] = useState('All');
  const [saving, setSaving] = useState(false);
  const [aiFilling, setAiFilling] = useState(false);

  const currentDay = days[activeDayIdx] || days[0];

  const pickerExercises = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return allExercises.filter((ex) => {
      const okDiff = pickerDifficulty === 'All' || ex.difficulty === pickerDifficulty;
      const okMuscle = pickerMuscle === 'All' || ex.targetMuscles.includes(pickerMuscle) || ex.muscleGroup === pickerMuscle;
      const okQuery =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        ex.muscleGroup.toLowerCase().includes(q) ||
        ex.targetMuscles.some((tm) => tm.toLowerCase().includes(q));
      return okDiff && okMuscle && okQuery;
    });
  }, [allExercises, pickerSearch, pickerDifficulty, pickerMuscle]);

  const handleAddDay = () => {
    const idx = days.length;
    setDays((prev) => [
      ...prev,
      { dayIndex: idx, label: `Day ${idx + 1}`, focus: 'Full body', durationMin: 45, exercises: [] },
    ]);
    setActiveDayIdx(idx);
  };

  const handleAiAutoFill = async () => {
    setAiFilling(true);
    try {
      const progressContext = buildWorkoutProgressSnapshot({
        profile,
        activeWorkoutPlan,
        workoutPlans,
        workoutSessions,
        progressLogs,
        weeklyCheckIns,
        mealLogs,
      });
      const generated = await generateWorkoutPlanWithAI({
        goal: profile?.goal,
        progressRate: profile?.progressRate,
        activityLevel: profile?.activityLevel,
        trainingType: profile?.trainingType,
        trainingDaysPerWeek: profile?.trainingDaysPerWeek || 4,
        workoutDurationMin: profile?.workoutDurationMin || 45,
        weightKg: profile?.weightKg,
        heightCm: profile?.heightCm,
        bodyFatPct: profile?.bodyFatPct,
        trainingPlace: deriveDefaultTrainingPlace(profile?.trainingType, profile?.trainingPlace),
        injuries: profile?.injuries,
        progressContext,
      });
      setTitle(generated.title);
      setGoalTag(generated.goalTag || 'AI Personalized');
      setLevel(generated.level || 'Intermediate');
      if (generated.days.length > 0) {
        setDays(generated.days);
        setActiveDayIdx(0);
      }
      showToast('Populated plan from your onboarding profile & progress — customize or Save!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not auto-fill plan with AI.', 'error');
    } finally {
      setAiFilling(false);
    }
  };

  const handleSave = async () => {
    if (!firebaseUser || !title.trim()) return;
    setSaving(true);
    try {
      await Promise.all(
        workoutPlans
          .filter((p) => !p.isTemplate && p.ownerId === firebaseUser.uid && p.status === 'active')
          .map((p) => saveWorkoutPlan({ ...p, status: 'draft' }, p.id))
      );
      await saveWorkoutPlan({
        ownerId: firebaseUser.uid,
        title: title.trim(),
        goalTag,
        level,
        weeksCount: 4,
        isTemplate: false,
        status: 'active',
        days,
      });
      setSelectedPlanDayIndex(0);
      showToast('Workout plan saved & activated!', 'success');
      setCurrentView('client_workout');
    } catch {
      showToast('Could not save workout plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCurrentView('client_workout')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">Plan builder</h1>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <button
          type="button"
          disabled={aiFilling}
          onClick={handleAiAutoFill}
          className="w-full min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/60 dark:border-dark-primary/60 px-3.5 flex items-center justify-center gap-2 text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text disabled:opacity-60"
        >
          <Icon name="auto_awesome" className="text-[18px]" />
          <span>{aiFilling ? 'Generating from onboarding info...' : 'Auto-fill with AI from my profile'}</span>
        </button>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Plan name"
          className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 font-headline text-title-md"
        />

        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((d, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActiveDayIdx(i)}
              className={`px-3 py-2 rounded-md text-label-md whitespace-nowrap border ${
                i === activeDayIdx
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              {d.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleAddDay}
            className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md whitespace-nowrap"
          >
            + Add day
          </button>
        </div>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={currentDay.label}
              onChange={(e) =>
                setDays((prev) => prev.map((d, i) => (i === activeDayIdx ? { ...d, label: e.target.value } : d)))
              }
              placeholder="Day label"
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
            <input
              type="text"
              value={currentDay.focus}
              onChange={(e) =>
                setDays((prev) => prev.map((d, i) => (i === activeDayIdx ? { ...d, focus: e.target.value } : d)))
              }
              placeholder="Muscle focus"
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
          </div>

          {currentDay.exercises.map((ex, ei) => {
            const videoSource = ex.videoSource || 'calotrix_3d';
            return (
              <div
                key={`${ex.name}-${ei}`}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between">
                  <p className="font-medium text-body-md">{ex.name}</p>
                  <button
                    type="button"
                    onClick={() =>
                      setDays((prev) =>
                        prev.map((d, i) =>
                          i === activeDayIdx
                            ? { ...d, exercises: d.exercises.filter((_, idx) => idx !== ei) }
                            : d
                        )
                      )
                    }
                    aria-label="Remove exercise"
                    className="text-light-text-secondary dark:text-dark-text-secondary"
                  >
                    <Icon name="close" className="text-[18px]" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-label-sm">
                    Sets
                    <input
                      type="number"
                      value={ex.sets}
                      onChange={(e) =>
                        setDays((prev) =>
                          prev.map((d, i) =>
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
                        setDays((prev) =>
                          prev.map((d, i) =>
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
                        setDays((prev) =>
                          prev.map((d, i) =>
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

                <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
                  <div className="grid grid-cols-2 p-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
                    <button
                      type="button"
                      onClick={() =>
                        setDays((prev) =>
                          prev.map((d, i) =>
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
                        setDays((prev) =>
                          prev.map((d, i) =>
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
                      setDays((prev) =>
                        prev.map((d, i) =>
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
                    placeholder="Optional video URL (YouTube or MP4)"
                    className="w-full rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                  />
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
          >
            + Add exercise from library
          </button>

          {pickerOpen && (
            <div className="flex flex-col gap-2 pt-2 border-t border-light-border dark:border-dark-border">
              <input
                type="search"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="Search 170+ exercises..."
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
              />
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {DIFFICULTY_FILTERS.map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => setPickerDifficulty(diff)}
                    className={`px-2 py-1 rounded-sm text-label-sm border whitespace-nowrap ${
                      pickerDifficulty === diff
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                    }`}
                  >
                    {diff === 'All' ? 'All levels' : diff}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {['All', ...ALL_TARGET_MUSCLES].map((tm) => (
                  <button
                    key={tm}
                    type="button"
                    onClick={() => setPickerMuscle(tm)}
                    className={`px-2 py-1 rounded-sm text-label-sm border whitespace-nowrap ${
                      pickerMuscle === tm
                        ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                    }`}
                  >
                    {tm === 'All' ? 'All muscles' : tm}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-1.5 max-h-[300px] overflow-y-auto">
                {pickerExercises.slice(0, 40).map((libEx) => (
                  <button
                    key={libEx.id}
                    type="button"
                    onClick={() => {
                      setDays((prev) =>
                        prev.map((d, i) =>
                          i === activeDayIdx
                            ? {
                                ...d,
                                exercises: [
                                  ...d.exercises,
                                  {
                                    exerciseId: libEx.id,
                                    name: libEx.name,
                                    muscleGroup: libEx.muscleGroup,
                                    sets: 3,
                                    reps: '10-12',
                                    restSec: 90,
                                    videoSource: libEx.clipId ? 'calotrix_3d' : 'trainer',
                                  },
                                ],
                              }
                            : d
                        )
                      );
                      setPickerOpen(false);
                    }}
                    className="p-2.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-md flex justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">{libEx.name}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                        {libEx.difficulty} · {libEx.targetMuscles.slice(0, 3).join(', ')}
                      </p>
                    </div>
                    <span className="text-light-text-secondary dark:text-dark-text-secondary shrink-0">{libEx.muscleGroup}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
