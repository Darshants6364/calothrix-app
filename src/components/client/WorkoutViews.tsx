import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { EXERCISE_LIBRARY } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import {
  deleteWorkoutPlan,
  saveWorkoutPlan,
  saveWorkoutSession,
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
  PlanExercise,
  SessionExerciseLog,
  WorkoutPlan,
  WorkoutPlanDay,
} from '../../types/calotrix.ts';
import { dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import { ClientBottomNav, Icon } from '../shared/CommonUI.tsx';

const DEFAULT_DAY_EXERCISES: PlanExercise[] = [
  { exerciseId: 'ex-bench-press', name: 'Bench press (barbell)', muscleGroup: 'Chest', sets: 4, reps: '8-10', restSec: 90 },
  { exerciseId: 'ex-incline-db', name: 'Incline dumbbell press', muscleGroup: 'Chest', sets: 3, reps: '10-12', restSec: 90 },
  { exerciseId: 'ex-lateral-raise', name: 'Cable lateral raise', muscleGroup: 'Shoulders', sets: 3, reps: '12-15', restSec: 60 },
  { exerciseId: 'ex-triceps-pushdown', name: 'Triceps rope pushdown', muscleGroup: 'Arms', sets: 3, reps: '12-15', restSec: 60 },
];

// 1. Client Workout Hub
export const ClientWorkoutView: React.FC = () => {
  const {
    firebaseUser,
    activeWorkoutPlan,
    workoutPlans,
    workoutSessions,
    setSelectedExercise,
    setCurrentView,
    showToast,
  } = useApp();

  const { canCreatePlans, limits } = useEntitlements();
  const [tab, setTab] = useState<'today' | 'plans' | 'library'>('today');
  const [libSearch, setLibSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState('All');
  const [pendingSyncCount, setPendingSyncCount] = useState(() =>
    firebaseUser ? getPendingWorkouts(firebaseUser.uid).length : 0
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

  const todayDay = activeWorkoutPlan?.days?.[0];

  const filteredExercises = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return EXERCISE_LIBRARY.filter((ex) => {
      const matchMuscle = muscleFilter === 'All' || ex.muscleGroup === muscleFilter;
      const matchQuery = !q || ex.name.toLowerCase().includes(q) || ex.muscleGroup.toLowerCase().includes(q);
      return matchMuscle && matchQuery;
    });
  }, [libSearch, muscleFilter]);

  const handleActivatePlan = async (plan: WorkoutPlan) => {
    if (!firebaseUser) return;
    await Promise.all(
      workoutPlans
        .filter((p) => !p.isTemplate && p.ownerId === firebaseUser.uid && p.id !== plan.id && p.status === 'active')
        .map((p) => saveWorkoutPlan({ ...p, status: 'draft' }, p.id))
    );
    await saveWorkoutPlan({ ...plan, status: 'active' }, plan.id);
    showToast(`Activated "${plan.title}"`, 'success');
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between">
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
              className="min-h-[40px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1"
            >
              <Icon name="add" className="text-[18px]" />
              <span>Build plan</span>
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

            <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                    {activeWorkoutPlan ? activeWorkoutPlan.title : 'Ready to lift'}
                  </span>
                  <h2 className="font-display text-headline-lg mt-1">
                    {todayDay?.label || 'Upper Push'}
                  </h2>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {todayDay
                      ? `${todayDay.focus} · ${todayDay.exercises.length} exercises · ${todayDay.durationMin} min`
                      : 'Chest, shoulders, triceps · 4 exercises · 45 min'}
                  </p>
                </div>
                <div className="w-12 h-12 rounded-md bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center shrink-0">
                  <Icon name="fitness_center" className="text-[26px]" />
                </div>
              </div>

              <ul className="divide-y divide-light-border dark:divide-dark-border">
                {(todayDay?.exercises || DEFAULT_DAY_EXERCISES).map((ex, i) => (
                  <li key={`${ex.name}-${i}`} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-body-md font-medium">{ex.name}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {ex.sets} sets × {ex.reps} reps · Rest {ex.restSec}s
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const found = EXERCISE_LIBRARY.find((e) => e.name === ex.name) || EXERCISE_LIBRARY[0];
                        setSelectedExercise(found);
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

            {workoutSessions.length > 0 && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
                <h2 className="font-headline text-title-md">Recent sessions</h2>
                {workoutSessions.slice(0, 3).map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-2 border-t border-light-border dark:border-dark-border first:border-t-0">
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
                ))}
              </section>
            )}
          </>
        )}

        {tab === 'plans' && (
          <div className="flex flex-col gap-3">
            {workoutPlans.filter((p) => !p.isTemplate).length === 0 ? (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-3">
                <p className="text-body-md">No custom workout plans saved yet.</p>
                <button
                  type="button"
                  onClick={() => setCurrentView('client_plan_builder')}
                  className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Create your first plan
                </button>
              </div>
            ) : (
              workoutPlans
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
                ))
            )}
          </div>
        )}

        {tab === 'library' && (
          <div className="flex flex-col gap-3">
            <input
              type="search"
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              placeholder="Search exercises..."
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 text-body-md"
            />
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {['All', 'Chest', 'Back', 'Shoulders', 'Legs', 'Arms'].map((m) => (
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
            {filteredExercises.map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => {
                  setSelectedExercise(ex);
                  setCurrentView('client_exercise_detail');
                }}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 text-left flex items-center justify-between gap-3"
              >
                <div>
                  <p className="font-headline text-title-md">{ex.name}</p>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    {ex.muscleGroup} · {ex.equipment}
                  </p>
                </div>
                <Icon name="chevron_right" />
              </button>
            ))}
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
    activeWorkoutPlan,
    workoutSessions,
    clientLinks,
    setSelectedExercise,
    setCurrentView,
    showToast,
  } = useApp();

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const dayDef = activeWorkoutPlan?.days?.[0];

  const buildFreshExLogs = (): SessionExerciseLog[] => {
    const source = dayDef?.exercises?.length ? dayDef.exercises : DEFAULT_DAY_EXERCISES;
    return source.map((ex) => {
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
  const [showNote, setShowNote] = useState(false);
  const [showSwap, setShowSwap] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = useState(() =>
    firebaseUser ? getPendingWorkouts(firebaseUser.uid).length : 0
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec((s) => s + 1);
      setRestSec((r) => (r > 0 ? r - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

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
  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  const toggleSetDone = (setIdx: number) => {
    setExLogs((prev) =>
      prev.map((ex, ei) => {
        if (ei !== exIndex) return ex;
        const nextSets = ex.sets.map((st, si) =>
          si === setIdx ? { ...st, completed: !st.completed } : st
        );
        if (!ex.sets[setIdx].completed) {
          setRestSec(90);
        }
        return { ...ex, sets: nextSets };
      })
    );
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
          <div>
            <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
              {currentEx.muscleGroup}
            </span>
            <h1 className="font-headline text-headline-lg">{currentEx.name}</h1>
          </div>
          <button
            type="button"
            onClick={() => {
              const found = EXERCISE_LIBRARY.find((e) => e.name === currentEx.name) || EXERCISE_LIBRARY[0];
              setSelectedExercise(found);
              setCurrentView('client_exercise_detail');
            }}
            className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium shrink-0"
          >
            Form guide
          </button>
        </div>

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
            {EXERCISE_LIBRARY.filter((e) => e.name !== currentEx.name)
              .slice(0, 5)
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
              onClick={() => setRestSec((r) => r + 30)}
              className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              +30s
            </button>
            <button
              type="button"
              onClick={() => setRestSec(0)}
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
  const { firebaseUser, selectedExercise, activeWorkoutPlan, setCurrentView, showToast } = useApp();
  const ex = selectedExercise || EXERCISE_LIBRARY[0];
  const [mediaTab, setMediaTab] = useState<'diagram' | 'video'>('diagram');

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
            Form cues
          </button>
        </div>

        <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col items-center justify-center text-center gap-3 min-h-[180px]">
          <div className="w-16 h-16 rounded-full bg-light-primary/20 dark:bg-dark-primary/20 text-light-primary-text dark:text-dark-primary-text flex items-center justify-center">
            <Icon name={mediaTab === 'diagram' ? 'accessibility_new' : 'play_circle'} className="text-[34px]" />
          </div>
          <div>
            <p className="font-headline text-headline-lg">{ex.name}</p>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
              Primary: {ex.muscleGroup} · Secondary: {ex.secondaryMuscles}
            </p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
              Equipment: {ex.equipment}
            </p>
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
  const { firebaseUser, setCurrentView, showToast } = useApp();
  const [title, setTitle] = useState('4-Day Upper / Lower Split');
  const [days, setDays] = useState<WorkoutPlanDay[]>([
    { dayIndex: 0, label: 'Mon · Upper Push', focus: 'Chest & Shoulders', durationMin: 45, exercises: [...DEFAULT_DAY_EXERCISES] },
  ]);
  const [activeDayIdx, setActiveDayIdx] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const currentDay = days[activeDayIdx] || days[0];

  const handleAddDay = () => {
    const idx = days.length;
    setDays((prev) => [
      ...prev,
      { dayIndex: idx, label: `Day ${idx + 1}`, focus: 'Full body', durationMin: 45, exercises: [] },
    ]);
    setActiveDayIdx(idx);
  };

  const handleSave = async () => {
    if (!firebaseUser || !title.trim()) return;
    setSaving(true);
    try {
      await saveWorkoutPlan({
        ownerId: firebaseUser.uid,
        title: title.trim(),
        goalTag: 'Custom',
        level: 'Intermediate',
        weeksCount: 4,
        isTemplate: false,
        status: 'active',
        days,
      });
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

          {currentDay.exercises.map((ex, ei) => (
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
            </div>
          ))}

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
          >
            + Add exercise from library
          </button>

          {pickerOpen && (
            <div className="flex flex-col gap-1.5 pt-2 border-t border-light-border dark:border-dark-border">
              {EXERCISE_LIBRARY.map((libEx) => (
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
                                },
                              ],
                            }
                          : d
                      )
                    );
                    setPickerOpen(false);
                  }}
                  className="p-2.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-md flex justify-between"
                >
                  <span>{libEx.name}</span>
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">{libEx.muscleGroup}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
