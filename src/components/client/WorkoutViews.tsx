import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { ALL_TARGET_MUSCLES } from '../../data/catalog.ts';
import { ALL_EXERCISE_CATEGORIES } from '../../data/exercises.ts';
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
  EquipmentProfile,
  ExerciseDef,
  ExerciseDifficulty,
  ExerciseVideoAngle,
  ExerciseVideoGender,
  PlanExercise,
  SessionExerciseLog,
  WorkoutExperienceLevel,
  WorkoutPlan,
  WorkoutPlanDay,
  WorkoutPlanIntelligenceMeta,
} from '../../types/calotrix.ts';
import {
  getAvailableExerciseMediaOptions,
  hasVerifiedExerciseDemo,
  resolveExerciseVideoVariant,
  resolvePlayableExerciseVideoUrl,
} from '../../utils/exerciseMedia.ts';
import { dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import { FITNESS_GOAL_META, TRAINING_TYPE_META } from '../../utils/nutritionCalculator.ts';
import {
  analyzeWorkoutProgression,
  buildDeloadAdjustedDays,
  EQUIPMENT_PROFILE_LABELS,
  EXPERIENCE_PROGRAMMING_PROFILES,
  experienceModeToDisplayLabel,
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
  isExerciseCompatibleWithEquipment,
  normalizeEquipmentProfile,
  normalizeExperienceMode,
  searchAndFilterExercises,
  validateWorkoutPlanQuality,
} from '../../utils/workoutIntelligence.ts';
import {
  buildWorkoutProgressSnapshot,
  deriveDefaultTrainingPlace,
  getWeeklyWorkoutPlanStatus,
} from '../../utils/workoutProgress.ts';
import { ClientBottomNav, ConfirmDialog, EmptyState, Icon } from '../shared/CommonUI.tsx';
import { MuscleActivationMap } from './MuscleActivationMap.tsx';
import { hapticImpact } from '../../lib/haptics.ts';

const DEFAULT_DAY_EXERCISES: PlanExercise[] = [
  { exerciseId: 'ex-bench-press', name: 'Bench press (barbell)', muscleGroup: 'Chest', category: 'Chest', sets: 4, reps: '8-10', restSec: 90, videoSource: 'calotrix_3d' },
  { exerciseId: 'ex-incline-db', name: 'Incline dumbbell press', muscleGroup: 'Chest', category: 'Chest', sets: 3, reps: '10-12', restSec: 90, videoSource: 'calotrix_3d' },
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
  exercise?: Partial<ExerciseDef>;
  exerciseId?: string;
  clipId?: string;
  exerciseName?: string;
  muscleGroup?: string;
  targetMuscles?: string[];
  difficulty?: string;
  equipment?: string;
  trainerVideoUrl?: string;
  defaultSource?: 'calotrix_3d' | 'trainer';
  defaultPresenter?: ExerciseVideoGender;
}> = ({
  exercise,
  exerciseId,
  clipId,
  exerciseName,
  muscleGroup,
  targetMuscles = [],
  difficulty,
  equipment,
  trainerVideoUrl,
  defaultSource,
  defaultPresenter,
}) => {
  const effectiveExercise: Partial<ExerciseDef> = useMemo(
    () => ({
      ...(exercise || {}),
      id: exercise?.id || exerciseId,
      clipId: exercise?.clipId || clipId,
      name: exercise?.name || exerciseName,
      muscleGroup: exercise?.muscleGroup || muscleGroup,
      targetMuscles: exercise?.targetMuscles || targetMuscles,
      difficulty: (exercise?.difficulty || difficulty) as ExerciseDifficulty | undefined,
      equipment: exercise?.equipment || equipment,
      trainerVideoUrl: trainerVideoUrl || exercise?.trainerVideoUrl,
    }),
    [exercise, exerciseId, clipId, exerciseName, muscleGroup, targetMuscles, difficulty, equipment, trainerVideoUrl]
  );

  const mediaAvailability = useMemo(
    () => getAvailableExerciseMediaOptions(effectiveExercise, trainerVideoUrl),
    [effectiveExercise, trainerVideoUrl]
  );

  const [source, setSource] = useState<'calotrix_3d' | 'trainer'>(
    () =>
      defaultSource ||
      (mediaAvailability.hasVerified3d ? 'calotrix_3d' : mediaAvailability.hasTrainerVideo ? 'trainer' : 'calotrix_3d')
  );
  const [presenter, setPresenter] = useState<ExerciseVideoGender>(
    () => defaultPresenter || mediaAvailability.availableGenders[0] || 'male'
  );
  const [angle, setAngle] = useState<ExerciseVideoAngle>('default');
  const [playableUrl, setPlayableUrl] = useState<string | null>(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    setVideoFailed(false);
    setSource(
      defaultSource ||
        (mediaAvailability.hasVerified3d ? 'calotrix_3d' : mediaAvailability.hasTrainerVideo ? 'trainer' : 'calotrix_3d')
    );
    setPresenter(defaultPresenter || mediaAvailability.availableGenders[0] || 'male');
    setAngle('default');
  }, [
    effectiveExercise.id,
    effectiveExercise.clipId,
    trainerVideoUrl,
    defaultSource,
    defaultPresenter,
    mediaAvailability.hasVerified3d,
    mediaAvailability.hasTrainerVideo,
  ]);

  const resolvedVariant = useMemo(
    () =>
      resolveExerciseVideoVariant({
        exercise: effectiveExercise,
        source,
        gender: presenter,
        angle,
        trainerVideoUrl,
      }),
    [effectiveExercise, source, presenter, angle, trainerVideoUrl]
  );

  useEffect(() => {
    let cancelled = false;
    setVideoFailed(false);
    if (resolvedVariant.status !== 'ready' || !resolvedVariant.rawUrl) {
      setPlayableUrl(null);
      setResolvingUrl(false);
      return;
    }
    if (!resolvedVariant.requiresStorageResolution) {
      setPlayableUrl(resolvedVariant.rawUrl);
      setResolvingUrl(false);
      return;
    }
    setResolvingUrl(true);
    resolvePlayableExerciseVideoUrl(resolvedVariant.rawUrl)
      .then((url) => {
        if (!cancelled) {
          setPlayableUrl(url);
          if (!url) setVideoFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlayableUrl(null);
          setVideoFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setResolvingUrl(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedVariant]);

  const displayName = effectiveExercise.name;
  const displayGroup = effectiveExercise.category || effectiveExercise.muscleGroup;
  const displayTargets = effectiveExercise.targetMuscles || [];

  const renderFallbackCard = (message: string, showTrainerSwitch: boolean) => (
    <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-4 text-center flex flex-col items-center gap-2.5">
      <div className="w-11 h-11 rounded-md bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center">
        <Icon name="fitness_center" className="text-[24px]" />
      </div>
      <div>
        {displayName && <p className="font-headline text-title-md">{displayName}</p>}
        <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
          {message}
        </p>
      </div>
      {(displayGroup || effectiveExercise.difficulty || effectiveExercise.equipment) && (
        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
          {[displayGroup, effectiveExercise.difficulty, effectiveExercise.equipment].filter(Boolean).join(' · ')}
        </p>
      )}
      {displayTargets.length > 0 && (
        <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium">
          Targets: {displayTargets.join(', ')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {videoFailed && (
          <button
            type="button"
            onClick={() => setVideoFailed(false)}
            className="min-h-[38px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
          >
            Retry clip
          </button>
        )}
        {showTrainerSwitch && mediaAvailability.hasTrainerVideo && (
          <button
            type="button"
            onClick={() => setSource('trainer')}
            className="min-h-[38px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
          >
            Switch to Trainer video
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="w-full flex flex-col gap-2.5">
      <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
        <button
          type="button"
          onClick={() => setSource('calotrix_3d')}
          className={`min-h-[38px] rounded-sm text-label-sm font-semibold ${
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
          className={`min-h-[38px] rounded-sm text-label-sm font-semibold ${
            source === 'trainer'
              ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-text-secondary dark:text-dark-text-secondary'
          }`}
        >
          Trainer video
        </button>
      </div>

      {source === 'calotrix_3d' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-label-sm">
          <div className="inline-flex rounded-sm border border-light-border dark:border-dark-border overflow-hidden">
            {(['male', 'female'] as ExerciseVideoGender[]).map((g) => {
              const available = mediaAvailability.availableGenders.includes(g);
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setPresenter(g)}
                  className={`px-2.5 py-1.5 font-medium ${
                    presenter === g
                      ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text font-semibold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised text-light-text-secondary dark:text-dark-text-secondary'
                  } ${!available ? 'opacity-60' : ''}`}
                >
                  {g === 'male' ? 'Male 3D' : 'Female 3D'}
                </button>
              );
            })}
          </div>

          <div className="inline-flex rounded-sm border border-light-border dark:border-dark-border overflow-hidden">
            {(
              [
                { id: 'default', label: 'Standard' },
                { id: 'front', label: 'Front' },
                { id: 'side', label: 'Side' },
              ] as const
            ).map((ang) => {
              const available = mediaAvailability.availableAngles.includes(ang.id);
              return (
                <button
                  key={ang.id}
                  type="button"
                  onClick={() => setAngle(ang.id)}
                  className={`px-2.5 py-1.5 font-medium ${
                    angle === ang.id
                      ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text font-semibold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised text-light-text-secondary dark:text-dark-text-secondary'
                  } ${!available ? 'opacity-60' : ''}`}
                >
                  {ang.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {resolvedVariant.status === 'ready' && !videoFailed ? (
        resolvedVariant.kind === 'youtube' && resolvedVariant.youtubeEmbedUrl ? (
          <div className="flex flex-col gap-1.5">
            <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-light-border dark:border-dark-border">
              <iframe
                src={resolvedVariant.youtubeEmbedUrl}
                title={`${displayName || 'Exercise'} demonstration`}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary text-left">
              {resolvedVariant.label}
            </span>
          </div>
        ) : resolvedVariant.kind === 'video' ? (
          resolvingUrl ? (
            <div className="w-full aspect-video rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Loading video demonstration...
            </div>
          ) : playableUrl ? (
            <div className="flex flex-col gap-1.5">
              <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-light-border dark:border-dark-border">
                <video
                  key={playableUrl}
                  src={playableUrl}
                  loop
                  muted
                  playsInline
                  controls
                  preload="metadata"
                  onError={() => setVideoFailed(true)}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                <span>{resolvedVariant.label}</span>
                <span>{resolvedVariant.isCompressedFormat ? 'Compressed stream' : 'Video stream'}</span>
              </div>
            </div>
          ) : (
            renderFallbackCard(
              'Could not load video clip in this view — follow the muscle map and form guide below.',
              source === 'calotrix_3d'
            )
          )
        ) : playableUrl ? (
          <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-4 text-center flex flex-col items-center gap-2">
            <Icon name="smart_display" className="text-[28px] text-light-primary-text dark:text-dark-primary-text" />
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              External demonstration video linked by trainer
            </p>
            <a
              href={playableUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-light-primary-text dark:text-dark-primary-text text-label-sm font-semibold inline-flex items-center gap-1"
            >
              <span>Open trainer video</span>
              <Icon name="open_in_new" className="text-[14px]" />
            </a>
          </div>
        ) : null
      ) : (
        renderFallbackCard(
          videoFailed
            ? typeof navigator !== 'undefined' && !navigator.onLine
              ? 'Offline right now — reconnect to stream this clip or follow the muscle map and form guide below.'
              : 'Could not load video clip right now — tap Retry or use the muscle map and form guide below.'
            : resolvedVariant.fallbackReason || 'Demonstration clip coming soon — follow the form guide below.',
          source === 'calotrix_3d'
        )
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
    weeklyCheckIns,
    weeklySummaries,
    allExercises,
    setSelectedExercise,
    setCurrentView,
    openPlanBuilder,
    openAiAssistant,
    showToast,
  } = useApp();

  const { canCreatePlans, limits } = useEntitlements();
  const [tab, setTab] = useState<'today' | 'plans' | 'library'>('today');
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [equipmentFilter, setEquipmentFilter] = useState('All');
  const [targetMuscleFilter, setTargetMuscleFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | ExerciseDifficulty>('All');
  const [verified3dOnly, setVerified3dOnly] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [swapExerciseIndex, setSwapExerciseIndex] = useState<number | null>(null);
  const [swappingPlan, setSwappingPlan] = useState(false);
  const [showProgressionDetails, setShowProgressionDetails] = useState(false);
  const [expandedPlanQualityId, setExpandedPlanQualityId] = useState<string | null>(null);
  const [planPendingDelete, setPlanPendingDelete] = useState<WorkoutPlan | null>(null);
  const [deletingPlan, setDeletingPlan] = useState(false);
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

  const activeExperienceMode = normalizeExperienceMode(
    activeWorkoutPlan?.intelligenceMeta?.experienceMode ||
      profile?.experienceLevel ||
      activeWorkoutPlan?.level,
    profile?.activityLevel
  );
  const activeEquipmentProfile = normalizeEquipmentProfile(
    activeWorkoutPlan?.intelligenceMeta?.equipmentProfile || profile?.equipmentProfile,
    profile?.trainingPlace
  );

  const progressionAnalysis = useMemo(
    () =>
      analyzeWorkoutProgression({
        workoutSessions,
        activeWorkoutPlan,
        weeklyCheckIns,
        experienceMode: activeExperienceMode,
        equipmentProfile: activeEquipmentProfile,
        injuries: profile?.injuries,
      }),
    [
      workoutSessions,
      activeWorkoutPlan,
      weeklyCheckIns,
      activeExperienceMode,
      activeEquipmentProfile,
      profile?.injuries,
    ]
  );

  const progressionByExercise = useMemo(() => {
    const map = new Map<string, (typeof progressionAnalysis.exerciseProgressions)[number]>();
    for (const item of progressionAnalysis.exerciseProgressions) {
      map.set(item.exerciseName.toLowerCase(), item);
    }
    return map;
  }, [progressionAnalysis.exerciseProgressions]);

  const swapCandidates = useMemo(() => {
    if (swapExerciseIndex === null || !todayDay?.exercises?.[swapExerciseIndex]) return [];
    const target = todayDay.exercises[swapExerciseIndex];
    const existingNames = todayDay.exercises.map((e) => e.name);
    return findExerciseSubstitutions({
      targetExercise: target,
      catalog: allExercises,
      equipmentProfile: activeEquipmentProfile,
      experienceMode: activeExperienceMode,
      injuries: profile?.injuries,
      excludeNames: existingNames,
      limit: 4,
    });
  }, [swapExerciseIndex, todayDay, allExercises, activeEquipmentProfile, activeExperienceMode, profile?.injuries]);

  const handleApplyInlineSwap = async (candidate: (typeof swapCandidates)[number]) => {
    if (!firebaseUser || !activeWorkoutPlan || swapExerciseIndex === null || !todayDay) return;
    if (activeWorkoutPlan.ownerId !== firebaseUser.uid) {
      showToast('Coach-managed plan: ask your AI Coach or trainer for modifications.', 'info');
      return;
    }
    setSwappingPlan(true);
    try {
      const updatedDays = activeWorkoutPlan.days.map((d, dIdx) => {
        if (dIdx !== safeDayIdx) return d;
        const updatedExercises = d.exercises.map((ex, eIdx) =>
          eIdx === swapExerciseIndex
            ? {
                ...ex,
                exerciseId: candidate.exercise.id,
                name: candidate.exercise.name,
                muscleGroup: candidate.exercise.muscleGroup,
                movementPattern: candidate.movementPattern,
                sets: candidate.suggestedSets,
                reps: candidate.suggestedReps,
                restSec: candidate.suggestedRestSec,
                ...(candidate.exercise.clipId ? { videoSource: 'calotrix_3d' as const } : {}),
              }
            : ex
        );
        return { ...d, exercises: updatedExercises };
      });
      await saveWorkoutPlan({ ...activeWorkoutPlan, days: updatedDays }, activeWorkoutPlan.id);
      setSwapExerciseIndex(null);
      showToast(`Swapped to ${candidate.exercise.name}`, 'success');
    } catch {
      showToast('Could not update active workout plan.', 'error');
    } finally {
      setSwappingPlan(false);
    }
  };

  const handleOpenDeloadPreview = () => {
    if (!activeWorkoutPlan) return;
    const deloadedDays = buildDeloadAdjustedDays(activeWorkoutPlan.days);
    const qualityReport = validateWorkoutPlanQuality(deloadedDays, {
      experienceMode: activeExperienceMode,
      equipmentProfile: activeEquipmentProfile,
      injuries: profile?.injuries,
    });
    openPlanBuilder({
      ...activeWorkoutPlan,
      title: activeWorkoutPlan.title.includes('Deload')
        ? activeWorkoutPlan.title
        : `${activeWorkoutPlan.title} · Deload`,
      days: deloadedDays,
      intelligenceMeta: {
        experienceMode: activeExperienceMode,
        equipmentProfile: activeEquipmentProfile,
        periodizationModel: '1-Week Active Recovery & Deload Microcycle',
        deloadRecommended: true,
        deloadNote: progressionAnalysis.deloadStatus.protocolSummary,
        qualityReport,
      },
    });
  };

  const onboardingGoalLabel = FITNESS_GOAL_META[profile?.goal || 'maintain']?.label || 'Maintain Weight';
  const onboardingStyleLabel =
    TRAINING_TYPE_META[profile?.trainingType || 'strength']?.label || 'Gym / Weights';
  const onboardingDays = profile?.trainingDaysPerWeek ?? 4;
  const onboardingDuration = profile?.workoutDurationMin ?? 45;

  const filteredExercises = useMemo(
    () =>
      searchAndFilterExercises(allExercises, {
        query: libSearch,
        category: muscleFilter,
        targetMuscle: targetMuscleFilter,
        difficulty: difficultyFilter,
        equipmentGroup: equipmentFilter,
        verifiedOnly: verified3dOnly,
      }),
    [allExercises, libSearch, muscleFilter, targetMuscleFilter, difficultyFilter, equipmentFilter, verified3dOnly]
  );

  useEffect(() => {
    setVisibleLimit(30);
  }, [libSearch, muscleFilter, targetMuscleFilter, difficultyFilter, equipmentFilter, verified3dOnly]);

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

  const maxWeeklyTrendVol = Math.max(
    1,
    ...progressionAnalysis.volumeTrends.map((t) => t.totalVolumeKg)
  );

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-headline-lg min-w-0 flex-1 truncate">Workout</h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openAiAssistant({ topic: 'workout' })}
              aria-label="Ask AI workout coach"
              className="min-h-[44px] px-2.5 sm:px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="psychology" className="text-[18px] shrink-0" />
              <span>AI</span>
              <span className="hidden min-[380px]:inline">Coach</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!canCreatePlans && limits.freePlanCount !== null) {
                  showToast('Plan limit reached.', 'error');
                  return;
                }
                openPlanBuilder(null);
              }}
              className="min-h-[44px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="add" className="text-[18px] shrink-0" />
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
              className={`min-h-[40px] py-2 px-2 rounded-sm text-label-md font-semibold whitespace-nowrap truncate ${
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
        {pendingSyncCount > 0 && (
          <div className="rounded-md bg-light-warning/15 dark:bg-dark-warning/15 border border-light-warning/35 dark:border-dark-warning/35 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-label-sm font-semibold text-light-warning dark:text-dark-warning">
              {pendingSyncCount} workout{pendingSyncCount === 1 ? '' : 's'} pending sync
            </span>
          </div>
        )}
        {tab === 'today' && (
          <>
            <div className="grid grid-cols-7 gap-1 min-[390px]:gap-1.5">
              {weekStrip.map((d) => (
                <div
                  key={d.iso}
                  className={`min-w-0 py-2 rounded-md border flex flex-col items-center gap-1 ${
                    d.iso === todayIso
                      ? 'border-light-primary dark:border-dark-primary bg-light-surface dark:bg-dark-surface'
                      : 'border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface'
                  }`}
                >
                  <span className="text-[11px] leading-tight text-light-text-secondary dark:text-dark-text-secondary truncate">
                    {d.dayShort}
                  </span>
                  <span className="font-headline text-label-md tabular-nums">{d.dateNum}</span>
                  <span
                    className={`w-2 h-2 rounded-sm ${
                      d.done ? 'bg-light-success dark:bg-dark-success' : 'bg-light-border dark:bg-dark-border'
                    }`}
                  />
                </div>
              ))}
            </div>

            <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
                <span className="text-label-sm font-semibold uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary">
                  Training experience mode
                </span>
                <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums whitespace-nowrap">
                  {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].setsPerExerciseRange[0]}–
                  {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].setsPerExerciseRange[1]} sets · RPE{' '}
                  {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].rpeRange[0]}–
                  {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].rpeRange[1]}
                </span>
              </div>
              <div className="grid grid-cols-2 min-[420px]:grid-cols-4 gap-1 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
                {(['beginner', 'intermediate', 'advanced', 'custom'] as WorkoutExperienceLevel[]).map(
                  (lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={async () => {
                        if (!firebaseUser || profile?.experienceLevel === lvl) return;
                        await updateUserProfile(firebaseUser.uid, { experienceLevel: lvl });
                        showToast(
                          `Switched default training mode to ${EXPERIENCE_PROGRAMMING_PROFILES[lvl].label}`,
                          'success'
                        );
                      }}
                      className={`min-h-[38px] px-2 rounded-sm text-label-sm font-semibold whitespace-nowrap truncate ${
                        activeExperienceMode === lvl
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      {EXPERIENCE_PROGRAMMING_PROFILES[lvl].label}
                    </button>
                  )
                )}
              </div>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].summary}{' '}
                {EXPERIENCE_PROGRAMMING_PROFILES[activeExperienceMode].recoveryGuidance}
              </p>
            </section>

            {(() => {
              const pendingAdaptive = weeklySummaries.find(
                (w) => w.approvalStatus === 'pending' && w.proposedWorkoutPlanId
              );
              if (!pendingAdaptive) return null;
              return (
                <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                      Weekly adaptive workout draft ready ({pendingAdaptive.workoutAdaptation.targetDaysPerWeek}d/wk)
                    </p>
                    <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                      Your active workout plan stays unchanged until approved.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrentView('client_progress')}
                    className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                  >
                    Review
                  </button>
                </section>
              );
            })()}

            {progressionAnalysis.deloadStatus.recommended && activeWorkoutPlan && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-4 flex flex-col gap-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-label-sm font-semibold text-light-warning dark:text-dark-warning uppercase tracking-wider">
                      {progressionAnalysis.deloadStatus.urgency === 'strongly_recommended'
                        ? 'Deload strongly recommended'
                        : 'Deload check'}
                    </span>
                    <p className="text-body-md font-medium mt-0.5">
                      {progressionAnalysis.deloadStatus.reason}
                    </p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      {progressionAnalysis.deloadStatus.protocolSummary}
                    </p>
                  </div>
                </div>
                {activeWorkoutPlan.ownerId === firebaseUser?.uid && (
                  <button
                    type="button"
                    onClick={handleOpenDeloadPreview}
                    className="self-start min-h-[38px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
                  >
                    Review deload week in builder
                  </button>
                )}
              </section>
            )}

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
                    onClick={() => openPlanBuilder(null)}
                    className="flex-1 min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                  >
                    Open Smart Builder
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
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                      {activeWorkoutPlan.title}
                    </span>
                    <h2 className="font-display text-headline-lg mt-1">
                      {todayDay?.label || 'Today'}
                    </h2>
                    <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      {todayDay
                        ? `${todayDay.focus} · ${todayDay.exercises.length} exercises · ~${todayDay.estimatedDurationMin || todayDay.durationMin} min`
                        : 'Ready to train'}
                    </p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      {experienceModeToDisplayLabel(activeExperienceMode)} · {EQUIPMENT_PROFILE_LABELS[activeEquipmentProfile]}
                      {todayDay?.sessionRpeTarget ? ` · Target RPE ${todayDay.sessionRpeTarget}` : ''}
                    </p>
                  </div>
                  {activeWorkoutPlan.ownerId === firebaseUser?.uid && (
                    <button
                      type="button"
                      onClick={() => openPlanBuilder(activeWorkoutPlan)}
                      className="min-h-[40px] px-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <Icon name="tune" className="text-[16px]" />
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {activeWorkoutPlan.intelligenceMeta?.adaptationNote && (
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary bg-light-surface-raised dark:bg-dark-surface-raised rounded-md px-3 py-2 border border-light-border dark:border-dark-border">
                    {activeWorkoutPlan.intelligenceMeta.adaptationNote}
                  </p>
                )}

                {activeWorkoutPlan.days.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {activeWorkoutPlan.days.map((d, idx) => (
                      <button
                        key={`${d.label}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedPlanDayIndex(idx);
                          setSwapExerciseIndex(null);
                        }}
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
                  {(todayDay?.exercises || DEFAULT_DAY_EXERCISES).map((ex, i) => {
                    const progTip = progressionByExercise.get(ex.name.toLowerCase());
                    const isSwapping = swapExerciseIndex === i;
                    return (
                      <li key={`${ex.name}-${i}`} className="py-3 flex flex-col gap-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-body-md font-medium">{ex.name}</p>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                              {ex.sets} sets × {ex.reps} reps · Rest {ex.restSec}s
                              {ex.rpeTarget ? ` · RPE ${ex.rpeTarget}` : ''}
                              {ex.rirTarget !== undefined ? ` · ${ex.rirTarget} RIR` : ''}
                              {ex.videoUrl ? ' · Video linked' : ''}
                            </p>
                            {progTip && (
                              <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text mt-0.5 tabular-nums">
                                Next: {progTip.suggestedTarget} ({progTip.actionLabel})
                              </p>
                            )}
                            {ex.whySelected && (
                              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                                {ex.whySelected}
                              </p>
                            )}
                            {ex.notes && (
                              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                                {ex.notes}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setSwapExerciseIndex(isSwapping ? null : i)}
                              className="min-h-[36px] px-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary hover:text-light-primary-text dark:hover:text-dark-primary-text font-medium whitespace-nowrap"
                            >
                              {isSwapping ? 'Close' : 'Swap'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const found =
                                  allExercises.find(
                                    (e) =>
                                      (ex.exerciseId && e.id === ex.exerciseId) ||
                                      e.name.toLowerCase() === ex.name.toLowerCase()
                                  ) || allExercises[0];
                                setSelectedExercise(
                                  ex.videoUrl ? { ...found, trainerVideoUrl: ex.videoUrl } : found
                                );
                                setCurrentView('client_exercise_detail');
                              }}
                              className="min-h-[36px] px-2 text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold whitespace-nowrap"
                            >
                              Guide
                            </button>
                          </div>
                        </div>

                        {isSwapping && (
                          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-label-sm font-semibold">
                                Smart Substitutes ({EQUIPMENT_PROFILE_LABELS[activeEquipmentProfile]})
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  openAiAssistant({
                                    topic: 'workout',
                                    contextExerciseName: ex.name,
                                    contextDayIndex: safeDayIdx,
                                    initialPrompt: `What exercises can replace ${ex.name}?`,
                                  })
                                }
                                className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                              >
                                Ask AI Coach
                              </button>
                            </div>
                            {swapCandidates.length === 0 ? (
                              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                                No extra substitutes available for current equipment filters — ask AI Coach for custom modifications.
                              </p>
                            ) : (
                              <div className="flex flex-col gap-1.5">
                                {swapCandidates.map((cand) => (
                                  <div
                                    key={cand.exercise.id}
                                    className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-2.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-label-md font-medium truncate">
                                        {cand.exercise.name}
                                      </p>
                                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                                        {cand.stimulusMatchLabel} · {cand.exercise.equipment}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={swappingPlan}
                                      onClick={() => handleApplyInlineSwap(cand)}
                                      className="min-h-[36px] px-3 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0 whitespace-nowrap"
                                    >
                                      Replace
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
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

            {/* Progression, PRs & Volume Trends */}
            <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => setShowProgressionDetails((v) => !v)}
                className="w-full flex items-center justify-between text-left gap-2"
              >
                <div>
                  <h2 className="font-headline text-title-md">Progression & Readiness</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {progressionAnalysis.prHistory.length} tracked lifts ·{' '}
                    {progressionAnalysis.plateaus.length > 0
                      ? `${progressionAnalysis.plateaus.length} plateau check`
                      : 'Progressive overload active'}
                    {progressionAnalysis.avgRecentRpe
                      ? ` · Avg RPE ${progressionAnalysis.avgRecentRpe}`
                      : ''}
                  </p>
                </div>
                <Icon name={showProgressionDetails ? 'expand_less' : 'expand_more'} />
              </button>

              {showProgressionDetails && (
                <div className="flex flex-col gap-3 pt-2 border-t border-light-border dark:border-dark-border">
                  {progressionAnalysis.volumeTrends.length > 0 ? (
                    <div>
                      <p className="text-label-sm font-semibold mb-1.5">Weekly training volume</p>
                      <div className="grid grid-cols-4 gap-2">
                        {progressionAnalysis.volumeTrends.slice(-4).map((wk) => {
                          const pct = Math.max(
                            12,
                            Math.round((wk.totalVolumeKg / maxWeeklyTrendVol) * 100)
                          );
                          return (
                            <div
                              key={wk.weekStartIso}
                              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2 flex flex-col gap-1"
                            >
                              <div className="h-10 flex items-end">
                                <div
                                  style={{ height: `${pct}%` }}
                                  className="w-full rounded-sm bg-light-primary/80 dark:bg-dark-primary/80"
                                />
                              </div>
                              <p className="text-label-sm font-semibold tabular-nums truncate">
                                {wk.totalVolumeKg >= 1000
                                  ? `${(wk.totalVolumeKg / 1000).toFixed(1)}t`
                                  : `${wk.totalVolumeKg}kg`}
                              </p>
                              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary truncate">
                                {wk.weekLabel}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      Complete your first workout session to unlock automated PR history, weekly volume trends, and progressive overload targets.
                    </p>
                  )}

                  {progressionAnalysis.prHistory.length > 0 && (
                    <div>
                      <p className="text-label-sm font-semibold mb-1">Personal records (Est. 1RM)</p>
                      <div className="divide-y divide-light-border dark:divide-dark-border">
                        {progressionAnalysis.prHistory.slice(0, 4).map((pr) => (
                          <div
                            key={pr.exerciseName}
                            className="py-1.5 flex items-center justify-between text-label-sm gap-2"
                          >
                            <span className="truncate font-medium">{pr.exerciseName}</span>
                            <span className="tabular-nums text-light-text-secondary dark:text-dark-text-secondary shrink-0">
                              {pr.bestWeightKg > 0
                                ? `${pr.bestWeightKg} kg × ${pr.bestReps} (E1RM ${pr.estimated1RmKg} kg)`
                                : `${pr.bestReps} reps`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {progressionAnalysis.plateaus.length > 0 && (
                    <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-warning/45 dark:border-dark-warning/45 p-2.5 flex flex-col gap-1">
                      <p className="text-label-sm font-semibold text-light-warning dark:text-dark-warning">
                        Plateau detection
                      </p>
                      {progressionAnalysis.plateaus.map((pl) => (
                        <p
                          key={pl.exerciseName}
                          className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
                        >
                          {pl.detail} {pl.suggestedFix}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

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
                      <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/35 dark:border-dark-primary/35 px-2.5 py-1.5 text-label-sm">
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
            <button
              type="button"
              onClick={() => {
                if (!canCreatePlans && limits.freePlanCount !== null) {
                  showToast('Plan limit reached.', 'error');
                  return;
                }
                openPlanBuilder(null);
              }}
              className="w-full min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Icon name="auto_awesome" className="text-[18px]" />
              <span>Create or generate plan in Smart Builder</span>
            </button>

            {workoutPlans.filter((p) => !p.isTemplate).length === 0 ? (
              <EmptyState
                icon="fitness_center"
                title={
                  autoGeneratingWorkoutPlan
                    ? 'Preparing your weekly workout plan...'
                    : 'No custom workout plans yet'
                }
                description="Generate a schedule matched to your equipment and experience level, or build a custom split day by day."
                actionLabel="Open Smart Builder"
                onAction={() => openPlanBuilder(null)}
              />
            ) : (
              <>
                {workoutPlans
                  .filter((p) => !p.isTemplate)
                  .map((plan) => {
                    const pExpMode = normalizeExperienceMode(
                      plan.intelligenceMeta?.experienceMode || plan.level
                    );
                    const pEq = normalizeEquipmentProfile(plan.intelligenceMeta?.equipmentProfile);
                    const qualityReport =
                      plan.intelligenceMeta?.qualityReport ||
                      validateWorkoutPlanQuality(plan.days, {
                        experienceMode: pExpMode,
                        equipmentProfile: pEq,
                        targetDaysPerWeek: plan.days.length,
                      });
                    const isExpanded = expandedPlanQualityId === plan.id;

                    return (
                      <div
                        key={plan.id}
                        className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                              {plan.status === 'active' ? 'Active plan' : plan.goalTag || 'Plan'} ·{' '}
                              {experienceModeToDisplayLabel(pExpMode)}
                            </span>
                            <h2 className="font-headline text-title-md">{plan.title}</h2>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                              {plan.days.length} days/wk · ~{qualityReport.estimatedAvgDurationMin} min ·{' '}
                              {EQUIPMENT_PROFILE_LABELS[pEq]}
                              {plan.startDate ? ` · Starts ${plan.startDate}` : ''}
                            </p>
                          </div>
                          {plan.ownerId === firebaseUser?.uid && (
                            <button
                              type="button"
                              onClick={() => setPlanPendingDelete(plan)}
                              aria-label="Delete plan"
                              className="w-10 h-10 rounded-md flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                            >
                              <Icon name="delete_outline" />
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedPlanQualityId(isExpanded ? null : plan.id)}
                          className="text-left text-label-sm text-light-text-secondary dark:text-dark-text-secondary flex items-center justify-between bg-light-surface-raised dark:bg-dark-surface-raised rounded-sm px-2.5 py-1.5 border border-light-border dark:border-dark-border"
                        >
                          <span className="tabular-nums">
                            Quality check: {qualityReport.statusLabel} · {qualityReport.weeklySetsTotal} weekly sets
                          </span>
                          <Icon name={isExpanded ? 'expand_less' : 'expand_more'} className="text-[18px]" />
                        </button>

                        {isExpanded && (
                          <div className="flex flex-col gap-2 text-label-sm bg-light-surface-raised dark:bg-dark-surface-raised rounded-md p-3 border border-light-border dark:border-dark-border">
                            {plan.intelligenceMeta?.periodizationModel && (
                              <p className="text-light-text-secondary dark:text-dark-text-secondary">
                                <span className="font-semibold text-light-text-primary dark:text-dark-text-primary">
                                  Programming:{' '}
                                </span>
                                {plan.intelligenceMeta.periodizationModel}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                              {Object.entries(qualityReport.weeklyVolumeByMuscle).map(([mg, sets]) => (
                                <span key={mg}>
                                  {mg}: <strong className="text-light-text-primary dark:text-dark-text-primary">{sets}</strong> sets
                                </span>
                              ))}
                            </div>
                            <ul className="flex flex-col gap-1">
                              {qualityReport.checks.map((chk) => (
                                <li key={chk.id} className="flex items-start gap-1.5">
                                  <Icon
                                    name={chk.status === 'pass' ? 'check_circle' : 'warning'}
                                    className={`text-[15px] mt-0.5 shrink-0 ${
                                      chk.status === 'pass'
                                        ? 'text-light-success dark:text-dark-success'
                                        : 'text-light-warning dark:text-dark-warning'
                                    }`}
                                  />
                                  <span className="text-light-text-secondary dark:text-dark-text-secondary">
                                    <strong className="text-light-text-primary dark:text-dark-text-primary">
                                      {chk.label}:
                                    </strong>{' '}
                                    {chk.detail}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        <div className="flex gap-2">
                          {plan.ownerId === firebaseUser?.uid && (
                            <button
                              type="button"
                              onClick={() => openPlanBuilder(plan)}
                              className="min-h-[40px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium whitespace-nowrap"
                            >
                              Edit
                            </button>
                          )}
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
                    );
                  })}
              </>
            )}
          </div>
        )}

        {tab === 'library' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {filteredExercises.length} of {allExercises.length} exercises
              </span>
              {(muscleFilter !== 'All' ||
                targetMuscleFilter !== 'All' ||
                difficultyFilter !== 'All' ||
                equipmentFilter !== 'All' ||
                verified3dOnly ||
                libSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setLibSearch('');
                    setMuscleFilter('All');
                    setEquipmentFilter('All');
                    setTargetMuscleFilter('All');
                    setDifficultyFilter('All');
                    setVerified3dOnly(false);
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
              placeholder="Search exercise name, alias (e.g. OHP, DB RDL), muscle, or gear..."
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 text-body-md"
            />

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {['All', ...ALL_EXERCISE_CATEGORIES].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMuscleFilter(cat)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-md text-label-sm border whitespace-nowrap ${
                    muscleFilter === cat
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={equipmentFilter}
                onChange={(e) => setEquipmentFilter(e.target.value)}
                aria-label="Filter by equipment"
                className="w-full min-w-0 min-h-[40px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
              >
                {EQUIPMENT_GROUP_FILTERS.map((eq) => (
                  <option key={eq} value={eq}>
                    {eq === 'All' ? 'All equipment' : eq}
                  </option>
                ))}
              </select>

              <select
                value={targetMuscleFilter}
                onChange={(e) => setTargetMuscleFilter(e.target.value)}
                aria-label="Filter by target muscle"
                className="w-full min-w-0 min-h-[40px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
              >
                <option value="All">Any target muscle</option>
                {ALL_TARGET_MUSCLES.map((tm) => (
                  <option key={tm} value={tm}>
                    {tm}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                {DIFFICULTY_FILTERS.map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => setDifficultyFilter(diff)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap ${
                      difficultyFilter === diff
                        ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                        : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                    }`}
                  >
                    {diff === 'All' ? 'All levels' : diff}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setVerified3dOnly((v) => !v)}
                className={`min-h-[36px] px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap inline-flex items-center gap-1 ${
                  verified3dOnly
                    ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                <Icon name="play_circle" className="text-[15px]" />
                <span>3D demo only</span>
              </button>
            </div>

            {filteredExercises.slice(0, visibleLimit).map((ex) => {
              const hasDemo = hasVerifiedExerciseDemo(ex);
              const q = libSearch.trim().toLowerCase();
              const matchedAlias =
                q && (ex.aliases || []).find((al) => al.toLowerCase().includes(q));
              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => {
                    setSelectedExercise(ex);
                    setCurrentView('client_exercise_detail');
                  }}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 text-left flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-headline text-title-md">{ex.name}</p>
                      {hasDemo && (
                        <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-0.5">
                          <Icon name="play_circle" className="text-[14px]" />
                          <span>3D demo</span>
                        </span>
                      )}
                    </div>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                      {ex.category || ex.muscleGroup} · {ex.equipment} · {ex.difficulty}
                    </p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate mt-0.5">
                      Primary: {ex.primaryMuscle || ex.targetMuscles[0] || ex.muscleGroup}
                      {matchedAlias ? ` · Alias: ${matchedAlias}` : ''}
                    </p>
                  </div>
                  <Icon name="chevron_right" className="shrink-0 text-light-text-secondary dark:text-dark-text-secondary" />
                </button>
              );
            })}

            {filteredExercises.length > visibleLimit && (
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 30)}
                className="w-full min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text"
              >
                Show more ({filteredExercises.length - visibleLimit} remaining)
              </button>
            )}
          </div>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(planPendingDelete)}
        title="Delete workout plan?"
        description={
          planPendingDelete
            ? `Permanently delete "${planPendingDelete.title}"? Past completed workout logs will remain in your history.`
            : ''
        }
        confirmLabel="Delete plan"
        busy={deletingPlan}
        onCancel={() => setPlanPendingDelete(null)}
        onConfirm={async () => {
          if (!planPendingDelete) return;
          setDeletingPlan(true);
          try {
            await deleteWorkoutPlan(planPendingDelete.id);
            showToast(`Deleted "${planPendingDelete.title}"`, 'info');
            setPlanPendingDelete(null);
          } catch {
            showToast('Could not delete workout plan.', 'error');
          } finally {
            setDeletingPlan(false);
          }
        }}
      />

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
  // Timers are wall-clock based so they stay correct after the phone locks or the app is
  // backgrounded (WebView intervals are suspended there).
  const elapsedAnchorRef = useRef(Date.now() - (initialDraft?.elapsedSec || 0) * 1000);
  const restEndsAtRef = useRef(0);
  const startRest = (sec: number) => {
    restEndsAtRef.current = sec > 0 ? Date.now() + sec * 1000 : 0;
    setRestSec(Math.max(0, sec));
  };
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

  // Only offer the video toggle when this exercise actually has a verified clip or trainer video.
  const playerMedia = matchedLibEx
    ? getAvailableExerciseMediaOptions(matchedLibEx, matchedPlanEx?.videoUrl || matchedLibEx.trainerVideoUrl)
    : null;
  const playerHasMedia = Boolean(playerMedia?.hasVerified3d || playerMedia?.hasTrainerVideo);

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
          startRest(defaultRest);
          void hapticImpact('medium');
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
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="close" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
            Exercise {exIndex + 1} of {exLogs.length}
          </p>
          <p className="font-headline text-title-md tabular-nums">
            {mins}:{secs}
          </p>
          {(!isOnline || pendingSyncCount > 0) && (
            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold max-w-full truncate">
              {!isOnline ? 'Offline draft active' : `${pendingSyncCount} pending sync`}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleFinish}
          className="min-h-[44px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md shrink-0 whitespace-nowrap"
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
                elapsedAnchorRef.current = Date.now();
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
              {matchedPlanEx?.category || currentEx.muscleGroup}
            </span>
            <h1 className="font-headline text-headline-lg truncate">{currentEx.name}</h1>
            {matchedPlanEx?.whySelected && (
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                {matchedPlanEx.whySelected}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {playerHasMedia && (
            <button
              type="button"
              onClick={() => setShowVideo((v) => !v)}
              className={`min-h-[40px] px-3 py-2 rounded-md border text-label-sm font-medium inline-flex items-center gap-1 ${
                showVideo
                  ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text'
                  : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
              }`}
            >
              <Icon name="play_circle" className="text-[16px]" />
              <span>Video</span>
            </button>
            )}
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
              className="min-h-[40px] px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
            >
              Form guide
            </button>
          </div>
        </div>

        {showVideo && playerHasMedia && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3">
            <ExerciseVideoPanel
              exercise={matchedLibEx}
              exerciseId={matchedLibEx.id}
              clipId={matchedLibEx.clipId}
              exerciseName={matchedLibEx.name}
              muscleGroup={matchedLibEx.muscleGroup}
              targetMuscles={matchedLibEx.targetMuscles}
              difficulty={matchedLibEx.difficulty}
              equipment={matchedLibEx.equipment}
              trainerVideoUrl={matchedPlanEx?.videoUrl || matchedLibEx.trainerVideoUrl}
              defaultSource={matchedPlanEx?.videoSource}
              defaultPresenter={matchedPlanEx?.preferredPresenter}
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
              onClick={() => startRest(restSec + 30)}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              +30s
            </button>
            <button
              type="button"
              onClick={() => {
                restSkippedRef.current = true;
                startRest(0);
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
  const {
    firebaseUser,
    selectedExercise,
    setSelectedExercise,
    activeWorkoutPlan,
    selectedPlanDayIndex,
    allExercises,
    setCurrentView,
    openAiAssistant,
    showToast,
  } = useApp();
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

  const resolvedTrainerUrl = matchedPlanExercise?.videoUrl || ex.trainerVideoUrl || '';
  const mediaAvailability = useMemo(
    () => getAvailableExerciseMediaOptions(ex, resolvedTrainerUrl),
    [ex, resolvedTrainerUrl]
  );

  const [mediaTab, setMediaTab] = useState<'diagram' | 'video'>(
    () => (mediaAvailability.hasVerified3d || mediaAvailability.hasTrainerVideo ? 'video' : 'diagram')
  );
  const [targetDayIdx, setTargetDayIdx] = useState<number>(selectedPlanDayIndex || 0);

  useEffect(() => {
    setMediaTab(
      mediaAvailability.hasVerified3d || mediaAvailability.hasTrainerVideo ? 'video' : 'diagram'
    );
  }, [ex.id, mediaAvailability.hasVerified3d, mediaAvailability.hasTrainerVideo]);

  useEffect(() => {
    if (activeWorkoutPlan?.days?.length) {
      setTargetDayIdx(Math.min(selectedPlanDayIndex || 0, activeWorkoutPlan.days.length - 1));
    }
  }, [activeWorkoutPlan?.days?.length, selectedPlanDayIndex]);

  const alternativeExercises = useMemo(() => {
    const ids = ex.alternatives || [];
    if (ids.length === 0) return [];
    const byId = new Map(allExercises.map((item) => [item.id, item]));
    return ids.map((id) => byId.get(id)).filter((item): item is ExerciseDef => Boolean(item));
  }, [ex.alternatives, allExercises]);

  const canModifyActivePlan = Boolean(
    firebaseUser && activeWorkoutPlan && activeWorkoutPlan.ownerId === firebaseUser.uid && activeWorkoutPlan.days.length > 0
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
        <h1 className="font-headline text-title-md">Exercise guide</h1>
        <div className="w-11" />
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setMediaTab('diagram')}
            className={`min-h-[40px] rounded-sm text-label-md font-semibold ${
              mediaTab === 'diagram' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Muscle map
          </button>
          <button
            type="button"
            onClick={() => setMediaTab('video')}
            className={`min-h-[40px] rounded-sm text-label-md font-semibold ${
              mediaTab === 'video' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Video demo
          </button>
        </div>

        <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col items-center justify-center gap-3">
          {mediaTab === 'video' ? (
            <ExerciseVideoPanel
              exercise={ex}
              exerciseId={ex.id}
              clipId={ex.clipId}
              exerciseName={ex.name}
              muscleGroup={ex.muscleGroup}
              targetMuscles={ex.targetMuscles}
              difficulty={ex.difficulty}
              equipment={ex.equipment}
              trainerVideoUrl={resolvedTrainerUrl}
              defaultSource={matchedPlanExercise?.videoSource}
              defaultPresenter={matchedPlanExercise?.preferredPresenter}
            />
          ) : (
            <MuscleActivationMap
              primaryMuscle={ex.primaryMuscle}
              muscleGroup={ex.category || ex.muscleGroup}
              targetMuscles={ex.targetMuscles}
              secondaryMuscleList={ex.secondaryMuscleList}
              secondaryMusclesText={ex.secondaryMuscles}
            />
          )}

          <div className="w-full pt-2.5 border-t border-light-border dark:border-dark-border text-left flex flex-col gap-1">
            <div className="flex items-start justify-between gap-2">
              <p className="font-headline text-headline-lg">{ex.name}</p>
              {mediaAvailability.hasVerified3d && (
                <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text shrink-0 pt-1">
                  Verified 3D
                </span>
              )}
            </div>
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
            {matchedPlanExercise?.whySelected && (
              <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text mt-1">
                In your plan: {matchedPlanExercise.whySelected}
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

        {ex.breathingGuidance && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-1.5">
            <h2 className="font-headline text-title-md">Breathing</h2>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              {ex.breathingGuidance}
            </p>
          </section>
        )}

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-warning dark:text-dark-warning">Common mistakes</h2>
          <ul className="flex flex-col gap-1.5 list-disc pl-5 text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            {ex.commonMistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </section>

        {ex.safetyGuidance && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-1.5">
            <h2 className="font-headline text-title-md">Safety guidance</h2>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              {ex.safetyGuidance}
            </p>
          </section>
        )}

        {alternativeExercises.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
            <h2 className="font-headline text-title-md">Exercise alternatives</h2>
            <div className="divide-y divide-light-border dark:divide-dark-border">
              {alternativeExercises.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => setSelectedExercise(alt)}
                  className="w-full py-2.5 text-left flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-body-md font-medium truncate">{alt.name}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {alt.category || alt.muscleGroup} · {alt.equipment} · {alt.difficulty}
                    </p>
                  </div>
                  <Icon name="chevron_right" className="shrink-0 text-light-text-secondary dark:text-dark-text-secondary" />
                </button>
              ))}
            </div>
          </section>
        )}

        {canModifyActivePlan && activeWorkoutPlan && activeWorkoutPlan.days.length > 1 && (
          <label className="flex flex-col gap-1 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Target workout day
            <select
              value={targetDayIdx}
              onChange={(e) => setTargetDayIdx(Number(e.target.value))}
              className="min-h-[42px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2 text-label-md text-light-text-primary dark:text-dark-text-primary"
            >
              {activeWorkoutPlan.days.map((d, idx) => (
                <option key={`${d.label}-${idx}`} value={idx}>
                  {d.label} ({d.exercises.length} exercises)
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="mt-auto flex gap-2">
          <button
            type="button"
            onClick={() =>
              openAiAssistant({
                topic: 'workout',
                contextExerciseName: ex.name,
                contextDayIndex: selectedPlanDayIndex,
                initialPrompt: `What exercises can replace ${ex.name}?`,
              })
            }
            className="min-h-[48px] px-4 rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 text-light-primary-text dark:text-dark-primary-text font-semibold text-label-md shrink-0 inline-flex items-center gap-1.5"
          >
            <Icon name="swap_horiz" className="text-[18px]" />
            <span>AI swap</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              const newItem: PlanExercise = {
                exerciseId: ex.id,
                name: ex.name,
                muscleGroup: ex.muscleGroup,
                category: ex.category,
                sets: 3,
                reps: '10-12',
                restSec: 90,
                ...(mediaAvailability.hasVerified3d ? { videoSource: 'calotrix_3d' as const } : {}),
                ...(resolvedTrainerUrl ? { videoUrl: resolvedTrainerUrl } : {}),
              };
              if (canModifyActivePlan && activeWorkoutPlan) {
                const updatedDays = activeWorkoutPlan.days.map((d, idx) =>
                  idx === targetDayIdx ? { ...d, exercises: [...d.exercises, newItem] } : d
                );
                await saveWorkoutPlan({ ...activeWorkoutPlan, days: updatedDays }, activeWorkoutPlan.id);
                showToast(`Added ${ex.name} to ${activeWorkoutPlan.days[targetDayIdx]?.label || 'plan'}`, 'success');
              } else {
                await saveWorkoutPlan({
                  ownerId: firebaseUser.uid,
                  title: 'My Custom Split',
                  goalTag: 'Strength',
                  level: 'Intermediate',
                  weeksCount: 4,
                  isTemplate: false,
                  status: 'active',
                  days: [{ dayIndex: 0, label: 'Day 1', focus: ex.category || ex.muscleGroup, durationMin: 45, exercises: [newItem] }],
                });
                showToast(`Added ${ex.name} to your new active plan`, 'success');
              }
              setCurrentView('client_workout');
            }}
            className="flex-1 min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
          >
            Add to workout
          </button>
        </div>
      </main>
    </div>
  );
};

const BUILDER_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const BUILDER_MUSCLES = ['Chest', 'Back', 'Shoulders', 'Legs', 'Arms', 'Core'] as const;
const BUILDER_NL_EXAMPLES = [
  'Create a 5-day hypertrophy workout with chest and back priority, legs twice a week, and 60-minute sessions.',
  'Build a 3-day beginner dumbbell-only full body plan for 40-minute sessions.',
  'Design a 4-day advanced upper/lower strength split with RPE targets.',
];

// 4. Client Plan Builder (Unified Manual + Experience Modes + Natural Language + AI Smart Builder)
export const ClientPlanBuilderView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    activeWorkoutPlan,
    editingWorkoutPlan,
    setEditingWorkoutPlan,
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

  const initialExperience = normalizeExperienceMode(
    editingWorkoutPlan?.intelligenceMeta?.experienceMode ||
      profile?.experienceLevel ||
      editingWorkoutPlan?.level,
    profile?.activityLevel
  );
  const initialEquipment = normalizeEquipmentProfile(
    editingWorkoutPlan?.intelligenceMeta?.equipmentProfile || profile?.equipmentProfile,
    profile?.trainingPlace
  );

  const [editingPlanId, setEditingPlanId] = useState<string | undefined>(
    editingWorkoutPlan?.id
  );
  const [title, setTitle] = useState(
    editingWorkoutPlan?.title || '4-Day Upper / Lower Split'
  );
  const [goalTag, setGoalTag] = useState(editingWorkoutPlan?.goalTag || 'Hypertrophy');
  const [experienceMode, setExperienceMode] =
    useState<WorkoutExperienceLevel>(initialExperience);
  const [equipmentProfile, setEquipmentProfile] =
    useState<EquipmentProfile>(initialEquipment);
  const [preferredStyle, setPreferredStyle] = useState(
    editingWorkoutPlan?.intelligenceMeta?.preferredStyle || 'Hypertrophy'
  );
  const [targetDaysPerWeek, setTargetDaysPerWeek] = useState<number>(
    editingWorkoutPlan?.days?.length || profile?.trainingDaysPerWeek || 4
  );
  const [targetDurationMin, setTargetDurationMin] = useState<number>(
    editingWorkoutPlan?.days?.[0]?.durationMin || profile?.workoutDurationMin || 45
  );
  const [availableDays, setAvailableDays] = useState<string[]>(
    editingWorkoutPlan?.intelligenceMeta?.availableDays ||
      profile?.preferredWorkoutDays || ['Mon', 'Tue', 'Thu', 'Fri']
  );
  const [musclePriorities, setMusclePriorities] = useState<string[]>(
    editingWorkoutPlan?.intelligenceMeta?.musclePriorities ||
      profile?.musclePriorities || []
  );
  const [injuriesNote, setInjuriesNote] = useState(profile?.injuries || '');
  const [dislikedInput, setDislikedInput] = useState('');
  const [preferredInput, setPreferredInput] = useState('');
  const [readiness, setReadiness] = useState<'fresh' | 'moderate' | 'fatigued'>('moderate');
  const [naturalLanguagePrompt, setNaturalLanguagePrompt] = useState(
    editingWorkoutPlan?.intelligenceMeta?.naturalLanguagePrompt || ''
  );
  const [weeksCount, setWeeksCount] = useState<number>(
    editingWorkoutPlan?.weeksCount || 4
  );
  const [days, setDays] = useState<WorkoutPlanDay[]>(
    editingWorkoutPlan?.days?.length
      ? editingWorkoutPlan.days
      : [
          {
            dayIndex: 0,
            label: 'Mon · Upper Push',
            focus: 'Chest & Shoulders',
            durationMin: 45,
            exercises: [...DEFAULT_DAY_EXERCISES],
          },
        ]
  );

  const [generatedMeta, setGeneratedMeta] = useState<Partial<WorkoutPlanIntelligenceMeta>>(
    editingWorkoutPlan?.intelligenceMeta || {}
  );
  const [activeDayIdx, setActiveDayIdx] = useState(0);
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);
  const [showQualityPanel, setShowQualityPanel] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerDifficulty, setPickerDifficulty] = useState<'All' | ExerciseDifficulty>('All');
  const [pickerMuscle, setPickerMuscle] = useState('All');
  const [respectEquipmentInPicker, setRespectEquipmentInPicker] = useState(true);
  const [swapExerciseIdx, setSwapExerciseIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [aiFilling, setAiFilling] = useState(false);

  const expProfile = EXPERIENCE_PROGRAMMING_PROFILES[experienceMode];
  const currentDay = days[activeDayIdx] || days[0];

  const liveQualityReport = useMemo(
    () =>
      validateWorkoutPlanQuality(days, {
        experienceMode,
        targetDaysPerWeek,
        targetDurationMin,
        goal: profile?.goal,
        equipmentProfile,
        injuries: injuriesNote,
        musclePriorities,
      }),
    [
      days,
      experienceMode,
      targetDaysPerWeek,
      targetDurationMin,
      profile?.goal,
      equipmentProfile,
      injuriesNote,
      musclePriorities,
    ]
  );

  const pickerExercises = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return allExercises.filter((ex) => {
      if (experienceMode === 'beginner' && ex.difficulty === 'Advanced') return false;
      if (
        respectEquipmentInPicker &&
        !isExerciseCompatibleWithEquipment(ex, equipmentProfile)
      ) {
        return false;
      }
      const okDiff = pickerDifficulty === 'All' || ex.difficulty === pickerDifficulty;
      const okMuscle =
        pickerMuscle === 'All' ||
        ex.targetMuscles.includes(pickerMuscle) ||
        ex.muscleGroup === pickerMuscle;
      const okQuery =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        ex.muscleGroup.toLowerCase().includes(q) ||
        ex.equipment.toLowerCase().includes(q) ||
        ex.targetMuscles.some((tm) => tm.toLowerCase().includes(q));
      return okDiff && okMuscle && okQuery;
    });
  }, [
    allExercises,
    pickerSearch,
    pickerDifficulty,
    pickerMuscle,
    experienceMode,
    equipmentProfile,
    respectEquipmentInPicker,
  ]);

  const inlineSwapCandidates = useMemo(() => {
    if (swapExerciseIdx === null || !currentDay?.exercises?.[swapExerciseIdx]) return [];
    const target = currentDay.exercises[swapExerciseIdx];
    return findExerciseSubstitutions({
      targetExercise: target,
      catalog: allExercises,
      equipmentProfile,
      experienceMode,
      injuries: injuriesNote,
      excludeNames: currentDay.exercises.map((e) => e.name),
      limit: 4,
    });
  }, [swapExerciseIdx, currentDay, allExercises, equipmentProfile, experienceMode, injuriesNote]);

  const handleToggleDayTag = (dayShort: string) => {
    setAvailableDays((prev) => {
      const next = prev.includes(dayShort)
        ? prev.filter((d) => d !== dayShort)
        : [...prev, dayShort];
      if (next.length > 0) setTargetDaysPerWeek(next.length);
      return next;
    });
  };

  const handleToggleMusclePriority = (muscle: string) => {
    setMusclePriorities((prev) =>
      prev.includes(muscle) ? prev.filter((m) => m !== muscle) : [...prev, muscle].slice(0, 4)
    );
  };

  const handleAddDay = () => {
    const idx = days.length;
    const dayPrefix = availableDays[idx] ? `${availableDays[idx]} · ` : '';
    setDays((prev) => [
      ...prev,
      {
        dayIndex: idx,
        label: `${dayPrefix}Day ${idx + 1}`,
        focus: 'Full body',
        durationMin: targetDurationMin,
        exercises: [],
      },
    ]);
    setActiveDayIdx(idx);
  };

  const handleRemoveDay = (idx: number) => {
    if (days.length <= 1) return;
    setDays((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((d, newIdx) => ({ ...d, dayIndex: newIdx }))
    );
    setActiveDayIdx((prev) => Math.max(0, Math.min(prev, days.length - 2)));
  };

  const handleQuickFixQuality = () => {
    const fixed = hardenAndValidateWorkoutPlan({
      days,
      experienceMode,
      equipmentProfile,
      injuries: injuriesNote,
      targetDaysPerWeek,
      targetDurationMin,
      goal: profile?.goal,
      musclePriorities,
      catalog: allExercises,
    });
    setDays(fixed.days);
    showToast(
      fixed.autoAdjustments.length > 0
        ? `Applied ${fixed.autoAdjustments.length} plan fix(es)`
        : 'Normalized sets, rest, and movement targets',
      'success'
    );
  };

  const handleAiGenerate = async (overridePrompt?: string) => {
    const activePrompt = (overridePrompt ?? naturalLanguagePrompt).trim();
    if (overridePrompt !== undefined) setNaturalLanguagePrompt(overridePrompt);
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
      const parsedCommaList = (raw: string) =>
        raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10);

      const generated = await generateWorkoutPlanWithAI({
        goal: profile?.goal,
        progressRate: profile?.progressRate,
        activityLevel: profile?.activityLevel,
        trainingType: profile?.trainingType,
        trainingDaysPerWeek: targetDaysPerWeek,
        workoutDurationMin: targetDurationMin,
        weightKg: profile?.weightKg,
        heightCm: profile?.heightCm,
        bodyFatPct: profile?.bodyFatPct,
        trainingPlace: deriveDefaultTrainingPlace(profile?.trainingType, profile?.trainingPlace),
        injuries: injuriesNote || undefined,
        experienceLevel: experienceMode,
        equipmentProfile,
        preferredStyle,
        availableDays: availableDays.length > 0 ? availableDays : undefined,
        musclePriorities: musclePriorities.length > 0 ? musclePriorities : undefined,
        preferredExercises: parsedCommaList(preferredInput),
        dislikedExercises: parsedCommaList(dislikedInput),
        recoveryFeedback: { readiness },
        ...(activePrompt ? { naturalLanguagePrompt: activePrompt } : {}),
        progressContext,
      });

      setTitle(generated.title);
      setGoalTag(generated.goalTag || preferredStyle || 'AI Personalized');
      setWeeksCount(generated.weeksCount || 4);
      if (generated.days.length > 0) {
        setDays(generated.days);
        setActiveDayIdx(0);
      }
      if (generated.intelligenceMeta) {
        setGeneratedMeta(generated.intelligenceMeta);
      }
      showToast(
        `${expProfile.label} plan generated — customize any exercise or Save!`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not generate workout plan with AI.',
        'error'
      );
    } finally {
      setAiFilling(false);
    }
  };

  const handleSave = async () => {
    if (!firebaseUser || !title.trim()) return;
    setSaving(true);
    try {
      const canUpdateExisting =
        Boolean(editingPlanId) &&
        workoutPlans.some(
          (p) => p.id === editingPlanId && p.ownerId === firebaseUser.uid
        );

      const intelligenceMeta: WorkoutPlanIntelligenceMeta = {
        experienceMode,
        equipmentProfile,
        preferredStyle,
        periodizationModel:
          generatedMeta.periodizationModel || expProfile.periodizationModel,
        ...(generatedMeta.coachSummary ? { coachSummary: generatedMeta.coachSummary } : {}),
        ...(generatedMeta.adaptationNote ? { adaptationNote: generatedMeta.adaptationNote } : {}),
        recoveryGuidance: generatedMeta.recoveryGuidance || expProfile.recoveryGuidance,
        ...(typeof generatedMeta.deloadRecommended === 'boolean'
          ? { deloadRecommended: generatedMeta.deloadRecommended }
          : {}),
        ...(generatedMeta.deloadNote ? { deloadNote: generatedMeta.deloadNote } : {}),
        ...(naturalLanguagePrompt.trim()
          ? { naturalLanguagePrompt: naturalLanguagePrompt.trim().slice(0, 400) }
          : {}),
        availableDays: availableDays.slice(0, 7),
        musclePriorities: musclePriorities.slice(0, 8),
        qualityReport: liveQualityReport,
      };

      await Promise.all(
        workoutPlans
          .filter(
            (p) =>
              !p.isTemplate &&
              p.ownerId === firebaseUser.uid &&
              p.status === 'active' &&
              p.id !== (canUpdateExisting ? editingPlanId : undefined)
          )
          .map((p) => saveWorkoutPlan({ ...p, status: 'draft' }, p.id))
      );

      await saveWorkoutPlan(
        {
          ownerId: firebaseUser.uid,
          title: title.trim(),
          goalTag,
          level: experienceModeToDisplayLabel(experienceMode),
          weeksCount,
          isTemplate: false,
          status: 'active',
          days,
          intelligenceMeta,
        },
        canUpdateExisting ? editingPlanId : undefined
      );

      await updateUserProfile(firebaseUser.uid, {
        experienceLevel: experienceMode,
        equipmentProfile,
        preferredWorkoutDays: availableDays.slice(0, 7),
        musclePriorities: musclePriorities.slice(0, 8),
      }).catch(() => {});

      setEditingWorkoutPlan(null);
      setSelectedPlanDayIndex(0);
      showToast(
        canUpdateExisting ? 'Workout plan updated & active!' : 'Workout plan saved & activated!',
        'success'
      );
      setCurrentView('client_workout');
    } catch {
      showToast('Could not save workout plan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setEditingWorkoutPlan(null);
            setCurrentView('client_workout');
          }}
          aria-label="Back"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <h1 className="font-headline text-title-md truncate">
            {editingPlanId ? 'Edit workout plan' : 'Smart workout builder'}
          </h1>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
            {expProfile.label} · {EQUIPMENT_PROFILE_LABELS[equipmentProfile]}
          </p>
        </div>
        <button
          type="button"
          disabled={saving || !title.trim()}
          onClick={handleSave}
          className="min-h-[44px] px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50 shrink-0 whitespace-nowrap"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </header>

      <main className="px-page-margin pb-12 flex-1 flex flex-col gap-4">
        {/* 1. Experience Mode Selector */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
            <span className="text-label-sm font-semibold uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary">
              Experience mode
            </span>
            <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium tabular-nums whitespace-nowrap">
              {expProfile.setsPerExerciseRange[0]}–{expProfile.setsPerExerciseRange[1]} sets · RPE{' '}
              {expProfile.rpeRange[0]}–{expProfile.rpeRange[1]}
            </span>
          </div>
          <div className="grid grid-cols-2 min-[420px]:grid-cols-4 gap-1 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
            {(['beginner', 'intermediate', 'advanced', 'custom'] as WorkoutExperienceLevel[]).map(
              (mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setExperienceMode(mode)}
                  className={`min-h-[38px] px-2 rounded-sm text-label-sm font-semibold whitespace-nowrap truncate ${
                    experienceMode === mode
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {EXPERIENCE_PROGRAMMING_PROFILES[mode].label}
                </button>
              )
            )}
          </div>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            {expProfile.summary}
          </p>
        </section>

        {/* 2. Natural-Language Workout Builder + AI Generator */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label-sm font-semibold uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1">
              <Icon name="auto_awesome" className="text-[16px]" />
              <span>Natural-language AI builder</span>
            </span>
            <button
              type="button"
              onClick={() => setShowAdvancedConfig((v) => !v)}
              className="text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary"
            >
              {showAdvancedConfig ? 'Hide settings' : 'Settings & equipment'}
            </button>
          </div>

          <textarea
            rows={2}
            value={naturalLanguagePrompt}
            onChange={(e) => setNaturalLanguagePrompt(e.target.value)}
            placeholder="Describe your ideal workout (e.g., 5-day hypertrophy with chest & back priority, legs 2×/wk, 60-min sessions)..."
            className="w-full rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md resize-none"
          />

          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {BUILDER_NL_EXAMPLES.map((exPrompt, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setNaturalLanguagePrompt(exPrompt)}
                className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm text-light-text-secondary dark:text-dark-text-secondary whitespace-nowrap shrink-0"
              >
                {i === 0 ? '5-day hypertrophy' : i === 1 ? '3-day beginner dumbbells' : '4-day advanced strength'}
              </button>
            ))}
          </div>

          {showAdvancedConfig && (
            <div className="pt-2.5 border-t border-light-border dark:border-dark-border flex flex-col gap-3">
              <div>
                <label className="text-label-sm font-semibold block mb-1.5">
                  Equipment availability
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(Object.keys(EQUIPMENT_PROFILE_LABELS) as EquipmentProfile[]).map((eq) => (
                    <button
                      key={eq}
                      type="button"
                      onClick={() => setEquipmentProfile(eq)}
                      className={`min-h-[38px] px-2.5 rounded-md border text-label-sm font-medium ${
                        equipmentProfile === eq
                          ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                      }`}
                    >
                      {EQUIPMENT_PROFILE_LABELS[eq]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-label-sm">
                  Training style
                  <select
                    value={preferredStyle}
                    onChange={(e) => setPreferredStyle(e.target.value)}
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                  >
                    <option value="Hypertrophy">Hypertrophy</option>
                    <option value="Strength">Strength</option>
                    <option value="Powerbuilding">Powerbuilding</option>
                    <option value="Fat Loss & Conditioning">Fat Loss & Conditioning</option>
                    <option value="Athletic Mixed">Athletic Mixed</option>
                    <option value="Mobility & Core">Mobility & Core</option>
                  </select>
                </label>
                <label className="min-w-0 text-label-sm">
                  Session duration (min)
                  <select
                    value={targetDurationMin}
                    onChange={(e) => setTargetDurationMin(Number(e.target.value))}
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md tabular-nums"
                  >
                    {[30, 40, 45, 60, 75, 90].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-label-sm font-semibold">Available training days</span>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {targetDaysPerWeek} days/wk
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {BUILDER_WEEKDAYS.map((wd) => {
                    const active = availableDays.includes(wd);
                    return (
                      <button
                        key={wd}
                        type="button"
                        onClick={() => handleToggleDayTag(wd)}
                        className={`min-h-[36px] rounded-sm text-label-sm font-semibold border ${
                          active
                            ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                            : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                        }`}
                      >
                        {wd}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="text-label-sm font-semibold block mb-1">
                  Muscle-group priorities
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {BUILDER_MUSCLES.map((mg) => {
                    const active = musclePriorities.includes(mg);
                    return (
                      <button
                        key={mg}
                        type="button"
                        onClick={() => handleToggleMusclePriority(mg)}
                        className={`min-h-[36px] px-2.5 rounded-sm text-label-sm border ${
                          active
                            ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text font-semibold'
                            : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                        }`}
                      >
                        {mg}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-label-sm">
                  Injuries / restrictions
                  <input
                    type="text"
                    value={injuriesNote}
                    onChange={(e) => setInjuriesNote(e.target.value)}
                    placeholder="e.g., left shoulder, knees"
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  />
                </label>
                <label className="min-w-0 text-label-sm">
                  Recovery readiness
                  <select
                    value={readiness}
                    onChange={(e) => setReadiness(e.target.value as typeof readiness)}
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  >
                    <option value="fresh">Fresh / High readiness</option>
                    <option value="moderate">Moderate / Normal</option>
                    <option value="fatigued">Fatigued / Sore</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-label-sm">
                  Include exercises
                  <input
                    type="text"
                    value={preferredInput}
                    onChange={(e) => setPreferredInput(e.target.value)}
                    placeholder="Comma separated"
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  />
                </label>
                <label className="min-w-0 text-label-sm">
                  Avoid exercises
                  <input
                    type="text"
                    value={dislikedInput}
                    onChange={(e) => setDislikedInput(e.target.value)}
                    placeholder="Comma separated"
                    className="w-full min-w-0 mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  />
                </label>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={aiFilling}
            onClick={() => handleAiGenerate()}
            className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary px-3.5 flex items-center justify-center gap-2 text-label-md font-semibold disabled:opacity-60"
          >
            <Icon name="auto_awesome" className="text-[18px]" />
            <span>
              {aiFilling
                ? `Building ${expProfile.label} plan...`
                : naturalLanguagePrompt.trim()
                  ? 'Generate plan from prompt & settings'
                  : `Auto-fill ${expProfile.label} plan with AI`}
            </span>
          </button>
        </section>

        {/* 3. Plan Title & Metadata */}
        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Plan name"
            className="col-span-2 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 font-headline text-title-md"
          />
          <label className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 flex flex-col justify-center text-label-sm">
            <span className="text-light-text-secondary dark:text-dark-text-secondary">Weeks</span>
            <input
              type="number"
              min={1}
              max={16}
              value={weeksCount}
              onChange={(e) => setWeeksCount(Math.max(1, Math.min(16, Number(e.target.value) || 1)))}
              className="w-full bg-transparent font-headline text-label-md tabular-nums focus:outline-none"
            />
          </label>
        </div>

        {/* 4. Day Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((d, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setActiveDayIdx(i);
                setSwapExerciseIdx(null);
              }}
              className={`min-h-[40px] px-3 py-2 rounded-md text-label-md whitespace-nowrap border ${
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
            className="min-h-[40px] px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md whitespace-nowrap"
          >
            + Add day
          </button>
        </div>

        {/* 5. Active Day Editor */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              {currentDay.exercises.length} exercises · ~{liveQualityReport.estimatedAvgDurationMin} min avg
            </span>
            {days.length > 1 && (
              <button
                type="button"
                onClick={() => handleRemoveDay(activeDayIdx)}
                className="text-label-sm text-light-error dark:text-dark-error font-medium"
              >
                Remove day
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={currentDay.label}
              onChange={(e) =>
                setDays((prev) =>
                  prev.map((d, i) => (i === activeDayIdx ? { ...d, label: e.target.value } : d))
                )
              }
              placeholder="Day label"
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
            <input
              type="text"
              value={currentDay.focus}
              onChange={(e) =>
                setDays((prev) =>
                  prev.map((d, i) => (i === activeDayIdx ? { ...d, focus: e.target.value } : d))
                )
              }
              placeholder="Muscle focus"
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
          </div>

          {currentDay.exercises.map((ex, ei) => {
            const videoSource = ex.videoSource || 'calotrix_3d';
            const showRpeFields = experienceMode === 'advanced' || experienceMode === 'custom' || ex.rpeTarget !== undefined;
            const isSwappingHere = swapExerciseIdx === ei;
            return (
              <div
                key={`${ex.name}-${ei}`}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-body-md truncate">{ex.name}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {ex.muscleGroup}
                      {ex.progressionRule ? ` · ${ex.progressionRule}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSwapExerciseIdx(isSwappingHere ? null : ei)}
                      className="min-h-[32px] px-2 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                    >
                      {isSwappingHere ? 'Close' : 'Swap'}
                    </button>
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
                      className="w-8 h-8 flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary"
                    >
                      <Icon name="close" className="text-[18px]" />
                    </button>
                  </div>
                </div>

                {isSwappingHere && (
                  <div className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-2.5 flex flex-col gap-1.5">
                    <p className="text-label-sm font-semibold">
                      Compatible substitutes ({EQUIPMENT_PROFILE_LABELS[equipmentProfile]})
                    </p>
                    {inlineSwapCandidates.length === 0 ? (
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        No matches for current equipment/injury filters.
                      </p>
                    ) : (
                      inlineSwapCandidates.map((cand) => (
                        <button
                          key={cand.exercise.id}
                          type="button"
                          onClick={() => {
                            setDays((prev) =>
                              prev.map((d, i) =>
                                i === activeDayIdx
                                  ? {
                                      ...d,
                                      exercises: d.exercises.map((item, idx) =>
                                        idx === ei
                                          ? {
                                              ...item,
                                              exerciseId: cand.exercise.id,
                                              name: cand.exercise.name,
                                              muscleGroup: cand.exercise.muscleGroup,
                                              movementPattern: cand.movementPattern,
                                              sets: cand.suggestedSets,
                                              reps: cand.suggestedReps,
                                              restSec: cand.suggestedRestSec,
                                              ...(cand.exercise.clipId
                                                ? { videoSource: 'calotrix_3d' as const }
                                                : {}),
                                            }
                                          : item
                                      ),
                                    }
                                  : d
                              )
                            );
                            setSwapExerciseIdx(null);
                          }}
                          className="p-2 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-label-md font-medium truncate">{cand.exercise.name}</p>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                              {cand.stimulusMatchLabel} · {cand.exercise.equipment}
                            </p>
                          </div>
                          <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text shrink-0">
                            Use
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                <div className={`grid gap-2 ${showRpeFields ? 'grid-cols-4' : 'grid-cols-3'}`}>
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
                  {showRpeFields && (
                    <label className="text-label-sm">
                      RPE
                      <input
                        type="number"
                        step="0.5"
                        min={5}
                        max={10}
                        value={ex.rpeTarget ?? 8}
                        onChange={(e) => {
                          const val = Math.max(5, Math.min(10, Number(e.target.value) || 8));
                          setDays((prev) =>
                            prev.map((d, i) =>
                              i === activeDayIdx
                                ? {
                                    ...d,
                                    exercises: d.exercises.map((item, idx) =>
                                      idx === ei
                                        ? { ...item, rpeTarget: val, rirTarget: Math.max(0, Math.round(10 - val)) }
                                        : item
                                    ),
                                  }
                                : d
                            )
                          );
                        }}
                        className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 tabular-nums"
                      />
                    </label>
                  )}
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
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {pickerExercises.length} matching exercises
                </span>
                <label className="text-label-sm inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={respectEquipmentInPicker}
                    onChange={(e) => setRespectEquipmentInPicker(e.target.checked)}
                  />
                  <span>Match {EQUIPMENT_PROFILE_LABELS[equipmentProfile]}</span>
                </label>
              </div>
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
                                    sets: expProfile.setsPerExerciseRange[0],
                                    reps: expProfile.repRangeDefault,
                                    restSec: expProfile.restSecRange[0],
                                    ...(experienceMode === 'advanced'
                                      ? { rpeTarget: 8, rirTarget: 2 }
                                      : {}),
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
                        {libEx.difficulty} · {libEx.equipment} · {libEx.targetMuscles.slice(0, 2).join(', ')}
                      </p>
                    </div>
                    <span className="text-light-text-secondary dark:text-dark-text-secondary shrink-0">
                      {libEx.muscleGroup}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 6. Live Plan Quality Validation Panel */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowQualityPanel((v) => !v)}
              className="flex items-center gap-2 text-left min-w-0"
            >
              <Icon
                name={
                  liveQualityReport.overallStatus === 'optimal'
                    ? 'verified'
                    : 'fact_check'
                }
                className={`text-[20px] shrink-0 ${
                  liveQualityReport.overallStatus === 'optimal'
                    ? 'text-light-success dark:text-dark-success'
                    : 'text-light-warning dark:text-dark-warning'
                }`}
              />
              <div>
                <h2 className="font-headline text-title-md">Plan Quality Check</h2>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {liveQualityReport.statusLabel} · {liveQualityReport.weeklySetsTotal} sets/wk · ~
                  {liveQualityReport.estimatedAvgDurationMin} min avg
                </p>
              </div>
            </button>
            {liveQualityReport.checks.some((c) => c.status === 'warning' && c.autoFixAvailable) && (
              <button
                type="button"
                onClick={handleQuickFixQuality}
                className="min-h-[34px] px-2.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold shrink-0"
              >
                Auto-fix
              </button>
            )}
          </div>

          {showQualityPanel && (
            <div className="flex flex-col gap-2 pt-2 border-t border-light-border dark:border-dark-border">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {Object.entries(liveQualityReport.weeklyVolumeByMuscle).map(([mg, sets]) => (
                  <span key={mg}>
                    {mg}:{' '}
                    <strong className="text-light-text-primary dark:text-dark-text-primary">
                      {sets}
                    </strong>{' '}
                    sets
                  </span>
                ))}
              </div>
              <ul className="flex flex-col gap-1.5 text-label-sm">
                {liveQualityReport.checks.map((chk) => (
                  <li key={chk.id} className="flex items-start gap-2">
                    <Icon
                      name={chk.status === 'pass' ? 'check_circle' : 'warning'}
                      className={`text-[16px] mt-0.5 shrink-0 ${
                        chk.status === 'pass'
                          ? 'text-light-success dark:text-dark-success'
                          : 'text-light-warning dark:text-dark-warning'
                      }`}
                    />
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">
                      <strong className="text-light-text-primary dark:text-dark-text-primary">
                        {chk.label}:
                      </strong>{' '}
                      {chk.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
