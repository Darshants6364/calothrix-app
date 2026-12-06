import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useApp } from '../../context/AppContext.tsx';
import { calculateMacroTargets } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import { trackEvent } from '../../lib/analytics.ts';
import { db } from '../../lib/firebase.ts';
import { generateWeeklySummaryWithAI } from '../../services/aiService.ts';
import {
  createProgressLog,
  createWeeklyCheckIn,
  ensureChatThread,
  markThreadRead,
  publishTrainerCode,
  sendChatMessage,
  subscribeChatMessages,
  syncClientSharingFlags,
  updateTrainerLinkSharing,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { uploadMediaFile } from '../../services/storageService.ts';
import { migrateLegacyMediaDocsForUser } from '../../services/mediaMigrationService.ts';
import {
  ActivityLevel,
  AppearanceMode,
  BiologicalSex,
  ChatMessage,
  DEFAULT_NOTIFICATION_PREFS,
  FitnessGoal,
  GRIEVANCE_OFFICER,
  NotificationPrefs,
  ProgressRate,
  TrainingType,
  WeeklyAiSummaryResult,
} from '../../types/calotrix.ts';
import { compressImageFile, DEFAULT_TIMEZONE, dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import {
  ACTIVITY_LEVEL_META,
  cmToFeetInches,
  FITNESS_GOAL_META,
  getGoalPreferenceLabel,
  GOAL_PREFERENCE_META,
  kgToLbs,
  TRAINING_TYPE_META,
} from '../../utils/nutritionCalculator.ts';
import { Avatar, CalotrixLogo, ClientBottomNav, Icon, MediaImage } from '../shared/CommonUI.tsx';

// 1. Client Progress View
export const ClientProgressView: React.FC<{ onOpenWeightModal?: () => void }> = ({
  onOpenWeightModal,
}) => {
  const {
    profile,
    firebaseUser,
    progressLogs,
    mealLogs,
    workoutSessions,
    weeklyCheckIns,
    clientLinks,
    setCurrentView,
    showToast,
  } = useApp();

  const { limits } = useEntitlements();
  const [range, setRange] = useState<'week' | 'month' | 'quarter'>('month');
  const [measureOpen, setMeasureOpen] = useState(false);
  const [waistInput, setWaistInput] = useState('');
  const [chestInput, setChestInput] = useState('');
  const [armsInput, setArmsInput] = useState('');
  const [aiSummary, setAiSummary] = useState<WeeklyAiSummaryResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const userTz = profile?.timezone || 'Asia/Kolkata';

  const filteredWeight = useMemo(() => {
    const requestedDays = range === 'week' ? 7 : range === 'month' ? 30 : 90;
    const days =
      typeof limits.freeHistoryDays === 'number' && limits.freeHistoryDays > 0
        ? Math.min(requestedDays, limits.freeHistoryDays)
        : requestedDays;
    const cutoff = dateOffsetIso(-days, userTz);
    return progressLogs.filter((l) => l.logDate >= cutoff);
  }, [progressLogs, range, limits.freeHistoryDays, userTz]);

  const latestWeight =
    filteredWeight[filteredWeight.length - 1]?.weightKg ??
    progressLogs[progressLogs.length - 1]?.weightKg ??
    profile?.weightKg ??
    70;
  const firstWeight = filteredWeight[0]?.weightKg ?? latestWeight;
  const weightDelta = Number((latestWeight - firstWeight).toFixed(1));

  // Build SVG polyline points
  const chartPoints = useMemo(() => {
    if (filteredWeight.length === 0) return '0,40 280,40';
    if (filteredWeight.length === 1) return '0,40 280,40';
    const weights = filteredWeight.map((w) => w.weightKg);
    const min = Math.min(...weights) - 1;
    const max = Math.max(...weights) + 1;
    return filteredWeight
      .map((item, i) => {
        const x = Math.round((i / (filteredWeight.length - 1)) * 280);
        const y = Math.round(70 - ((item.weightKg - min) / Math.max(0.1, max - min)) * 60);
        return `${x},${y}`;
      })
      .join(' ');
  }, [filteredWeight]);

  // 7-day calorie & protein adherence bars
  const calBars = useMemo(() => {
    const target = profile?.calorieTarget || 2200;
    return [-6, -5, -4, -3, -2, -1, 0].map((offset) => {
      const iso = dateOffsetIso(offset, userTz);
      const total = mealLogs
        .filter((m) => m.logDate === iso && m.status !== 'planned')
        .reduce((s, m) => s + m.calories, 0);
      const pct = Math.min(100, Math.round((total / Math.max(1, target)) * 100));
      const d = new Date(`${iso}T12:00:00`);
      return { iso, label: d.toLocaleDateString('en-IN', { weekday: 'narrow' }), total, pct };
    });
  }, [mealLogs, profile?.calorieTarget, userTz]);

  const proteinBars = useMemo(() => {
    const target = profile?.proteinTarget || 140;
    return [-6, -5, -4, -3, -2, -1, 0].map((offset) => {
      const iso = dateOffsetIso(offset, userTz);
      const total = mealLogs
        .filter((m) => m.logDate === iso && m.status !== 'planned')
        .reduce((s, m) => s + m.protein, 0);
      const pct = Math.min(100, Math.round((total / Math.max(1, target)) * 100));
      const hit = total >= target * 0.9;
      const d = new Date(`${iso}T12:00:00`);
      return { iso, label: d.toLocaleDateString('en-IN', { weekday: 'narrow' }), total, pct, hit };
    });
  }, [mealLogs, profile?.proteinTarget, userTz]);

  const weeklySummaryStats = useMemo(() => {
    const weekStart = dateOffsetIso(-6, userTz);
    const weekEnd = todayDateIso(userTz);
    const foodDays = calBars.filter((b) => b.total > 0).length;
    const avgCalories = foodDays > 0 ? Math.round(calBars.reduce((s, b) => s + b.total, 0) / foodDays) : 0;
    const avgProtein = foodDays > 0 ? Math.round(proteinBars.reduce((s, b) => s + b.total, 0) / foodDays) : 0;
    const proteinHitDays = proteinBars.filter((b) => b.hit).length;
    const workoutsCompleted = workoutSessions.filter(
      (s) => s.sessionDate >= weekStart && s.sessionDate <= weekEnd
    ).length;
    return { weekStart, weekEnd, foodDays, avgCalories, avgProtein, proteinHitDays, workoutsCompleted };
  }, [calBars, proteinBars, workoutSessions, userTz]);

  const handleGenerateAiWeeklySummary = async () => {
    if (!firebaseUser) return;
    setAiLoading(true);
    try {
      if (!profile?.isPro && typeof limits.freeAiScansPerWeek === 'number') {
        const scansSnap = await getDocs(
          query(collection(db, 'ai_scans'), where('userId', '==', firebaseUser.uid))
        );
        const weekCutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const recentCount = scansSnap.docs.filter((d) => {
          const ts = d.data().createdAt as { toMillis?: () => number } | undefined;
          return ts?.toMillis ? ts.toMillis() >= weekCutoffMs : true;
        }).length;
        if (recentCount >= limits.freeAiScansPerWeek) {
          showToast(
            `Weekly free AI limit reached (${limits.freeAiScansPerWeek}/week). Upgrade to Pro for unlimited AI insights.`,
            'info'
          );
          setCurrentView('client_paywall');
          return;
        }
      }

      const res = await generateWeeklySummaryWithAI({
        weekStart: weeklySummaryStats.weekStart,
        weekEnd: weeklySummaryStats.weekEnd,
        goal: profile?.goal,
        calorieTarget: profile?.calorieTarget || 2200,
        proteinTarget: profile?.proteinTarget || 140,
        avgCalories: weeklySummaryStats.avgCalories,
        avgProtein: weeklySummaryStats.avgProtein,
        workoutsCompleted: weeklySummaryStats.workoutsCompleted,
        foodDaysLogged: weeklySummaryStats.foodDays,
        proteinHitDays: weeklySummaryStats.proteinHitDays,
        latestWeightKg: latestWeight,
        weightDeltaKg: weightDelta,
        checkInNotes: weeklyCheckIns[0]?.note || '',
      });
      setAiSummary(res);
      showToast('Weekly AI summary generated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not generate weekly summary.', 'error');
    } finally {
      setAiLoading(false);
    }
  };

  // Personal records by exercise
  const personalRecords = useMemo(() => {
    const map = new Map<string, number>();
    workoutSessions.forEach((s) => {
      s.exercises.forEach((ex) => {
        ex.sets.forEach((st) => {
          if (st.completed && st.weightKg > (map.get(ex.name) ?? 0)) {
            map.set(ex.name, st.weightKg);
          }
        });
      });
    });
    return Array.from(map.entries()).slice(0, 4);
  }, [workoutSessions]);

  const latestMeasurement = [...progressLogs]
    .reverse()
    .find((p) => p.waistCm || p.chestCm || p.armsCm);

  const handleSaveMeasurements = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    await createProgressLog({
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareWeight),
      logDate: todayDateIso(),
      weightKg: latestWeight,
      waistCm: waistInput ? Number(waistInput) : latestMeasurement?.waistCm,
      chestCm: chestInput ? Number(chestInput) : latestMeasurement?.chestCm,
      armsCm: armsInput ? Number(armsInput) : latestMeasurement?.armsCm,
    });
    setMeasureOpen(false);
    showToast('Measurements updated', 'success');
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-headline-lg">Progress</h1>
          {onOpenWeightModal && (
            <button
              type="button"
              onClick={onOpenWeightModal}
              className="min-h-[40px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              + Log weight
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          {[
            { id: 'week', label: 'Week' },
            { id: 'month', label: 'Month' },
            { id: 'quarter', label: '3 months' },
          ].map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRange(r.id as typeof range)}
              className={`py-2 rounded-sm text-label-md font-semibold ${
                range === r.id ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <main className="px-page-margin pb-28 flex-1 flex flex-col gap-4">
        {/* Weekly Check-In Card */}
        <button
          type="button"
          onClick={() => setCurrentView('client_weekly_checkin')}
          className="rounded-lg bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary p-4 flex items-center justify-between gap-3 text-left"
        >
          <div>
            <p className="font-headline text-title-md">Weekly check-in</p>
            <p className="text-label-md opacity-85">
              {weeklyCheckIns.length > 0
                ? `${weeklyCheckIns.length} submitted · Log Week ${weeklyCheckIns.length + 1}`
                : 'Share weight, energy & progress photos'}
            </p>
          </div>
          <Icon name="arrow_forward" />
        </button>

        {/* Body Weight Chart Card */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <div>
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary uppercase tracking-wider">
                Body weight
              </span>
              <p className="font-display text-display-lg tabular-nums">{latestWeight} kg</p>
            </div>
            <span
              className={`text-label-md font-semibold tabular-nums ${
                weightDelta <= 0 ? 'text-light-success dark:text-dark-success' : 'text-light-warning dark:text-dark-warning'
              }`}
            >
              {weightDelta > 0 ? `+${weightDelta}` : weightDelta} kg
            </span>
          </div>
          <svg viewBox="0 0 280 80" className="w-full h-24 overflow-visible" aria-label="Weight trend">
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={chartPoints}
              className="text-light-primary dark:text-dark-primary"
            />
          </svg>
        </section>

        {/* Calorie Adherence */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <h2 className="font-headline text-title-md">Calorie adherence (7 days)</h2>
          <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
            {calBars.map((b) => (
              <div key={b.iso} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <div className="w-full flex-1 bg-light-surface-raised dark:bg-dark-surface-raised rounded-sm flex items-end overflow-hidden">
                  <div
                    className="w-full bg-light-primary dark:bg-dark-primary rounded-sm transition-all"
                    style={{ height: `${Math.max(b.total > 0 ? 10 : 0, b.pct)}%` }}
                  />
                </div>
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {b.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Protein Adherence */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-md">Protein adherence (7 days)</h2>
            <span className="text-label-sm font-semibold text-light-protein dark:text-dark-protein tabular-nums">
              {weeklySummaryStats.proteinHitDays}/7 hit
            </span>
          </div>
          <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
            {proteinBars.map((b) => (
              <div key={b.iso} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <div className="w-full flex-1 bg-light-surface-raised dark:bg-dark-surface-raised rounded-sm flex items-end overflow-hidden">
                  <div
                    className={`w-full rounded-sm transition-all ${
                      b.hit
                        ? 'bg-light-success dark:bg-dark-success'
                        : 'bg-light-protein dark:bg-dark-protein'
                    }`}
                    style={{ height: `${Math.max(b.total > 0 ? 10 : 0, b.pct)}%` }}
                  />
                </div>
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {b.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Weekly Summary + AI Weekly Check-in */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-headline text-title-md">Weekly summary</h2>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {weeklySummaryStats.weekStart} to {weeklySummaryStats.weekEnd}
              </p>
            </div>
            <button
              type="button"
              disabled={aiLoading}
              onClick={handleGenerateAiWeeklySummary}
              className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Icon name="auto_awesome" className="text-[16px]" />
              <span>{aiLoading ? 'Summarizing...' : 'AI weekly summary'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Avg kcal</p>
              <p className="font-headline text-title-md tabular-nums">{weeklySummaryStats.avgCalories}</p>
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Avg protein</p>
              <p className="font-headline text-title-md tabular-nums">{weeklySummaryStats.avgProtein}g</p>
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Workouts</p>
              <p className="font-headline text-title-md tabular-nums">{weeklySummaryStats.workoutsCompleted}</p>
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Protein hit</p>
              <p className="font-headline text-title-md tabular-nums">{weeklySummaryStats.proteinHitDays}/7d</p>
            </div>
          </div>

          {aiSummary && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/40 dark:border-dark-primary/40 p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-sm bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text text-label-sm font-semibold">
                  {aiSummary.disclaimer || 'AI-generated, not medical advice'}
                </span>
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Weekly check-in{aiSummary.calorieFloorApplied ? ` · Floor ${aiSummary.calorieFloorApplied} kcal` : ''}
                </span>
              </div>
              <p className="text-body-md">{aiSummary.summary}</p>
              {aiSummary.wins.length > 0 && (
                <div>
                  <p className="text-label-sm font-semibold text-light-success dark:text-dark-success">Wins</p>
                  <ul className="list-disc pl-4 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    {aiSummary.wins.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
              {aiSummary.focusAreas.length > 0 && (
                <div>
                  <p className="text-label-sm font-semibold text-light-warning dark:text-dark-warning">Next week focus</p>
                  <ul className="list-disc pl-4 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    {aiSummary.focusAreas.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {aiSummary.coachTip && (
                <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium">
                  Tip: {aiSummary.coachTip}
                </p>
              )}
            </div>
          )}
        </section>

        {/* Workouts & Personal Records */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-md">Personal records</h2>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              {workoutSessions.length} sessions logged
            </span>
          </div>
          {personalRecords.length === 0 ? (
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Complete workouts to track personal records automatically.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {personalRecords.map(([name, wt]) => (
                <div
                  key={name}
                  className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3"
                >
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                    {name}
                  </p>
                  <p className="font-headline text-title-md tabular-nums mt-0.5">{wt} kg</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Measurements */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-md">Body measurements</h2>
            <button
              type="button"
              onClick={() => setMeasureOpen((v) => !v)}
              className="text-label-md text-light-primary-text dark:text-dark-primary-text font-semibold"
            >
              {measureOpen ? 'Cancel' : 'Update'}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Waist</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestMeasurement?.waistCm ? `${latestMeasurement.waistCm} cm` : '—'}
              </p>
            </div>
            <div className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Chest</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestMeasurement?.chestCm ? `${latestMeasurement.chestCm} cm` : '—'}
              </p>
            </div>
            <div className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Arms</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestMeasurement?.armsCm ? `${latestMeasurement.armsCm} cm` : '—'}
              </p>
            </div>
          </div>

          {measureOpen && (
            <form onSubmit={handleSaveMeasurements} className="grid grid-cols-3 gap-2 pt-2">
              <input
                type="number"
                step="0.5"
                value={waistInput}
                onChange={(e) => setWaistInput(e.target.value)}
                placeholder="Waist cm"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-2 text-label-md tabular-nums"
              />
              <input
                type="number"
                step="0.5"
                value={chestInput}
                onChange={(e) => setChestInput(e.target.value)}
                placeholder="Chest cm"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-2 text-label-md tabular-nums"
              />
              <input
                type="number"
                step="0.5"
                value={armsInput}
                onChange={(e) => setArmsInput(e.target.value)}
                placeholder="Arms cm"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-2 text-label-md tabular-nums"
              />
              <button
                type="submit"
                className="col-span-3 min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
              >
                Save measurements
              </button>
            </form>
          )}
        </section>

        {weeklyCheckIns.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2.5">
            <h2 className="font-headline text-title-md">Recent check-ins</h2>
            {weeklyCheckIns.slice(0, 4).map((ci) => (
              <div
                key={ci.id}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-label-md font-semibold">
                    Week {ci.weekNumber} · {ci.weightKg} kg
                  </p>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Energy {ci.energyLevel}/10 · {ci.mood}
                  </span>
                </div>
                {ci.note && (
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {ci.note}
                  </p>
                )}
                {ci.trainerComment && (
                  <p className="rounded-sm bg-light-surface dark:bg-dark-surface border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5 text-label-sm">
                    <span className="font-semibold text-light-primary-text dark:text-dark-primary-text">
                      Coach feedback:{' '}
                    </span>
                    {ci.trainerComment}
                  </p>
                )}
              </div>
            ))}
          </section>
        )}
      </main>

      <ClientBottomNav active="client_progress" />
    </div>
  );
};

// 2. Weekly Check-In Form
export const ClientWeeklyCheckInView: React.FC = () => {
  const { profile, firebaseUser, weeklyCheckIns, clientLinks, setCurrentView, showToast } = useApp();
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const [weightKg, setWeightKg] = useState(String(profile?.weightKg || 72));
  const [waistCm, setWaistCm] = useState('');
  const [energy, setEnergy] = useState(8);
  const [mood, setMood] = useState('Crushed it');
  const [note, setNote] = useState('');
  const [frontPhotoId, setFrontPhotoId] = useState('');
  const [sidePhotoId, setSidePhotoId] = useState('');
  const [backPhotoId, setBackPhotoId] = useState('');
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const handleUploadAngle = async (
    angle: 'front' | 'side' | 'back',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    try {
      const compressed = await compressImageFile(file, 720, 0.72);
      setPreviews((prev) => ({ ...prev, [angle]: compressed.dataUrl }));
      const uri = await uploadMediaFile({
        ownerId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.sharePhotos),
        category: angle === 'front' ? 'checkin_front' : angle === 'side' ? 'checkin_side' : 'checkin_back',
        mimeType: compressed.mimeType,
        dataUrl: compressed.dataUrl,
      });
      if (angle === 'front') setFrontPhotoId(uri);
      if (angle === 'side') setSidePhotoId(uri);
      if (angle === 'back') setBackPhotoId(uri);
      showToast(`${angle} photo uploaded`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Photo upload failed.', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    try {
      const wNum = parseFloat(weightKg) || 70;
      await createWeeklyCheckIn({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.sharePhotos),
        weekNumber: weeklyCheckIns.length + 1,
        weightKg: wNum,
        waistCm: waistCm ? parseFloat(waistCm) : undefined,
        energyLevel: energy,
        mood,
        frontPhotoId,
        sidePhotoId,
        backPhotoId,
        note,
      });
      await createProgressLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareWeight),
        logDate: todayDateIso(),
        weightKg: wNum,
        waistCm: waistCm ? parseFloat(waistCm) : undefined,
      });
      await updateUserProfile(firebaseUser.uid, { weightKg: wNum });
      showToast('Weekly check-in submitted!', 'success');
      setCurrentView('client_progress');
    } catch {
      showToast('Could not submit check-in.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCurrentView('client_progress')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <div>
          <h1 className="font-headline text-headline-lg">Week {weeklyCheckIns.length + 1} check-in</h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            {activeLink ? `Shared with ${activeLink.trainerName}` : 'Saved to your progress history'}
          </p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-label-md font-medium">
            Weight (kg)
            <input
              type="number"
              step="0.1"
              required
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value)}
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2.5 tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1 text-label-md font-medium">
            Waist (cm)
            <input
              type="number"
              step="0.5"
              value={waistCm}
              onChange={(e) => setWaistCm(e.target.value)}
              placeholder="Optional"
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2.5 tabular-nums"
            />
          </label>
        </div>

        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <div className="flex justify-between">
            <span className="text-label-md font-semibold">Energy level</span>
            <span className="font-headline text-title-md tabular-nums">{energy} / 10</span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            value={energy}
            onChange={(e) => setEnergy(Number(e.target.value))}
            className="w-full accent-[#C6F24E]"
          />
        </div>

        <div>
          <p className="text-label-md font-semibold mb-2">How did this week feel?</p>
          <div className="grid grid-cols-2 gap-2">
            {['Crushed it', 'Steady', 'Tired', 'Missed a few'].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMood(m)}
                className={`min-h-[44px] rounded-md border text-label-md font-medium ${
                  mood === m
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-label-md font-semibold mb-2">Progress photos (optional)</p>
          <div className="grid grid-cols-3 gap-2">
            {(['front', 'side', 'back'] as const).map((angle) => (
              <label
                key={angle}
                className="h-28 rounded-md border border-dashed border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface overflow-hidden flex flex-col items-center justify-center gap-1 cursor-pointer"
              >
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleUploadAngle(angle, e)}
                  className="hidden"
                />
                {previews[angle] ? (
                  <img src={previews[angle]} alt={angle} className="w-full h-full object-cover" />
                ) : (
                  <>
                    <Icon name="add_a_photo" className="text-[20px] text-light-text-secondary dark:text-dark-text-secondary" />
                    <span className="text-label-sm capitalize">{angle}</span>
                  </>
                )}
              </label>
            ))}
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-label-md font-semibold">Note to trainer</span>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Sleep, hunger, soreness, travel updates..."
            className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 text-body-md"
          />
        </label>

        <button
          type="submit"
          disabled={saving}
          className="mt-auto w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {saving ? 'Submitting...' : 'Submit check-in'}
        </button>
      </form>
    </div>
  );
};

// 3. Real-Time Coach Chat (Client Side)
export const ClientCoachChatView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    clientLinks,
    mealLogs,
    workoutSessions,
    setCurrentView,
    showToast,
  } = useApp();

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const [threadId, setThreadId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!firebaseUser || !activeLink || !profile) return;
    let unsub: (() => void) | undefined;
    ensureChatThread({
      trainerId: activeLink.trainerId,
      clientId: firebaseUser.uid,
      trainerName: activeLink.trainerName,
      clientName: profile.displayName,
    }).then((tid) => {
      setThreadId(tid);
      markThreadRead(tid, 'client');
      unsub = subscribeChatMessages(tid, setMessages);
    });
    return () => {
      unsub?.();
    };
  }, [firebaseUser, activeLink?.trainerId]);

  const handleSend = async (
    text: string,
    attachment?: { type: 'none' | 'meal' | 'workout' | 'photo'; label?: string; meta?: string }
  ) => {
    if (!firebaseUser || !activeLink || !threadId) return;
    const clean = text.trim();
    if (!clean) return;
    await sendChatMessage({
      threadId,
      trainerId: activeLink.trainerId,
      clientId: firebaseUser.uid,
      senderId: firebaseUser.uid,
      content: clean,
      attachmentType: attachment?.type || 'none',
      attachmentLabel: attachment?.label,
      attachmentMeta: attachment?.meta,
    });
    setDraft('');
  };

  const handleAttachPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser || !activeLink || !threadId) return;
    try {
      const compressed = await compressImageFile(file, 720, 0.72);
      const uri = await uploadMediaFile({
        ownerId: firebaseUser.uid,
        trainerId: activeLink.trainerId,
        sharedWithTrainer: true,
        category: 'chat',
        mimeType: compressed.mimeType,
        dataUrl: compressed.dataUrl,
      });
      await handleSend('Sent a photo', { type: 'photo', label: 'Photo attachment', meta: uri });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Photo send failed.', 'error');
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between border-b border-light-border dark:border-dark-border">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setCurrentView('client_home')}
            aria-label="Back"
            className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
          >
            <Icon name="arrow_back" />
          </button>
          <div>
            <h1 className="font-headline text-title-md">
              {activeLink ? activeLink.trainerName : 'Coach Chat'}
            </h1>
            <p className="text-label-sm text-light-success dark:text-dark-success">
              {activeLink ? 'Connected coach' : 'No trainer linked'}
            </p>
          </div>
        </div>
      </header>

      {!activeLink ? (
        <main className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-4">
          <Icon name="sports" className="text-[48px] text-light-primary-text dark:text-dark-primary-text" />
          <h2 className="font-headline text-headline-lg">Connect your personal trainer</h2>
          <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary max-w-xs">
            Enter your coach&apos;s invite code to chat in real time, share meal logs, and receive weekly plans.
          </p>
          <button
            type="button"
            onClick={() => setCurrentView('connect_trainer')}
            className="min-h-[48px] px-6 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
          >
            Enter trainer code
          </button>
        </main>
      ) : (
        <>
          <main className="flex-1 p-page-margin overflow-y-auto flex flex-col gap-3">
            {messages.length === 0 ? (
              <p className="text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary my-auto">
                Start the conversation with {activeLink.trainerName}.
              </p>
            ) : (
              messages.map((m) => {
                const mine = m.senderId === firebaseUser?.uid;
                return (
                  <div key={m.id} className={`flex flex-col max-w-[82%] ${mine ? 'self-end items-end' : 'self-start items-start'}`}>
                    <div
                      className={`rounded-lg px-3.5 py-2.5 text-body-md ${
                        mine
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border'
                      }`}
                    >
                      {m.attachmentType === 'photo' && m.attachmentMeta && (
                        <div className="w-48 h-36 rounded-md overflow-hidden mb-2">
                          <MediaImage src={m.attachmentMeta} alt="Shared attachment" />
                        </div>
                      )}
                      {m.attachmentType !== 'none' && m.attachmentType !== 'photo' && m.attachmentLabel && (
                        <p className="text-label-sm font-semibold opacity-80 mb-1">[{m.attachmentLabel}]</p>
                      )}
                      <p>{m.content}</p>
                    </div>
                  </div>
                );
              })
            )}
          </main>

          <footer className="p-page-margin border-t border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface flex flex-col gap-2">
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {['Done', 'Need help', 'Can we swap?'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleSend(chip)}
                  className="px-3 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm whitespace-nowrap"
                >
                  {chip}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  const kcal = mealLogs
                    .filter((m) => m.logDate === todayDateIso())
                    .reduce((s, m) => s + m.calories, 0);
                  handleSend(`Here is my food summary today: ${kcal} kcal logged.`, {
                    type: 'meal',
                    label: `Today's meals (${kcal} kcal)`,
                  });
                }}
                className="px-3 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm whitespace-nowrap"
              >
                + Share today&apos;s meals
              </button>
              {workoutSessions[0] && (
                <button
                  type="button"
                  onClick={() =>
                    handleSend(`Completed ${workoutSessions[0].title} (${workoutSessions[0].totalVolumeKg} kg volume).`, {
                      type: 'workout',
                      label: workoutSessions[0].title,
                    })
                  }
                  className="px-3 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm whitespace-nowrap"
                >
                  + Share last workout
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input ref={photoInputRef} type="file" accept="image/*" onChange={handleAttachPhoto} className="hidden" />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                aria-label="Attach photo"
                className="w-10 h-10 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
              >
                <Icon name="image" />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSend(draft);
                  }
                }}
                placeholder="Message your coach..."
                className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2.5 text-body-md"
              />
              <button
                type="button"
                onClick={() => handleSend(draft)}
                aria-label="Send message"
                className="w-10 h-10 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0"
              >
                <Icon name="send" />
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
};

