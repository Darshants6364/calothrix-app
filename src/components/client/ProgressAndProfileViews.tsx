import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { calculateMacroTargets } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import { trackEvent } from '../../lib/analytics.ts';
import { emitTableChange, supabase } from '../../lib/supabase.ts';
import { generateWeeklySummaryWithAI } from '../../services/aiService.ts';
import {
  createBillingOrderApi,
  getBillingStatusApi,
  startProTrialApi,
  verifyBillingPaymentApi,
} from '../../services/api/index.ts';
import { getAppPlatform, isNativeApp } from '../../lib/platform.ts';
import {
  isNativePurchasesAvailable,
  loadNativePlans,
  purchaseNativePlan,
  restoreNativePurchases,
  type NativePlanOption,
} from '../../lib/purchases.ts';
import { openRazorpayCheckout } from '../../lib/razorpayCheckout.ts';
import { hapticSuccess } from '../../lib/haptics.ts';
import {
  createProgressLog,
  createWeeklyCheckIn,
  ensureChatThread,
  exportAllUserAccountData,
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
  WorkoutExperienceLevel,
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
import { EXPERIENCE_PROGRAMMING_PROFILES } from '../../utils/workoutIntelligence.ts';
import {
  Avatar,
  CalotrixLogo,
  ClientBottomNav,
  ConfirmDialog,
  Icon,
  MediaImage,
} from '../shared/CommonUI.tsx';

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
    dietPlans,
    workoutPlans,
    weeklySummaries,
    planRevisions,
    weeklyCoachingRunning,
    weeklyCoachingDeciding,
    runWeeklyCoachingEvaluation,
    decideWeeklyCoachingProposal,
    setCurrentView,
    openAiAssistant,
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
  const [revisionsExpanded, setRevisionsExpanded] = useState(false);
  const [scheduleNote, setScheduleNote] = useState('');
  const [editKcal, setEditKcal] = useState<string>('');
  const [editProtein, setEditProtein] = useState<string>('');
  const [editCarbs, setEditCarbs] = useState<string>('');
  const [editFat, setEditFat] = useState<string>('');
  const [editWorkoutDays, setEditWorkoutDays] = useState<string>('');
  const [editDurationMin, setEditDurationMin] = useState<string>('');
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const latestAdaptiveSummary = weeklySummaries[0] || null;

  useEffect(() => {
    if (!latestAdaptiveSummary) return;
    setEditKcal(String(latestAdaptiveSummary.nutritionAdaptation.targetKcal || 2000));
    setEditProtein(String(latestAdaptiveSummary.nutritionAdaptation.targetProtein || 130));
    setEditCarbs(String(latestAdaptiveSummary.nutritionAdaptation.targetCarbs || 200));
    setEditFat(String(latestAdaptiveSummary.nutritionAdaptation.targetFat || 65));
    setEditWorkoutDays(String(latestAdaptiveSummary.workoutAdaptation.targetDaysPerWeek || 4));
    setEditDurationMin(String(latestAdaptiveSummary.workoutAdaptation.targetDurationMin || 45));
  }, [
    latestAdaptiveSummary?.id,
    latestAdaptiveSummary?.approvalStatus,
    latestAdaptiveSummary?.nutritionAdaptation.targetKcal,
    latestAdaptiveSummary?.nutritionAdaptation.targetProtein,
    latestAdaptiveSummary?.workoutAdaptation.targetDaysPerWeek,
  ]);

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
        const weekCutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const { data: scanRows } = await supabase
          .from('ai_scans')
          .select('id, created_at')
          .eq('user_id', firebaseUser.uid)
          .gte('created_at', weekCutoffIso);
        const recentCount = Array.isArray(scanRows) ? scanRows.length : 0;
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
    const parseOptCm = (raw: string, fallback?: number) => {
      const trimmed = raw.trim();
      if (!trimmed) return fallback;
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    try {
      await createProgressLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareWeight),
        logDate: todayDateIso(),
        weightKg: Number.isFinite(latestWeight) && latestWeight > 0 ? latestWeight : 70,
        waistCm: parseOptCm(waistInput, latestMeasurement?.waistCm),
        chestCm: parseOptCm(chestInput, latestMeasurement?.chestCm),
        armsCm: parseOptCm(armsInput, latestMeasurement?.armsCm),
      });
      setMeasureOpen(false);
      showToast('Measurements updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update measurements.', 'error');
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-headline-lg min-w-0 flex-1 truncate">Progress</h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                openAiAssistant({
                  topic: 'progress',
                  initialPrompt: 'How was my previous week and what should I improve this week?',
                })
              }
              aria-label="Ask AI progress coach"
              className="min-h-[44px] px-2.5 sm:px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="psychology" className="text-[18px]" />
              <span>AI</span>
              <span className="hidden min-[390px]:inline">Coach</span>
            </button>
            {onOpenWeightModal && (
              <button
                type="button"
                onClick={onOpenWeightModal}
                className="min-h-[44px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold whitespace-nowrap shrink-0"
              >
                + Log weight
              </button>
            )}
          </div>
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
              className={`min-h-[40px] px-2 rounded-sm text-label-md font-semibold whitespace-nowrap truncate ${
                range === r.id ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : 'text-light-text-secondary dark:text-dark-text-secondary'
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

        {/* Unified Weekly Adaptive Coaching Engine */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-headline text-title-md">Weekly Adaptive Coaching</h2>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {latestAdaptiveSummary
                  ? `${latestAdaptiveSummary.periodStart} to ${latestAdaptiveSummary.periodEnd} · ${latestAdaptiveSummary.timezone}`
                  : `${weeklySummaryStats.weekStart} to ${weeklySummaryStats.weekEnd} · ${userTz}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={weeklyCoachingRunning}
                onClick={() =>
                  runWeeklyCoachingEvaluation({
                    triggerSource: 'manual',
                    timezone: userTz,
                    forceRegenerate: Boolean(latestAdaptiveSummary),
                    ...(scheduleNote.trim() ? { activityScheduleNote: scheduleNote.trim() } : {}),
                  }).catch(() => {})
                }
                className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Icon name="tune" className="text-[16px]" />
                <span>
                  {weeklyCoachingRunning
                    ? 'Evaluating...'
                    : latestAdaptiveSummary
                      ? 'Re-evaluate week'
                      : 'Run adaptive review'}
                </span>
              </button>
              <button
                type="button"
                disabled={aiLoading}
                onClick={handleGenerateAiWeeklySummary}
                className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Icon name="auto_awesome" className="text-[15px]" />
                <span>{aiLoading ? 'Summarizing...' : 'AI recap'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Avg kcal</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestAdaptiveSummary?.metrics.currentAvgCalories ?? weeklySummaryStats.avgCalories}
              </p>
              {latestAdaptiveSummary?.metrics.previousAvgCalories !== null &&
                latestAdaptiveSummary?.metrics.previousAvgCalories !== undefined && (
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    Prev {latestAdaptiveSummary.metrics.previousAvgCalories}
                  </p>
                )}
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Avg protein</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestAdaptiveSummary?.metrics.currentAvgProtein ?? weeklySummaryStats.avgProtein}g
              </p>
              {latestAdaptiveSummary?.metrics.previousAvgProtein !== null &&
                latestAdaptiveSummary?.metrics.previousAvgProtein !== undefined && (
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    Prev {latestAdaptiveSummary.metrics.previousAvgProtein}g
                  </p>
                )}
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Workouts</p>
              <p className="font-headline text-title-md tabular-nums">
                {latestAdaptiveSummary?.metrics.currentWorkoutsCompleted ?? weeklySummaryStats.workoutsCompleted}
                {latestAdaptiveSummary
                  ? `/${latestAdaptiveSummary.metrics.plannedWorkoutsPerWeek}`
                  : ''}
              </p>
              {latestAdaptiveSummary?.metrics.previousWorkoutsCompleted !== null &&
                latestAdaptiveSummary?.metrics.previousWorkoutsCompleted !== undefined && (
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    Prev {latestAdaptiveSummary.metrics.previousWorkoutsCompleted}
                  </p>
                )}
            </div>
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Protein hit</p>
              <p className="font-headline text-title-md tabular-nums">{weeklySummaryStats.proteinHitDays}/7d</p>
              {latestAdaptiveSummary && (
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {latestAdaptiveSummary.metrics.wellLoggedFoodDays} logged days
                </p>
              )}
            </div>
          </div>

          <input
            type="text"
            value={scheduleNote}
            onChange={(e) => setScheduleNote(e.target.value)}
            placeholder="Optional schedule or travel note for next week (e.g. only 3 gym days available)"
            className="w-full rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-sm"
          />

          {latestAdaptiveSummary && (() => {
            const draftDiet = latestAdaptiveSummary.proposedDietPlanId
              ? dietPlans.find((d) => d.id === latestAdaptiveSummary.proposedDietPlanId)
              : undefined;
            const draftWorkout = latestAdaptiveSummary.proposedWorkoutPlanId
              ? workoutPlans.find((w) => w.id === latestAdaptiveSummary.proposedWorkoutPlanId)
              : undefined;
            const isTrainerManagedDraft = Boolean(
              latestAdaptiveSummary.trainerId &&
                ((draftDiet && draftDiet.ownerId === latestAdaptiveSummary.trainerId) ||
                  (draftWorkout && draftWorkout.ownerId === latestAdaptiveSummary.trainerId))
            );
            const floorKcal = latestAdaptiveSummary.nutritionAdaptation.calorieFloorApplied || 1200;

            return (
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/35 dark:border-dark-primary/35 p-3.5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
                    {latestAdaptiveSummary.decision.replace(/_/g, ' ')} · Data: {latestAdaptiveSummary.dataReliability}
                  </span>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary capitalize">
                    Status: {latestAdaptiveSummary.approvalStatus.replace(/_/g, ' ')}
                  </span>
                </div>

                <div>
                  <p className="font-headline text-title-md">{latestAdaptiveSummary.headline}</p>
                  <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                    {latestAdaptiveSummary.summary}
                  </p>
                </div>

                {latestAdaptiveSummary.incompleteLoggingDays > 0 && (
                  <p className="text-label-sm text-light-warning dark:text-dark-warning">
                    {latestAdaptiveSummary.incompleteLoggingDays} unlogged/partial day(s) excluded from adherence cuts so missing logs are never mistaken for non-adherence.
                  </p>
                )}

                {latestAdaptiveSummary.warnings.length > 0 && (
                  <ul className="list-disc pl-4 text-label-sm text-light-text-secondary dark:text-dark-text-secondary flex flex-col gap-0.5">
                    {latestAdaptiveSummary.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-1">
                    <p className="text-label-sm font-semibold">
                      Nutrition · {latestAdaptiveSummary.nutritionAdaptation.action.replace(/_/g, ' ')}
                    </p>
                    <p className="text-label-md font-semibold tabular-nums">
                      {latestAdaptiveSummary.nutritionAdaptation.previousTargetKcal} →{' '}
                      {latestAdaptiveSummary.nutritionAdaptation.targetKcal} kcal · P{' '}
                      {latestAdaptiveSummary.nutritionAdaptation.targetProtein}g
                    </p>
                    <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      Safety floor: {floorKcal} kcal · Fiber {latestAdaptiveSummary.nutritionAdaptation.targetFiberG}g
                    </p>
                    {latestAdaptiveSummary.nutritionAdaptation.reasons[0] && (
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                        {latestAdaptiveSummary.nutritionAdaptation.reasons[0]}
                      </p>
                    )}
                  </div>

                  <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-1">
                    <p className="text-label-sm font-semibold">
                      Workout · {latestAdaptiveSummary.workoutAdaptation.action.replace(/_/g, ' ')}
                    </p>
                    <p className="text-label-md font-semibold tabular-nums">
                      {latestAdaptiveSummary.workoutAdaptation.previousDaysPerWeek}d →{' '}
                      {latestAdaptiveSummary.workoutAdaptation.targetDaysPerWeek}d/wk ·{' '}
                      {latestAdaptiveSummary.workoutAdaptation.targetDurationMin} min
                    </p>
                    {latestAdaptiveSummary.workoutAdaptation.deloadRecommended && (
                      <p className="text-[11px] text-light-warning dark:text-dark-warning font-semibold">
                        Recovery deload week recommended
                      </p>
                    )}
                    {latestAdaptiveSummary.workoutAdaptation.reasons[0] && (
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                        {latestAdaptiveSummary.workoutAdaptation.reasons[0]}
                      </p>
                    )}
                  </div>
                </div>

                {latestAdaptiveSummary.approvalStatus === 'pending' && (
                  <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-3 flex flex-col gap-3">
                    {isTrainerManagedDraft ? (
                      <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                        Coach-managed draft: your trainer will review and publish updates before your active plan changes.
                      </p>
                    ) : (
                      <>
                        <div>
                          <p className="font-headline text-label-md">Review &amp; edit draft before activating</p>
                          <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                            Your current active plans stay unchanged until you approve or edit below.
                          </p>
                        </div>

                        {latestAdaptiveSummary.proposedDietPlanId && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <label className="flex flex-col gap-1 text-[11px]">
                              Calories (min {floorKcal})
                              <input
                                type="number"
                                min={floorKcal}
                                value={editKcal}
                                onChange={(e) => setEditKcal(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[11px]">
                              Protein (g)
                              <input
                                type="number"
                                min={30}
                                value={editProtein}
                                onChange={(e) => setEditProtein(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[11px]">
                              Carbs (g)
                              <input
                                type="number"
                                min={20}
                                value={editCarbs}
                                onChange={(e) => setEditCarbs(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[11px]">
                              Fat (g)
                              <input
                                type="number"
                                min={20}
                                value={editFat}
                                onChange={(e) => setEditFat(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                          </div>
                        )}

                        {latestAdaptiveSummary.proposedWorkoutPlanId && (
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1 text-[11px]">
                              Training days / week
                              <input
                                type="number"
                                min={1}
                                max={7}
                                value={editWorkoutDays}
                                onChange={(e) => setEditWorkoutDays(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[11px]">
                              Session duration (min)
                              <input
                                type="number"
                                min={15}
                                max={180}
                                value={editDurationMin}
                                onChange={(e) => setEditDurationMin(e.target.value)}
                                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                              />
                            </label>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={weeklyCoachingDeciding}
                            onClick={() =>
                              decideWeeklyCoachingProposal({
                                summaryId: latestAdaptiveSummary.id,
                                action: 'accept',
                              }).catch(() => {})
                            }
                            className="min-h-[38px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-50"
                          >
                            Accept &amp; activate
                          </button>
                          <button
                            type="button"
                            disabled={weeklyCoachingDeciding}
                            onClick={() =>
                              decideWeeklyCoachingProposal({
                                summaryId: latestAdaptiveSummary.id,
                                action: 'edit',
                                edits: {
                                  ...(latestAdaptiveSummary.proposedDietPlanId
                                    ? {
                                        targetKcal: Math.max(floorKcal, Number(editKcal) || floorKcal),
                                        targetProtein: Math.max(30, Number(editProtein) || 120),
                                        targetCarbs: Math.max(20, Number(editCarbs) || 180),
                                        targetFat: Math.max(20, Number(editFat) || 60),
                                      }
                                    : {}),
                                  ...(latestAdaptiveSummary.proposedWorkoutPlanId
                                    ? {
                                        daysPerWeek: Math.max(1, Math.min(7, Number(editWorkoutDays) || 4)),
                                        durationMin: Math.max(15, Math.min(180, Number(editDurationMin) || 45)),
                                      }
                                    : {}),
                                },
                              }).catch(() => {})
                            }
                            className="min-h-[38px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text text-label-sm font-semibold disabled:opacity-50"
                          >
                            Save edits &amp; activate
                          </button>
                          <button
                            type="button"
                            disabled={weeklyCoachingDeciding}
                            onClick={() =>
                              decideWeeklyCoachingProposal({
                                summaryId: latestAdaptiveSummary.id,
                                action: 'reject',
                                rejectionReason: 'Kept existing active plan after review.',
                              }).catch(() => {})
                            }
                            className="min-h-[38px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium disabled:opacity-50"
                          >
                            Keep current plan
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {planRevisions.length > 0 && (
            <div className="border-t border-light-border dark:border-dark-border pt-2.5">
              <button
                type="button"
                onClick={() => setRevisionsExpanded((v) => !v)}
                className="w-full flex items-center justify-between text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary"
              >
                <span>Plan version history ({planRevisions.length})</span>
                <Icon name={revisionsExpanded ? 'expand_less' : 'expand_more'} className="text-[18px]" />
              </button>
              {revisionsExpanded && (
                <div className="mt-2 flex flex-col gap-1.5">
                  {planRevisions.slice(0, 6).map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold capitalize">
                          {rev.planType} v{rev.version} · {rev.action.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary capitalize">
                          by {rev.actorRole}
                        </span>
                      </div>
                      <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                        {rev.summary}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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
                  <p className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-primary/40 dark:border-dark-primary/40 px-2.5 py-1.5 text-label-sm">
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
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="font-headline text-headline-lg truncate">Week {weeklyCheckIns.length + 1} check-in</h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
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
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setCurrentView('client_home')}
            aria-label="Back"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
          >
            <Icon name="arrow_back" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="font-headline text-title-md truncate">
              {activeLink ? activeLink.trainerName : 'Coach Chat'}
            </h1>
            <p className="text-label-sm text-light-success dark:text-dark-success truncate">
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
  const [experienceLevel, setExperienceLevel] = useState<WorkoutExperienceLevel>(
    profile?.experienceLevel || 'beginner'
  );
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
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    if (!profile || editGoalsOpen) return;
    setGoal(profile.goal || 'maintain');
    setProgressRate(profile.progressRate || 'moderate');
    setActivityLevel(profile.activityLevel || 'moderately_active');
    setTrainingType(profile.trainingType || 'strength');
    setExperienceLevel(profile.experienceLevel || 'beginner');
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

  const handleExportJson = async () => {
    if (!firebaseUser) return;
    try {
      const data = await exportAllUserAccountData(firebaseUser.uid);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `calotrix-export-${todayDateIso()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported complete account data (JSON)', 'success');
    } catch {
      const fallback = {
        exportedAt: new Date().toISOString(),
        profile,
        privateInfo,
        progressLogs,
        mealLogs,
        workoutSessions,
      };
      const blob = new Blob([JSON.stringify(fallback, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `calotrix-export-${todayDateIso()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported available cached data (JSON)', 'info');
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCurrentView('client_home')}
          aria-label="Back"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-headline-lg min-w-0 flex-1 truncate">Profile &amp; settings</h1>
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
          <span className="px-2.5 py-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold">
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
                    {TRAINING_TYPE_META[profile?.trainingType || 'strength']?.label || 'Gym / Weights'} ·{' '}
                    {EXPERIENCE_PROGRAMMING_PROFILES[profile?.experienceLevel || 'beginner'].label}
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

              <label className="flex flex-col gap-1 text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Workout Experience Level
                <select
                  value={experienceLevel}
                  onChange={(e) => setExperienceLevel(e.target.value as WorkoutExperienceLevel)}
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md text-light-text dark:text-dark-text"
                >
                  <option value="beginner">Beginner — Simple movements, gradual volume &amp; guidance</option>
                  <option value="intermediate">Intermediate — Structured splits &amp; overload</option>
                  <option value="advanced">Advanced — Periodization, RPE/RIR &amp; deloads</option>
                  <option value="custom">Custom — User-defined split &amp; manual editing</option>
                </select>
                <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  {EXPERIENCE_PROGRAMMING_PROFILES[experienceLevel].summary}
                </span>
              </label>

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
                      experienceLevel,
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
                    onClick={() => setDisconnectModalOpen(true)}
                    className="min-h-[36px] px-2 text-label-sm text-light-error dark:text-dark-error font-semibold"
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

      <ConfirmDialog
        open={disconnectModalOpen}
        title="Disconnect from trainer?"
        description={`Stop sharing future logs with ${activeLink?.trainerName || 'your trainer'}? Your existing food, workout, and weight logs stay safely in your account.`}
        confirmLabel="Disconnect"
        busy={disconnecting}
        onCancel={() => setDisconnectModalOpen(false)}
        onConfirm={async () => {
          if (!firebaseUser || !activeLink) return;
          setDisconnecting(true);
          try {
            await updateTrainerLinkSharing({
              linkId: activeLink.id,
              clientId: firebaseUser.uid,
              updates: { status: 'disconnected' },
            });
            setDisconnectModalOpen(false);
            showToast('Disconnected from trainer', 'info');
          } catch {
            showToast('Could not disconnect right now.', 'error');
          } finally {
            setDisconnecting(false);
          }
        }}
      />

      <ConfirmDialog
        open={deleteModalOpen}
        title="Delete account?"
        description="This permanently removes your Calotrix logs, workout plans, check-ins, and profile."
        confirmLabel="Delete forever"
        onCancel={() => setDeleteModalOpen(false)}
        onConfirm={deleteAccount}
      />
    </div>
  );
};

// 5. Client Paywall (Server-Verified 7-Day Trial & Checkout)
export const ClientPaywallView: React.FC = () => {
  const { firebaseUser, profile, setCurrentView, showToast, openLegalView } = useApp();
  const entitlements = useEntitlements(profile);
  const [selectedPlan, setSelectedPlan] = useState<'yearly' | 'monthly'>('yearly');
  const [submitting, setSubmitting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [gatewayConfigured, setGatewayConfigured] = useState<boolean>(false);
  const nativeStore = isNativeApp();
  const nativeStoreReady = isNativePurchasesAvailable();
  const [nativePlans, setNativePlans] = useState<NativePlanOption[]>([]);
  const [nativePlansState, setNativePlansState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [awaitingActivation, setAwaitingActivation] = useState(false);

  useEffect(() => {
    trackEvent('paywall_view');
    getBillingStatusApi()
      .then((res) => setGatewayConfigured(Boolean(res.gatewayConfigured)))
      .catch(() => setGatewayConfigured(false));
  }, []);

  const uid = firebaseUser?.uid || '';
  useEffect(() => {
    if (!nativeStoreReady || !uid) return;
    let cancelled = false;
    setNativePlansState('loading');
    loadNativePlans(uid)
      .then((plans) => {
        if (cancelled) return;
        setNativePlans(plans);
        setNativePlansState(plans.length ? 'ready' : 'error');
      })
      .catch(() => {
        if (!cancelled) setNativePlansState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [nativeStoreReady, uid]);

  // Pro is granted server-side (webhook / signature verification). Poll briefly until it lands.
  const waitForProActivation = async (): Promise<boolean> => {
    setAwaitingActivation(true);
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
          const status = await getBillingStatusApi();
          if (status.entitlements?.isPro && !status.entitlements.trialActive) {
            emitTableChange('users');
            return true;
          }
        } catch {
          // keep polling
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      emitTableChange('users');
      return false;
    } finally {
      setAwaitingActivation(false);
    }
  };

  const planPrice = (plan: 'yearly' | 'monthly') => {
    if (nativeStore) {
      return nativePlans.find((p) => p.plan === plan)?.priceString || '';
    }
    return plan === 'yearly' ? '₹2,999' : '₹399';
  };
  const selectedNative = nativePlans.find((p) => p.plan === selectedPlan);
  const nativeCheckoutBlocked = nativeStore && entitlements.trialUsed && !selectedNative;

  const activatePro = async () => {
    if (!firebaseUser || submitting) return;
    setSubmitting(true);
    try {
      if (!entitlements.trialUsed) {
        await startProTrialApi(selectedPlan);
        trackEvent('subscribe', { plan: selectedPlan, source: 'trial' });
        showToast('Calotrix Pro 7-day trial activated', 'success');
        setCurrentView('client_settings');
        return;
      }

      if (nativeStore) {
        if (!selectedNative) {
          showToast('Store plans are unavailable right now. Try again shortly.', 'error');
          return;
        }
        const outcome = await purchaseNativePlan(firebaseUser.uid, selectedNative.packageId);
        if (outcome === 'cancelled') return;
        hapticSuccess();
        trackEvent('subscribe', { plan: selectedPlan, source: 'store' });
        const active = await waitForProActivation();
        showToast(
          active
            ? 'Welcome to Calotrix Pro'
            : 'Purchase complete. Pro will unlock within a minute — pull to refresh if it does not.',
          'success'
        );
        if (active) setCurrentView('client_settings');
        return;
      }

      const orderRes = await createBillingOrderApi(selectedPlan);
      if (!orderRes.configured || !orderRes.orderId || !orderRes.keyId) {
        showToast('Online payments are not available yet. Please try again later.', 'info');
        return;
      }
      const result = await openRazorpayCheckout({
        keyId: orderRes.keyId,
        orderId: orderRes.orderId,
        amountPaise: orderRes.amountPaise || 0,
        currency: orderRes.currency || 'INR',
        description: selectedPlan === 'yearly' ? 'Pro — yearly' : 'Pro — monthly',
        prefill: {
          name: firebaseUser.displayName || undefined,
          email: firebaseUser.email || undefined,
          contact: firebaseUser.phoneNumber || undefined,
        },
      });
      if (result.status === 'dismissed') return;
      await verifyBillingPaymentApi({
        planId: selectedPlan,
        orderId: result.orderId,
        paymentId: result.paymentId,
        signature: result.signature,
      });
      trackEvent('subscribe', { plan: selectedPlan, source: 'razorpay' });
      emitTableChange('users');
      showToast('Payment verified. Welcome to Calotrix Pro', 'success');
      setCurrentView('client_settings');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Payment could not be completed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const restore = async () => {
    if (!firebaseUser || restoring) return;
    setRestoring(true);
    try {
      if (nativeStoreReady) {
        const hasStoreEntitlement = await restoreNativePurchases(firebaseUser.uid);
        if (!hasStoreEntitlement) {
          showToast('No active subscription found for this store account.', 'info');
          return;
        }
        const active = await waitForProActivation();
        showToast(
          active ? 'Subscription restored' : 'Subscription found. Pro will unlock within a minute.',
          'success'
        );
        if (active) setCurrentView('client_settings');
        return;
      }
      const status = await getBillingStatusApi();
      emitTableChange('users');
      showToast(
        status.entitlements?.isPro ? 'Your Pro membership is active' : 'No active Pro membership on this account.',
        'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not restore purchases.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const ctaLabel = awaitingActivation
    ? 'Activating Pro...'
    : submitting
      ? 'Processing...'
      : entitlements.isPro && !entitlements.trialActive
        ? 'Pro membership active'
        : !entitlements.trialUsed
          ? 'Start 7-day free trial'
          : nativeStore
            ? selectedNative
              ? `Subscribe for ${selectedNative.priceString}${selectedPlan === 'yearly' ? '/yr' : '/mo'}`
              : nativePlansState === 'loading'
                ? 'Loading plans...'
                : 'Plans unavailable'
            : `Continue with ₹${selectedPlan === 'yearly' ? '2,999/yr' : '399/mo'}`;

  const infoNote = entitlements.trialActive && entitlements.trialExpiresAtIso
    ? `7-day trial active through ${entitlements.trialExpiresAtIso.slice(0, 10)}.`
    : entitlements.trialExpired
      ? 'Your 7-day trial has ended. Subscribe to keep Pro features.'
      : nativeStore && !nativeStoreReady && entitlements.trialUsed
        ? 'In-app subscriptions are not available in this build yet.'
        : nativeStore && nativePlansState === 'error' && entitlements.trialUsed
          ? 'Could not load plans from the store. Check your connection and reopen this screen.'
          : !nativeStore && !gatewayConfigured && entitlements.trialUsed
            ? 'Online payments are not available yet.'
            : '';

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),24px)]">
      <header className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCurrentView('client_settings')}
          aria-label="Close"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="close" />
        </button>
        <div className="flex items-center gap-2 shrink-0">
          <CalotrixLogo variant="lockup" className="h-5" />
          <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text font-semibold">
            Pro
          </span>
        </div>
        <div className="w-11 shrink-0" />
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
            'Unlimited AI meal photo recognition',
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
          {(['yearly', 'monthly'] as const).map((plan) => {
            const price = planPrice(plan);
            const active = selectedPlan === plan;
            return (
              <button
                key={plan}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedPlan(plan)}
                className={`p-4 rounded-lg border text-left bg-light-surface dark:bg-dark-surface ${
                  active
                    ? 'border-light-primary dark:border-dark-primary ring-1 ring-light-primary dark:ring-dark-primary'
                    : 'border-light-border dark:border-dark-border'
                }`}
              >
                <span
                  className={`text-label-sm font-semibold ${
                    plan === 'yearly'
                      ? 'text-light-primary-text dark:text-dark-primary-text'
                      : 'text-light-text-secondary dark:text-dark-text-secondary'
                  }`}
                >
                  {plan === 'yearly' ? (nativeStore ? 'BEST VALUE' : 'BEST VALUE · SAVE 37%') : 'FLEXIBLE'}
                </span>
                {price ? (
                  <p className="font-display text-headline-lg mt-1 tabular-nums">{price}</p>
                ) : (
                  <div className="h-7 w-20 mt-2 rounded bg-light-surface-raised dark:bg-dark-surface-raised animate-pulse" />
                )}
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {plan === 'yearly' ? 'per year' : 'per month'}
                </p>
              </button>
            );
          })}
        </div>

        {infoNote && (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            {infoNote}
          </div>
        )}
      </main>

      <footer className="flex flex-col gap-2">
        <button
          type="button"
          disabled={
            submitting ||
            awaitingActivation ||
            (entitlements.isPro && !entitlements.trialActive) ||
            nativeCheckoutBlocked
          }
          onClick={activatePro}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {ctaLabel}
        </button>
        <button
          type="button"
          disabled={restoring}
          onClick={restore}
          className="min-h-[40px] text-label-md text-light-text-secondary dark:text-dark-text-secondary disabled:opacity-50"
        >
          {restoring ? 'Restoring...' : 'Restore purchases'}
        </button>
        {nativeStore && (
          <p className="text-[11px] leading-snug text-center text-light-text-secondary dark:text-dark-text-secondary px-2">
            Subscriptions renew automatically until cancelled in your{' '}
            {getAppPlatform() === 'ios' ? 'App Store' : 'Google Play'} account settings. Payment is
            charged to your store account at confirmation.{' '}
            <button type="button" className="underline" onClick={() => openLegalView('terms_of_service', 'client_paywall')}>
              Terms
            </button>{' '}
            ·{' '}
            <button type="button" className="underline" onClick={() => openLegalView('privacy_policy', 'client_paywall')}>
              Privacy
            </button>
          </p>
        )}
      </footer>
    </div>
  );
};