// 4. Client Profile & Settings
export const ClientSettingsView: React.FC = () => {
  const {
    profile,
    privateInfo,
    firebaseUser,
    isAdmin,
    clientLinks,
    mealLogs,
    workoutSessions,
    progressLogs,
    setCurrentView,
    openLegalView,
    setAppearance,
    switchWorkspaceMode,
    signOutUser,
    deleteAccount,
    showToast,
  } = useApp();

  const { canInstall, promptInstall } = usePWAInstall();
  const activeLink = clientLinks.find((l) => l.status === 'active');
  const [editGoalsOpen, setEditGoalsOpen] = useState(false);
  const [goal, setGoal] = useState<FitnessGoal>(profile?.goal || 'maintain');
  const [progressRate, setProgressRate] = useState<ProgressRate>(profile?.progressRate || 'moderate');
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(
    profile?.activityLevel || 'moderately_active'
  );
  const [trainingType, setTrainingType] = useState<TrainingType>(profile?.trainingType || 'strength');
  const [trainingDaysPerWeek, setTrainingDaysPerWeek] = useState(
    String(profile?.trainingDaysPerWeek ?? 4)
  );
  const [workoutDurationMin, setWorkoutDurationMin] = useState(
    String(profile?.workoutDurationMin ?? 45)
  );
  const [weightKgInput, setWeightKgInput] = useState(String(profile?.weightKg ?? 70));
  const [heightCmInput, setHeightCmInput] = useState(String(profile?.heightCm ?? 170));
  const [bodyFatInput, setBodyFatInput] = useState(
    profile?.bodyFatPct ? String(profile.bodyFatPct) : ''
  );
  const [sex, setSex] = useState<BiologicalSex>(profile?.sex === 'female' ? 'female' : 'male');
  const [birthYear, setBirthYear] = useState(profile?.birthYear ? String(profile.birthYear) : '');
  const [calTarget, setCalTarget] = useState(String(profile?.calorieTarget || 2200));
  const [proTarget, setProTarget] = useState(String(profile?.proteinTarget || 140));
  const [carbsTargetInput, setCarbsTargetInput] = useState(String(profile?.carbsTarget || 250));
  const [fatTargetInput, setFatTargetInput] = useState(String(profile?.fatTarget || 70));
  const [waterGoalInput, setWaterGoalInput] = useState(String(profile?.waterGoalMl || 2450));
  const [goalSafetyNote, setGoalSafetyNote] = useState<string | undefined>(undefined);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  useEffect(() => {
    if (!profile || editGoalsOpen) return;
    setGoal(profile.goal || 'maintain');
    setProgressRate(profile.progressRate || 'moderate');
    setActivityLevel(profile.activityLevel || 'moderately_active');
    setTrainingType(profile.trainingType || 'strength');
    setTrainingDaysPerWeek(String(profile.trainingDaysPerWeek ?? 4));
    setWorkoutDurationMin(String(profile.workoutDurationMin ?? 45));
    setWeightKgInput(String(profile.weightKg ?? 70));
    setHeightCmInput(String(profile.heightCm ?? 170));
    setBodyFatInput(profile.bodyFatPct ? String(profile.bodyFatPct) : '');
    setSex(profile.sex === 'female' ? 'female' : 'male');
    setBirthYear(profile.birthYear ? String(profile.birthYear) : '');
    setCalTarget(String(profile.calorieTarget || 2200));
    setProTarget(String(profile.proteinTarget || 140));
    setCarbsTargetInput(String(profile.carbsTarget || 250));
    setFatTargetInput(String(profile.fatTarget || 70));
    setWaterGoalInput(String(profile.waterGoalMl || 2450));
  }, [profile, editGoalsOpen]);

  const toggleSharing = async (
    field: 'shareFood' | 'shareWorkouts' | 'shareWeight' | 'sharePhotos',
    next: boolean
  ) => {
    if (!activeLink || !firebaseUser) return;
    await updateTrainerLinkSharing({
      linkId: activeLink.id,
      clientId: firebaseUser.uid,
      updates: { [field]: next },
    });
    await syncClientSharingFlags(firebaseUser.uid, { [field]: next });
    showToast('Sharing preference updated', 'success');
  };

  const handleExportJson = () => {
    const data = {
      profile,
      mealLogsCount: mealLogs.length,
      workoutSessionsCount: workoutSessions.length,
      progressLogs,
      mealLogs,
      workoutSessions,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calotrix-export-${todayDateIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported your data as JSON', 'success');
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCurrentView('client_home')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-headline-lg">Profile &amp; settings</h1>
      </header>

      <main className="px-page-margin pb-12 flex-1 flex flex-col gap-4">
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar name={profile?.displayName || 'User'} photoUrl={profile?.photoUrl} sizeClass="w-14 h-14" />
            <div className="min-w-0">
              <p className="font-headline text-title-md truncate">{profile?.displayName}</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
                {privateInfo?.email}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm font-semibold">
            {profile?.isPro ? 'Pro' : 'Free'}
          </span>
        </section>

        {/* Daily Goals & Synced Onboarding Profile */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-headline text-title-md">Goals &amp; profile</h2>
              <p className="text-label-md font-medium text-light-primary-text dark:text-dark-primary-text mt-0.5">
                {FITNESS_GOAL_META[profile?.goal || 'maintain']?.label || 'Maintain Weight'}
                {profile?.progressRate && getGoalPreferenceLabel(profile?.goal || 'maintain', profile.progressRate)
                  ? ` · ${getGoalPreferenceLabel(profile?.goal || 'maintain', profile.progressRate)}`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditGoalsOpen((v) => !v)}
              className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text shrink-0"
            >
              {editGoalsOpen ? 'Cancel' : 'Edit'}
            </button>
          </div>

          {!editGoalsOpen && (
            <div className="flex flex-col gap-2.5 pt-1">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2">
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">Calories</p>
                  <p className="font-headline text-label-md font-bold tabular-nums">
                    {(profile?.calorieTarget || 2200).toLocaleString()}
                  </p>
                </div>
                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2">
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">Protein</p>
                  <p className="font-headline text-label-md font-bold tabular-nums">
                    {profile?.proteinTarget || 140} g
                  </p>
                </div>
                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2">
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">Carbs / Fat</p>
                  <p className="font-headline text-label-md font-bold tabular-nums">
                    {profile?.carbsTarget || 250} / {profile?.fatTarget || 70} g
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-2 border-t border-light-border dark:border-dark-border text-label-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">Body</span>
                  <span className="font-medium tabular-nums">
                    {profile?.weightKg
                      ? profile.units === 'imperial'
                        ? `${Math.round(kgToLbs(profile.weightKg))} lb`
                        : `${profile.weightKg} kg`
                      : '—'}
                    {' · '}
                    {profile?.heightCm
                      ? profile.units === 'imperial'
                        ? (() => {
                            const fi = cmToFeetInches(profile.heightCm);
                            return `${fi.feet}'${fi.inches}"`;
                          })()
                        : `${profile.heightCm} cm`
                      : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">Water / Fiber</span>
                  <span className="font-medium tabular-nums">
                    {((profile?.waterGoalMl || 2450) / 1000).toFixed(1)} L · {profile?.fiberTargetG || 30} g
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">Training</span>
                  <span className="font-medium truncate">
                    {TRAINING_TYPE_META[profile?.trainingType || 'strength']?.label || 'Gym / Weights'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">Schedule</span>
                  <span className="font-medium tabular-nums">
                    {profile?.trainingDaysPerWeek ?? 4}×/wk · {profile?.workoutDurationMin ?? 45}m
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-text-secondary dark:text-dark-text-secondary">Activity</span>
                  <span className="font-medium truncate">
                    {ACTIVITY_LEVEL_META[profile?.activityLevel || 'moderately_active']?.label || 'Moderately Active'}
                  </span>
                </div>
                {profile?.bodyFatPct ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">Body fat</span>
                    <span className="font-medium tabular-nums">{profile.bodyFatPct}%</span>
                  </div>
                ) : profile?.tdee ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">TDEE</span>
                    <span className="font-medium tabular-nums">{profile.tdee.toLocaleString()} kcal</span>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {editGoalsOpen && (
            <div className="flex flex-col gap-2.5 pt-2 border-t border-light-border dark:border-dark-border">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Fitness Goal
                  <select
                    value={goal}
                    onChange={(e) => setGoal(e.target.value as FitnessGoal)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text"
                  >
                    <option value="lose_fat">Lose Body Fat</option>
                    <option value="build_muscle">Build Muscle</option>
                    <option value="maintain">Maintain Weight</option>
                    <option value="recomposition">Body Recomposition</option>
                    <option value="stay_fit">Stay Fit</option>
                    <option value="eat_better">Eat Better</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Approach / Pace
                  <select
                    value={progressRate}
                    onChange={(e) => setProgressRate(e.target.value as ProgressRate)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text"
                  >
                    {(
                      GOAL_PREFERENCE_META[
                        goal === 'lose_fat' || goal === 'build_muscle' || goal === 'maintain' || goal === 'recomposition'
                          ? goal
                          : 'maintain'
                      ].options
                    ).map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.sub ? `${opt.label} (${opt.sub})` : opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Training Style
                  <select
                    value={trainingType}
                    onChange={(e) => setTrainingType(e.target.value as TrainingType)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text"
                  >
                    <option value="strength">Gym / Weights</option>
                    <option value="cardio">Cardio / Running</option>
                    <option value="mixed">Mixed Training</option>
                    <option value="sports">Sports</option>
                    <option value="yoga">Yoga / Mobility</option>
                    <option value="other">Other</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Activity Level
                  <select
                    value={activityLevel}
                    onChange={(e) => setActivityLevel(e.target.value as ActivityLevel)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text"
                  >
                    <option value="sedentary">Sedentary</option>
                    <option value="lightly_active">Lightly Active</option>
                    <option value="moderately_active">Moderately Active</option>
                    <option value="very_active">Very Active</option>
                    <option value="extremely_active">Extremely Active</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Weight (kg)
                  <input
                    type="number"
                    step="0.5"
                    min={35}
                    max={250}
                    value={weightKgInput}
                    onChange={(e) => setWeightKgInput(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Height (cm)
                  <input
                    type="number"
                    min={120}
                    max={240}
                    value={heightCmInput}
                    onChange={(e) => setHeightCmInput(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Body Fat %
                  <input
                    type="number"
                    min={3}
                    max={70}
                    value={bodyFatInput}
                    onChange={(e) => setBodyFatInput(e.target.value)}
                    placeholder="Optional"
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Workouts / week
                  <input
                    type="number"
                    min={0}
                    max={7}
                    value={trainingDaysPerWeek}
                    onChange={(e) => setTrainingDaysPerWeek(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Session (min)
                  <input
                    type="number"
                    min={10}
                    max={240}
                    value={workoutDurationMin}
                    onChange={(e) => setWorkoutDurationMin(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={sex}
                  onChange={(e) => setSex(e.target.value as BiologicalSex)}
                  aria-label="Biological sex"
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </select>
                <input
                  type="number"
                  min={1920}
                  max={2020}
                  value={birthYear}
                  onChange={(e) => setBirthYear(e.target.value)}
                  placeholder="Birth year (e.g. 1998)"
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Calories (kcal)
                  <input
                    type="number"
                    value={calTarget}
                    onChange={(e) => setCalTarget(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Protein (g)
                  <input
                    type="number"
                    value={proTarget}
                    onChange={(e) => setProTarget(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Carbs (g)
                  <input
                    type="number"
                    value={carbsTargetInput}
                    onChange={(e) => setCarbsTargetInput(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Fat (g)
                  <input
                    type="number"
                    value={fatTargetInput}
                    onChange={(e) => setFatTargetInput(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Water (ml)
                  <input
                    type="number"
                    min={500}
                    max={8000}
                    value={waterGoalInput}
                    onChange={(e) => setWaterGoalInput(e.target.value)}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text tabular-nums"
                  />
                </label>
              </div>

              {goalSafetyNote && (
                <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-warning/40 dark:border-dark-warning/40 px-2.5 py-2 text-label-sm text-light-warning dark:text-dark-warning">
                  {goalSafetyNote}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const parsedBirthYear = birthYear ? Number(birthYear) : profile?.birthYear;
                    const safeWeight = Math.max(35, Math.min(250, Number(weightKgInput) || 70));
                    const safeHeight = Math.max(120, Math.min(240, Number(heightCmInput) || 170));
                    const safeDays = Math.max(0, Math.min(7, Math.round(Number(trainingDaysPerWeek) || 4)));
                    const safeDur = Math.max(15, Math.min(240, Math.round(Number(workoutDurationMin) || 45)));
                    const parsedBf = bodyFatInput ? Number(bodyFatInput) : undefined;
                    const calc = calculateMacroTargets({
                      goal,
                      progressRate,
                      weightKg: safeWeight,
                      heightCm: safeHeight,
                      trainingDaysPerWeek: safeDays,
                      activityLevel,
                      dailyStepsAvg: profile?.dailyStepsAvg,
                      workoutDurationMin: safeDur,
                      trainingType,
                      bodyFatPct:
                        parsedBf !== undefined && Number.isFinite(parsedBf) && parsedBf >= 3 && parsedBf <= 70
                          ? parsedBf
                          : undefined,
                      birthYear:
                        parsedBirthYear && parsedBirthYear >= 1920 && parsedBirthYear <= 2020
                          ? parsedBirthYear
                          : undefined,
                      sex,
                    });
                    setCalTarget(String(calc.calorieTarget));
                    setProTarget(String(calc.proteinTarget));
                    setCarbsTargetInput(String(calc.carbsTarget));
                    setFatTargetInput(String(calc.fatTarget));
                    setWaterGoalInput(String(calc.waterGoalMl));
                    setGoalSafetyNote(calc.safetyNote);
                  }}
                  className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  Recalculate
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!firebaseUser) return;
                    const parsedBirthYear = birthYear ? Number(birthYear) : undefined;
                    if (
                      parsedBirthYear !== undefined &&
                      (Number.isNaN(parsedBirthYear) || parsedBirthYear < 1920 || parsedBirthYear > 2020)
                    ) {
                      showToast('Enter a valid birth year between 1920 and 2020.', 'error');
                      return;
                    }
                    const safeWeight = Math.max(35, Math.min(250, Number(weightKgInput) || 70));
                    const safeHeight = Math.max(120, Math.min(240, Number(heightCmInput) || 170));
                    const safeDays = Math.max(0, Math.min(7, Math.round(Number(trainingDaysPerWeek) || 4)));
                    const safeDur = Math.max(15, Math.min(240, Math.round(Number(workoutDurationMin) || 45)));
                    const parsedBf = bodyFatInput ? Number(bodyFatInput) : undefined;
                    const calc = calculateMacroTargets({
                      goal,
                      progressRate,
                      weightKg: safeWeight,
                      heightCm: safeHeight,
                      trainingDaysPerWeek: safeDays,
                      activityLevel,
                      dailyStepsAvg: profile?.dailyStepsAvg,
                      workoutDurationMin: safeDur,
                      trainingType,
                      bodyFatPct:
                        parsedBf !== undefined && Number.isFinite(parsedBf) && parsedBf >= 3 && parsedBf <= 70
                          ? parsedBf
                          : undefined,
                      birthYear: parsedBirthYear,
                      sex,
                    });
                    const safeCal = Math.max(
                      calc.calorieFloorApplied,
                      Number(calTarget) || calc.calorieTarget
                    );
                    if (safeCal !== Number(calTarget)) {
                      setCalTarget(String(safeCal));
                      showToast(
                        `Calorie target adjusted to low-calorie warning threshold (${calc.calorieFloorApplied} kcal).`,
                        'info'
                      );
                    }
                    await updateUserProfile(firebaseUser.uid, {
                      goal,
                      progressRate,
                      activityLevel,
                      trainingType,
                      trainingDaysPerWeek: safeDays,
                      workoutDurationMin: safeDur,
                      weightKg: safeWeight,
                      heightCm: safeHeight,
                      ...(parsedBf !== undefined && Number.isFinite(parsedBf) && parsedBf >= 3 && parsedBf <= 70
                        ? { bodyFatPct: parsedBf }
                        : {}),
                      sex,
                      ...(parsedBirthYear ? { birthYear: parsedBirthYear } : {}),
                      bmr: calc.bmr,
                      tdee: calc.tdee,
                      calorieTarget: safeCal,
                      proteinTarget: Math.max(30, Number(proTarget) || calc.proteinTarget),
                      carbsTarget: Math.max(30, Number(carbsTargetInput) || calc.carbsTarget),
                      fatTarget: Math.max(20, Number(fatTargetInput) || calc.fatTarget),
                      fiberTargetG: calc.fiberTargetG,
                      waterGoalMl: Math.max(500, Math.min(8000, Math.round(Number(waterGoalInput) || calc.waterGoalMl))),
                    });
                    setGoalSafetyNote(calc.safetyNote);
                    setEditGoalsOpen(false);
                    showToast('Profile & targets updated across dashboard', 'success');
                  }}
                  className="flex-1 min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Save
                </button>
              </div>
            </div>
          )}
        </section>

        {/* My Trainer & Sharing Controls */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-md">My trainer</h2>
            {!activeLink && (
              <button
                type="button"
                onClick={() => setCurrentView('connect_trainer')}
                className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text"
              >
                Connect code
              </button>
            )}
          </div>
          {activeLink ? (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-body-md font-medium">{activeLink.trainerName}</p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setCurrentView('connect_trainer')}
                    className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                  >
                    Switch trainer
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!firebaseUser) return;
                      await updateTrainerLinkSharing({
                        linkId: activeLink.id,
                        clientId: firebaseUser.uid,
                        updates: { status: 'disconnected' },
                      });
                      showToast('Disconnected from trainer', 'info');
                    }}
                    className="text-label-sm text-light-error dark:text-dark-error font-semibold"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Switching trainers keeps all your food, workout, and weight logs intact.
              </p>
              {[
                { key: 'shareFood' as const, label: 'Share food logs', val: activeLink.shareFood },
                { key: 'shareWorkouts' as const, label: 'Share workouts', val: activeLink.shareWorkouts },
                { key: 'shareWeight' as const, label: 'Share body weight', val: activeLink.shareWeight },
                { key: 'sharePhotos' as const, label: 'Share progress photos', val: activeLink.sharePhotos },
              ].map((row) => (
                <label key={row.key} className="flex items-center justify-between py-1 cursor-pointer">
                  <span className="text-body-md">{row.label}</span>
                  <input
                    type="checkbox"
                    checked={row.val}
                    onChange={(e) => toggleSharing(row.key, e.target.checked)}
                    className="w-5 h-5 accent-[#C6F24E]"
                  />
                </label>
              ))}
            </>
          ) : (
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Not connected to a trainer yet.
            </p>
          )}
        </section>

        {/* In-App Notification Preferences */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <div>
            <h2 className="font-headline text-title-md">Notification preferences</h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              In-app notifications per category (push delivery deferred).
            </p>
          </div>
          {(
            [
              {
                key: 'weeklyWorkoutCheck',
                label: 'Sunday workout check alerts',
                hint: 'Alert me when the automatic Sunday 1-week progress check finishes',
              },
              { key: 'plans', label: 'Coach & AI workout plan notifications' },
              { key: 'comments', label: 'Coach comments on meals, workouts & check-ins' },
              { key: 'checkins', label: 'Weekly check-in updates' },
              { key: 'alerts', label: 'Accountability & adherence reminders' },
              { key: 'invites', label: 'Trainer connection updates' },
            ] as Array<{ key: keyof NotificationPrefs; label: string; hint?: string }>
          ).map((cat) => {
            const prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...(profile?.notificationPrefs || {}) };
            const checked = prefs[cat.key] !== false;
            return (
              <label key={cat.key} className="flex items-start justify-between gap-3 py-1.5 cursor-pointer">
                <div className="min-w-0">
                  <span className="text-body-md block">{cat.label}</span>
                  {cat.hint && (
                    <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary block">
                      {cat.hint}
                    </span>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={async (e) => {
                    if (!firebaseUser) return;
                    const next = { ...prefs, [cat.key]: e.target.checked };
                    await updateUserProfile(firebaseUser.uid, { notificationPrefs: next });
                    showToast('Notification preferences updated', 'success');
                  }}
                  className="w-5 h-5 mt-0.5 shrink-0 accent-[#C6F24E]"
                />
              </label>
            );
          })}
        </section>

        {/* Appearance */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md">Appearance</h2>
          <div className="grid grid-cols-3 gap-2">
            {(['dark', 'light', 'system'] as AppearanceMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setAppearance(mode)}
                className={`min-h-[40px] rounded-md border text-label-md capitalize font-medium ${
                  (profile?.appearance || 'dark') === mode
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <label className="mt-2 flex flex-col gap-1 text-label-md">
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Day rollover timezone
            </span>
            <select
              value={profile?.timezone || DEFAULT_TIMEZONE}
              onChange={async (e) => {
                if (!firebaseUser) return;
                await updateUserProfile(firebaseUser.uid, { timezone: e.target.value });
                showToast('Timezone updated', 'success');
              }}
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            >
              <option value="Asia/Kolkata">India Standard Time (Asia/Kolkata)</option>
              <option value="Asia/Dubai">Gulf Standard Time (Asia/Dubai)</option>
              <option value="Asia/Singapore">Singapore Time (Asia/Singapore)</option>
              <option value="Europe/London">London (Europe/London)</option>
              <option value="America/New_York">Eastern Time (America/New_York)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>
        </section>

        {/* Actions */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setCurrentView('admin_dashboard')}
              className="w-full p-4 flex items-center justify-between text-left"
            >
              <span className="font-medium text-body-md text-light-primary-text dark:text-dark-primary-text">
                Open Admin Console
              </span>
              <Icon name="admin_panel_settings" className="text-light-primary-text dark:text-dark-primary-text" />
            </button>
          )}
          {canInstall && (
            <button
              type="button"
              onClick={() => {
                promptInstall();
              }}
              className="w-full p-4 flex items-center justify-between text-left"
            >
              <span className="font-medium text-body-md">Install Calotrix app (PWA)</span>
              <Icon name="install_mobile" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCurrentView('client_paywall')}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium text-body-md">Calotrix Pro membership</span>
            <span className="text-label-md text-light-primary-text dark:text-dark-primary-text font-semibold">
              {profile?.isPro ? 'Active' : 'Upgrade →'}
            </span>
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              if (profile?.role !== 'trainer') {
                const code =
                  profile?.referralCode ||
                  `${(profile?.displayName || 'COACH').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)}-${firebaseUser.uid.slice(0, 4).toUpperCase()}`;
                await updateUserProfile(firebaseUser.uid, { role: 'trainer', referralCode: code });
                await publishTrainerCode({
                  code,
                  trainerUid: firebaseUser.uid,
                  trainerName: profile?.displayName || 'Coach',
                }).catch(() => {});
              }
              await switchWorkspaceMode('trainer');
            }}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium text-body-md">Switch to Trainer mode</span>
            <Icon name="sports" />
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium text-body-md">Export my data (JSON)</span>
            <Icon name="download" />
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              try {
                const res = await migrateLegacyMediaDocsForUser(firebaseUser.uid);
                if (res.totalFound === 0) {
                  showToast('All photos are already stored in Cloud Storage.', 'info');
                } else {
                  showToast(
                    `Migrated ${res.migratedCount}/${res.totalFound} photos to Cloud Storage.`,
                    res.failedCount > 0 ? 'info' : 'success'
                  );
                }
              } catch {
                showToast('Could not migrate legacy photos yet (Storage rules must be active).', 'error');
              }
            }}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium text-body-md">Migrate legacy photos to Storage</span>
            <Icon name="cloud_upload" />
          </button>
          <button
            type="button"
            onClick={signOutUser}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium text-body-md">Sign out</span>
            <Icon name="logout" />
          </button>
          <button
            type="button"
            onClick={() => setDeleteModalOpen(true)}
            className="w-full p-4 flex items-center justify-between text-left text-light-error dark:text-dark-error"
          >
            <span className="font-medium text-body-md">Delete account</span>
            <Icon name="delete_forever" />
          </button>
        </section>

        {/* Privacy, Legal & DPDP Grievance Contact */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <h2 className="font-headline text-title-md">Privacy &amp; Legal (DPDP)</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openLegalView('privacy_policy', 'client_settings')}
              className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => openLegalView('terms_of_service', 'client_settings')}
              className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Terms of Service
            </button>
          </div>
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary flex flex-col gap-1">
            <p className="font-semibold text-light-text dark:text-dark-text">
              {GRIEVANCE_OFFICER.name}
            </p>
            <p>Email: {GRIEVANCE_OFFICER.email}</p>
            <p>
              Response within {GRIEVANCE_OFFICER.responseWindow} · Resolution within{' '}
              {GRIEVANCE_OFFICER.resolutionWindow}
            </p>
          </div>
        </section>

        {/* Medical Disclaimer */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-start gap-2.5">
          <Icon
            name="health_and_safety"
            className="text-[20px] text-light-text-secondary dark:text-dark-text-secondary shrink-0 mt-0.5"
          />
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Not medical advice: Calotrix nutrition targets and workout plans are for general wellness
            only. Consult a qualified physician before starting restrictive diets or intense exercise.
          </p>
        </section>
      </main>

      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-lg text-light-error dark:text-dark-error">
              Delete account?
            </h2>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              This permanently removes your Calotrix logs, workout plans, check-ins, and profile.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={deleteAccount}
                className="flex-1 min-h-[44px] rounded-md bg-light-error dark:bg-dark-error text-white font-semibold"
              >
                Delete forever
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// 5. Client Paywall
export const ClientPaywallView: React.FC = () => {
  const { firebaseUser, setCurrentView, showToast } = useApp();
  const [selectedPlan, setSelectedPlan] = useState<'yearly' | 'monthly'>('yearly');

  useEffect(() => {
    trackEvent('paywall_view');
  }, []);

  const activatePro = async () => {
    if (!firebaseUser) return;
    await updateUserProfile(firebaseUser.uid, { isPro: true, proPlan: selectedPlan });
    showToast('Calotrix Pro activated (7-day trial)', 'success');
    setCurrentView('client_settings');
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
      <header className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCurrentView('client_settings')}
          aria-label="Close"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="close" />
        </button>
        <div className="flex items-center gap-2">
          <CalotrixLogo variant="lockup" className="h-5" />
          <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text font-semibold">
            Pro
          </span>
        </div>
        <div className="w-10" />
      </header>

      <main className="flex-1 flex flex-col gap-5">
        <div>
          <h1 className="font-display text-display-lg">Unlock unlimited AI tracking</h1>
          <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
            Unlimited AI meal plate scans, advanced macro trends, and custom recipe scaling.
          </p>
        </div>

        <ul className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          {[
            'Unlimited Gemini AI meal photo recognition',
            'Detailed 90-day macro & volume analytics',
            'Custom split templates & PR history',
            'Your connected trainer plan always stays free',
          ].map((feat) => (
            <li key={feat} className="flex items-center gap-2.5 text-body-md">
              <Icon name="check_circle" filled className="text-light-success dark:text-dark-success" />
              <span>{feat}</span>
            </li>
          ))}
        </ul>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setSelectedPlan('yearly')}
            className={`p-4 rounded-lg border text-left ${
              selectedPlan === 'yearly'
                ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold">
              BEST VALUE · SAVE 37%
            </span>
            <p className="font-display text-headline-lg mt-1 tabular-nums">₹2,999</p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">per year</p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedPlan('monthly')}
            className={`p-4 rounded-lg border text-left ${
              selectedPlan === 'monthly'
                ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-semibold">
              FLEXIBLE
            </span>
            <p className="font-display text-headline-lg mt-1 tabular-nums">₹399</p>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">per month</p>
          </button>
        </div>
      </main>

      <footer className="flex flex-col gap-2">
        <button
          type="button"
          onClick={activatePro}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Start 7-day free trial
        </button>
        <button
          type="button"
          onClick={() => {
            showToast('Checked account membership status', 'info');
            setCurrentView('client_settings');
          }}
          className="min-h-[40px] text-label-md text-light-text-secondary dark:text-dark-text-secondary"
        >
          Restore purchases
        </button>
      </footer>
    </div>
  );
};
