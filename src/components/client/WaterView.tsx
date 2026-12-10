import React, { useId, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  getWaterLogStats,
  setWaterMlLog,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import type { ActivityLevel } from '../../types/calotrix.ts';
import { formatReadableDate, todayDateIso } from '../../utils/image.ts';
import {
  calculateDailyWaterIntake,
  WATER_ACTIVITY_ADJUSTMENTS,
} from '../../utils/nutritionCalculator.ts';
import { ClientBottomNav, Icon } from '../shared/CommonUI.tsx';

export const QUICK_WATER_SIP_ML = 250;

export const WaterGlassIcon: React.FC<{ fillPct?: number; className?: string }> = ({
  fillPct = 30,
  className = 'w-8 h-8',
}) => {
  const clamped = Math.max(12, Math.min(100, fillPct));
  const liquidHeight = (clamped / 100) * 16;
  const liquidY = 29 - liquidHeight;

  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <defs>
        <clipPath id="calotrix-glass-clip">
          <path d="M8.5 7.5H27.5L25.2 28.2C25.08 29.2 24.24 29.95 23.23 29.95H12.77C11.76 29.95 10.92 29.2 10.8 28.2L8.5 7.5Z" />
        </clipPath>
      </defs>
      {/* Dynamic liquid fill inside glass */}
      <g clipPath="url(#calotrix-glass-clip)">
        <rect
          x="7"
          y={liquidY}
          width="22"
          height={liquidHeight + 4}
          className="fill-light-fat/25 dark:fill-dark-fat/30 transition-all duration-300"
        />
        <line
          x1="7"
          y1={liquidY}
          x2="29"
          y2={liquidY}
          strokeWidth="1.5"
          className="stroke-light-fat dark:stroke-dark-fat transition-all duration-300"
        />
      </g>
      {/* Rim ellipse */}
      <ellipse
        cx="18"
        cy="7.5"
        rx="9.5"
        ry="2"
        strokeWidth="1.7"
        className="stroke-light-fat dark:stroke-dark-fat"
      />
      {/* Glass body outline */}
      <path
        d="M8.5 7.5L10.8 28.2C10.92 29.2 11.76 29.95 12.77 29.95H23.23C24.24 29.95 25.08 29.2 25.2 28.2L27.5 7.5"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-light-fat dark:stroke-dark-fat"
      />
      {/* Center droplet */}
      <path
        d="M18 14.5C18 14.5 14.9 18.1 14.9 20.2C14.9 21.91 16.29 23.3 18 23.3C19.71 23.3 21.1 21.91 21.1 20.2C21.1 18.1 18 14.5 18 14.5Z"
        strokeWidth="1.5"
        strokeLinejoin="round"
        className="stroke-light-fat dark:stroke-dark-fat fill-light-fat/20 dark:fill-dark-fat/25"
      />
    </svg>
  );
};

const CalotrixBottleSvg: React.FC<{ fillPct: number }> = ({ fillPct }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clamped = Math.max(0, Math.min(100, fillPct));
  const innerTop = 58;
  const innerHeight = 258;
  const innerBottom = innerTop + innerHeight;
  const liquidHeight = clamped === 0 ? 0 : Math.max(14, (clamped / 100) * innerHeight);
  const liquidY = innerBottom - liquidHeight;

  return (
    <svg
      viewBox="0 0 180 340"
      className="w-[146px] sm:w-[162px] h-auto select-none drop-shadow-sm"
      role="img"
      aria-label={`Calotrix hydration bottle ${clamped}% full`}
    >
      <defs>
        <clipPath id={`bottle-chamber-${uid}`}>
          <rect x="28" y={innerTop} width="124" height={innerHeight} rx="18" />
        </clipPath>
        <linearGradient id={`cap-grad-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#94A3B8" />
          <stop offset="28%" stopColor="#F8FAFC" />
          <stop offset="55%" stopColor="#CBD5E1" />
          <stop offset="85%" stopColor="#E2E8F0" />
          <stop offset="100%" stopColor="#64748B" />
        </linearGradient>
        <linearGradient id={`water-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5BC0FF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#1E8FD6" stopOpacity="0.98" />
        </linearGradient>
        <linearGradient id={`glass-sheen-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="22%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="80%" stopColor="#FFFFFF" stopOpacity="0.02" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
        </linearGradient>
      </defs>

      {/* Metallic screw cap */}
      <rect
        x="62"
        y="10"
        width="56"
        height="26"
        rx="6"
        fill={`url(#cap-grad-${uid})`}
        stroke="#64748B"
        strokeWidth="1.5"
      />
      <line x1="72" y1="14" x2="72" y2="32" stroke="#64748B" strokeOpacity="0.35" strokeWidth="1.5" />
      <line x1="84" y1="14" x2="84" y2="32" stroke="#64748B" strokeOpacity="0.25" strokeWidth="1.5" />
      <line x1="96" y1="14" x2="96" y2="32" stroke="#64748B" strokeOpacity="0.25" strokeWidth="1.5" />
      <line x1="108" y1="14" x2="108" y2="32" stroke="#64748B" strokeOpacity="0.35" strokeWidth="1.5" />

      {/* Neck collar */}
      <rect
        x="66"
        y="36"
        width="48"
        height="11"
        rx="3"
        className="fill-light-surface-raised dark:fill-dark-surface-raised stroke-light-border dark:stroke-dark-border"
        strokeWidth="1.5"
      />

      {/* Outer bottle shell */}
      <rect
        x="21"
        y="48"
        width="138"
        height="278"
        rx="24"
        className="fill-light-surface dark:fill-dark-surface stroke-light-text-secondary/45 dark:stroke-dark-text-secondary/50"
        strokeWidth="2.2"
      />

      {/* Inner glass cavity background */}
      <rect
        x="28"
        y={innerTop}
        width="124"
        height={innerHeight}
        rx="18"
        className="fill-light-surface-raised/90 dark:fill-dark-surface-raised/90 stroke-light-border dark:stroke-dark-border"
        strokeWidth="1"
      />

      {/* Animated liquid & etched branding clipped to bottle chamber */}
      <g clipPath={`url(#bottle-chamber-${uid})`}>
        {clamped > 0 && (
          <g className="transition-all duration-500 ease-out">
            <rect
              x="26"
              y={liquidY}
              width="128"
              height={liquidHeight + 10}
              fill={`url(#water-fill-${uid})`}
            />
            <ellipse
              cx="90"
              cy={liquidY}
              rx="63"
              ry="4.5"
              fill="#8AD4FF"
              fillOpacity="0.65"
            />
          </g>
        )}

        {/* Measurement lines on inner right wall */}
        {[0.25, 0.5, 0.75].map((tick) => {
          const yPos = innerBottom - tick * innerHeight;
          return (
            <line
              key={tick}
              x1="138"
              y1={yPos}
              x2="148"
              y2={yPos}
              strokeWidth="1.5"
              strokeLinecap="round"
              className="stroke-light-text-secondary/35 dark:stroke-dark-text-secondary/35"
            />
          );
        })}

        {/* Vertical Calotrix Bottle Branding */}
        <g transform="translate(88 187) rotate(-90)">
          <text
            x="0"
            y="0"
            textAnchor="middle"
            className="fill-light-text/75 dark:fill-dark-text/85 font-display font-bold"
            style={{ fontSize: '28px', letterSpacing: '-0.6px' }}
          >
            Calotrix
          </text>
          <text
            x="0"
            y="18"
            textAnchor="middle"
            className="fill-light-text-secondary/75 dark:fill-dark-text-secondary/75 font-body font-semibold"
            style={{ fontSize: '8.5px', letterSpacing: '2.4px' }}
          >
            DAILY HYDRATION
          </text>
        </g>

        {/* Glass sheen overlay */}
        <rect
          x="28"
          y={innerTop}
          width="124"
          height={innerHeight}
          fill={`url(#glass-sheen-${uid})`}
          pointerEvents="none"
        />
      </g>

      {/* Crisp inner glass reflection streaks */}
      <line
        x1="34"
        y1="68"
        x2="34"
        y2="306"
        stroke="#FFFFFF"
        strokeOpacity="0.38"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <line
        x1="146"
        y1="74"
        x2="146"
        y2="298"
        stroke="#FFFFFF"
        strokeOpacity="0.16"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
};

function offsetIsoDate(baseIso: string, daysDelta: number): string {
  const dt = new Date(`${baseIso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return baseIso;
  dt.setUTCDate(dt.getUTCDate() + daysDelta);
  return dt.toISOString().slice(0, 10);
}

export const ClientWaterView: React.FC = () => {
  const {
    profile,
    firebaseUser,
    selectedDate,
    setSelectedDate,
    waterLogs,
    setCurrentView,
    showToast,
  } = useApp();

  const todayIso = todayDateIso(profile?.timezone);
  const activeDate = selectedDate || todayIso;

  const currentLog = useMemo(
    () => waterLogs.find((w) => w.logDate === activeDate) || null,
    [waterLogs, activeDate]
  );

  const { consumedMl, goalMl, pct, lastAddedMl } = useMemo(
    () => getWaterLogStats(currentLog, profile?.waterGoalMl),
    [currentLog, profile?.waterGoalMl]
  );

  const [sipMl, setSipMl] = useState<number>(QUICK_WATER_SIP_ML);
  const [saving, setSaving] = useState(false);
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalTab, setGoalTab] = useState<'calculator' | 'manual'>('calculator');
  const [draftGoalMl, setDraftGoalMl] = useState<number>(goalMl);
  const [calcWeightInput, setCalcWeightInput] = useState<string>(
    String(profile?.weightKg || 70)
  );
  const [calcActivity, setCalcActivity] = useState<ActivityLevel>(
    profile?.activityLevel || 'moderately_active'
  );
  const [localLastAdded, setLocalLastAdded] = useState<{ date: string; amount: number } | null>(null);

  const parsedCalcWeight = Number(calcWeightInput);
  const validCalcWeight =
    Number.isFinite(parsedCalcWeight) && parsedCalcWeight >= 25 && parsedCalcWeight <= 250;
  const calcWaterResult = useMemo(
    () =>
      calculateDailyWaterIntake({
        weightKg: validCalcWeight ? parsedCalcWeight : profile?.weightKg || 70,
        activityLevel: calcActivity,
      }),
    [validCalcWeight, parsedCalcWeight, profile?.weightKg, calcActivity]
  );

  const openGoalModal = (tab: 'calculator' | 'manual') => {
    setDraftGoalMl(goalMl);
    setCalcWeightInput(String(profile?.weightKg || 70));
    setCalcActivity(profile?.activityLevel || 'moderately_active');
    setGoalTab(tab);
    setGoalOpen(true);
  };

  const recentDates = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const iso = offsetIsoDate(todayIso, -i);
        const label =
          i === 0
            ? 'Today'
            : i === 1
            ? 'Yesterday'
            : formatReadableDate(iso);
        return { iso, label };
      }),
    [todayIso]
  );

  const activeDateLabel = useMemo(() => {
    if (activeDate === todayIso) return 'Today';
    if (activeDate === offsetIsoDate(todayIso, -1)) return 'Yesterday';
    return formatReadableDate(activeDate);
  }, [activeDate, todayIso]);

  const undoAmount =
    localLastAdded && localLastAdded.date === activeDate
      ? localLastAdded.amount
      : lastAddedMl;

  const canUndo = undoAmount > 0 && consumedMl > 0;

  const sipMin = 50;
  const sipMax = 1000;
  const sipProgressPct = Math.max(
    0,
    Math.min(100, ((sipMl - sipMin) / (sipMax - sipMin)) * 100)
  );

  const handleAddWater = async () => {
    if (!firebaseUser || saving) return;
    setSaving(true);
    const nextTotal = Math.min(10000, consumedMl + sipMl);
    try {
      await setWaterMlLog({
        userId: firebaseUser.uid,
        logDate: activeDate,
        amountMl: nextTotal,
        goalMl,
        lastAddedMl: sipMl,
      });
      setLocalLastAdded({ date: activeDate, amount: sipMl });
    } catch {
      showToast('Could not log water. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    if (!firebaseUser || saving || !canUndo) return;
    setSaving(true);
    const revertDelta = Math.min(consumedMl, undoAmount);
    const nextTotal = Math.max(0, consumedMl - revertDelta);
    try {
      await setWaterMlLog({
        userId: firebaseUser.uid,
        logDate: activeDate,
        amountMl: nextTotal,
        goalMl,
        lastAddedMl: 0,
      });
      setLocalLastAdded({ date: activeDate, amount: 0 });
      showToast(`Removed ${revertDelta} ml`, 'info');
    } catch {
      showToast('Could not undo water entry.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveGoalValue = async (targetMl: number) => {
    if (!firebaseUser || saving) return;
    setSaving(true);
    const safeGoal = Math.max(500, Math.min(8000, Math.round(targetMl)));
    try {
      await Promise.all([
        updateUserProfile(firebaseUser.uid, { waterGoalMl: safeGoal }),
        setWaterMlLog({
          userId: firebaseUser.uid,
          logDate: activeDate,
          amountMl: consumedMl,
          goalMl: safeGoal,
          lastAddedMl: undoAmount,
        }),
      ]);
      setGoalOpen(false);
      showToast(`Daily hydration goal set to ${(safeGoal / 1000).toFixed(1)} L (${safeGoal} ml)`, 'success');
    } catch {
      showToast('Could not update hydration goal.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGoal = async () => {
    await saveGoalValue(draftGoalMl);
  };

  const handleApplyCalculatedGoal = async () => {
    if (!validCalcWeight) {
      showToast('Enter a body weight between 25 and 250 kg.', 'error');
      return;
    }
    setDraftGoalMl(calcWaterResult.totalMl);
    await saveGoalValue(calcWaterResult.totalMl);
  };

  const historyRows = useMemo(() => {
    return Array.from({ length: 14 }, (_, i) => {
      const iso = offsetIsoDate(todayIso, -i);
      const log = waterLogs.find((w) => w.logDate === iso) || null;
      const stats = getWaterLogStats(log, profile?.waterGoalMl);
      return {
        iso,
        label: i === 0 ? 'Today' : i === 1 ? 'Yesterday' : formatReadableDate(iso),
        ...stats,
      };
    });
  }, [todayIso, waterLogs, profile?.waterGoalMl]);

  const avgDailyMl = useMemo(() => {
    const logged = historyRows.filter((r) => r.consumedMl > 0);
    if (logged.length === 0) return 0;
    return Math.round(logged.reduce((s, r) => s + r.consumedMl, 0) / logged.length);
  }, [historyRows]);

  const goalHitCount = useMemo(
    () => historyRows.filter((r) => r.consumedMl >= r.goalMl).length,
    [historyRows]
  );

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      {/* Header matching Reference Image 1 in Calotrix theme */}
      <header className="sticky top-0 z-20 bg-light-background/95 dark:bg-dark-background/95 backdrop-blur-md px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setCurrentView('client_home')}
            aria-label="Back to Home"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0 active:scale-95 transition-transform"
          >
            <Icon name="arrow_back" className="text-[20px]" />
          </button>

          <div className="relative flex flex-col min-w-0">
            <h1 className="font-headline text-headline-lg leading-tight">Water</h1>
            <button
              type="button"
              onClick={() => setDateMenuOpen((prev) => !prev)}
              aria-expanded={dateMenuOpen}
              className="inline-flex items-center gap-1 text-label-md text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text text-left w-fit"
            >
              <span className="truncate">{activeDateLabel}</span>
              <Icon name="expand_more" className="text-[18px]" />
            </button>

            {dateMenuOpen && (
              <div
                role="listbox"
                aria-label="Select date"
                className="absolute top-full left-0 mt-2 w-52 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shadow-xl py-1.5 z-30"
              >
                {recentDates.map((d) => {
                  const selected = d.iso === activeDate;
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      onClick={() => {
                        setSelectedDate(d.iso);
                        setDateMenuOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-label-md flex items-center justify-between ${
                        selected
                          ? 'bg-light-fat/10 dark:bg-dark-fat/15 text-light-fat dark:text-dark-fat font-semibold'
                          : 'text-light-text dark:text-dark-text hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised'
                      }`}
                    >
                      <span>{d.label}</span>
                      {selected && <Icon name="check" className="text-[16px]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openGoalModal('calculator')}
            aria-label="Water intake calculator"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center active:scale-95 transition-transform"
          >
            <Icon name="calculate" className="text-[20px]" />
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            aria-label="Hydration history"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center active:scale-95 transition-transform"
          >
            <Icon name="history" className="text-[20px]" />
          </button>
          <button
            type="button"
            onClick={() => openGoalModal('manual')}
            aria-label="Hydration goal settings"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center active:scale-95 transition-transform"
          >
            <Icon name="tune" className="text-[20px]" />
          </button>
        </div>
      </header>

      <main className="px-page-margin pt-2 pb-28 flex-1 flex flex-col gap-5">
        {/* Hero Bottle & Right-Aligned Stats */}
        <section
          aria-label="Daily hydration progress"
          className="grid grid-cols-[minmax(144px,168px)_1fr] items-center gap-4 pt-2"
        >
          <div className="flex items-center justify-center">
            <CalotrixBottleSvg fillPct={pct} />
          </div>

          <div className="flex flex-col items-end text-right gap-5 pr-1">
            <div className="flex flex-col items-end">
              <span className="font-display text-[32px] font-bold tabular-nums leading-none tracking-tight">
                {pct}
                <span className="text-[20px] font-semibold ml-0.5">%</span>
              </span>
              <span className="mt-1 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Completed
              </span>
            </div>

            <button
              type="button"
              onClick={() => openGoalModal('calculator')}
              className="flex flex-col items-end group"
              aria-label="Open water intake calculator and goal settings"
            >
              <span className="font-display text-[26px] font-bold tabular-nums leading-none tracking-tight group-hover:text-light-fat dark:group-hover:text-dark-fat transition-colors">
                {(goalMl / 1000).toFixed(1)}
                <span className="text-[16px] font-semibold ml-1">L</span>
              </span>
              <span className="mt-1 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Goal
              </span>
            </button>

            <div className="flex flex-col items-end">
              <div className="flex items-baseline justify-end gap-1">
                <span className="font-display text-[44px] sm:text-[48px] font-bold tabular-nums leading-none tracking-tight">
                  {consumedMl}
                </span>
              </div>
              <span className="text-title-md font-semibold text-light-text dark:text-dark-text leading-tight">
                ml
              </span>
              <span className="mt-1 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Consumed so far
              </span>
            </div>
          </div>
        </section>

        {/* Full-Width Hydration Divider Progress Bar */}
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Hydration goal progress"
          className="h-1.5 w-full rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-light-fat dark:bg-dark-fat transition-all duration-300"
            style={{ width: `${Math.min(100, pct)}%` }}
          />
        </div>

        {/* Bottom Sip Logger Card */}
        <section
          aria-label="Log water sip"
          className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col items-center gap-4 shadow-sm"
        >
          <div className="flex items-baseline justify-center gap-1.5">
            <span className="font-display text-[32px] font-bold text-light-fat dark:text-dark-fat tabular-nums leading-none">
              {sipMl}
            </span>
            <span className="font-headline text-title-md font-semibold text-light-fat dark:text-dark-fat">
              ml
            </span>
          </div>

          {/* Custom Accessible Range Slider */}
          <div className="w-full pt-1 flex flex-col items-center gap-2.5">
            <div className="relative w-full h-10 flex items-center">
              <div className="w-full h-2 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-fat dark:bg-dark-fat transition-[width] duration-75"
                  style={{ width: `${sipProgressPct}%` }}
                />
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-light-surface dark:bg-dark-text border-2 border-light-fat dark:border-dark-fat shadow-md transition-[left] duration-75"
                style={{ left: `calc(${sipProgressPct}% - 14px)` }}
              />
              <input
                type="range"
                min={sipMin}
                max={sipMax}
                step={25}
                value={sipMl}
                onChange={(e) => setSipMl(Number(e.target.value))}
                aria-label="Slide to choose your sip in milliliters"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>

            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary text-center">
              Slide to choose your sip.
            </p>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleAddWater}
            className="w-full min-h-[52px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline font-bold text-body-md flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-60"
          >
            <span>{saving ? 'Saving...' : 'Add water'}</span>
          </button>

          <div className="min-h-[28px] flex items-center justify-center gap-4 text-label-md">
            {canUndo ? (
              <>
                <span className="text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {undoAmount} ml added
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleUndo}
                  className="px-2 py-1 font-semibold text-light-fat dark:text-dark-fat hover:underline disabled:opacity-50"
                >
                  Undo
                </button>
              </>
            ) : (
              <span className="text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {consumedMl >= goalMl
                  ? 'Daily hydration goal reached'
                  : `${Math.max(0, goalMl - consumedMl)} ml left to hit your goal`}
              </span>
            )}
          </div>
        </section>
      </main>

      <ClientBottomNav active="client_home" />

      {/* Hydration History Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHistoryOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="water-history-title"
            className="w-full max-w-[430px] max-h-[85vh] rounded-t-xl sm:rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 id="water-history-title" className="font-headline text-headline-lg">
                  Hydration history
                </h2>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  Last 14 days
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close hydration history"
                className="w-11 h-11 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3">
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Daily average
                </span>
                <p className="mt-1 font-display text-title-md font-bold tabular-nums">
                  {avgDailyMl > 0 ? `${avgDailyMl} ml` : '—'}
                </p>
              </div>
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3">
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Goals hit (14d)
                </span>
                <p className="mt-1 font-display text-title-md font-bold tabular-nums">
                  {goalHitCount} / 14 days
                </p>
              </div>
            </div>

            <ul className="overflow-y-auto flex-1 divide-y divide-light-border dark:divide-dark-border pr-1">
              {historyRows.map((row) => {
                const isSelected = row.iso === activeDate;
                return (
                  <li key={row.iso}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(row.iso);
                        setHistoryOpen(false);
                      }}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-body-md font-medium truncate ${
                              isSelected ? 'text-light-fat dark:text-dark-fat font-semibold' : ''
                            }`}
                          >
                            {row.label}
                          </span>
                          <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums shrink-0">
                            {row.consumedMl} ml / {(row.goalMl / 1000).toFixed(1)} L
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                          <div
                            className="h-full rounded-full bg-light-fat dark:bg-dark-fat"
                            style={{ width: `${Math.min(100, row.pct)}%` }}
                          />
                        </div>
                      </div>
                      <span className="text-label-sm font-semibold tabular-nums w-10 text-right text-light-text-secondary dark:text-dark-text-secondary">
                        {row.pct}%
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {/* Daily Goal & Personalized Water Calculator Modal */}
      {goalOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGoalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="water-goal-title"
            className="w-full max-w-[430px] max-h-[90vh] overflow-y-auto rounded-t-xl sm:rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 id="water-goal-title" className="font-headline text-headline-lg">
                  {goalTab === 'calculator' ? 'Water intake calculator' : 'Daily water goal'}
                </h2>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  {goalTab === 'calculator'
                    ? 'Personalized target from body weight and activity'
                    : 'Choose your target daily hydration volume'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGoalOpen(false)}
                aria-label="Close goal settings"
                className="w-11 h-11 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            {/* Calculator / Manual Switch */}
            <div
              role="tablist"
              aria-label="Water goal mode"
              className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
            >
              <button
                type="button"
                role="tab"
                aria-selected={goalTab === 'calculator'}
                onClick={() => setGoalTab('calculator')}
                className={`min-h-[38px] rounded-md text-label-md font-semibold transition-colors ${
                  goalTab === 'calculator'
                    ? 'bg-light-surface dark:bg-dark-surface text-light-text dark:text-dark-text shadow-xs'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Calculator
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={goalTab === 'manual'}
                onClick={() => setGoalTab('manual')}
                className={`min-h-[38px] rounded-md text-label-md font-semibold transition-colors ${
                  goalTab === 'manual'
                    ? 'bg-light-surface dark:bg-dark-surface text-light-text dark:text-dark-text shadow-xs'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Manual
              </button>
            </div>

            {goalTab === 'calculator' ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="water-calc-weight"
                    className="text-label-md font-semibold text-light-text dark:text-dark-text"
                  >
                    Body weight (kg)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="water-calc-weight"
                      type="number"
                      min={25}
                      max={250}
                      step={0.5}
                      value={calcWeightInput}
                      onChange={(e) => setCalcWeightInput(e.target.value)}
                      placeholder="70"
                      className="w-full min-h-[46px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 pr-12 text-body-md font-semibold tabular-nums focus:outline-none focus:border-light-fat dark:focus:border-dark-fat"
                    />
                    <span className="absolute right-3.5 text-label-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                      kg
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-label-md font-semibold text-light-text dark:text-dark-text">
                    Activity level
                  </span>
                  <div className="flex flex-col gap-1.5">
                    {(
                      [
                        'sedentary',
                        'lightly_active',
                        'moderately_active',
                        'very_active',
                        'extremely_active',
                      ] as ActivityLevel[]
                    ).map((lvl) => {
                      const meta = WATER_ACTIVITY_ADJUSTMENTS[lvl];
                      const active = calcActivity === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setCalcActivity(lvl)}
                          className={`w-full min-h-[42px] px-3.5 rounded-md border flex items-center justify-between text-left transition-colors ${
                            active
                              ? 'bg-light-fat/15 dark:bg-dark-fat/20 border-light-fat dark:border-dark-fat text-light-text dark:text-dark-text font-semibold'
                              : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text dark:text-dark-text'
                          }`}
                        >
                          <span className="text-label-md">{meta.label}</span>
                          <span
                            className={`text-label-md tabular-nums font-semibold ${
                              active
                                ? 'text-light-fat dark:text-dark-fat'
                                : 'text-light-text-secondary dark:text-dark-text-secondary'
                            }`}
                          >
                            +{meta.bonusMl} ml
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-label-md">
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">
                      Base ({calcWaterResult.weightKg} kg × 35 ml)
                    </span>
                    <span className="font-semibold tabular-nums">
                      {calcWaterResult.baseWaterMl} ml
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-label-md">
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">
                      Activity ({calcWaterResult.activityLabel})
                    </span>
                    <span className="font-semibold tabular-nums">
                      +{calcWaterResult.activityBonusMl} ml
                    </span>
                  </div>
                  <div className="pt-2 border-t border-light-border dark:border-dark-border flex items-baseline justify-between">
                    <span className="font-headline text-title-md">Daily target</span>
                    <div className="text-right">
                      <span className="font-display text-[26px] font-bold text-light-fat dark:text-dark-fat tabular-nums">
                        {calcWaterResult.totalMl} ml
                      </span>
                      <span className="ml-1.5 text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        ({(calcWaterResult.totalMl / 1000).toFixed(1)} L)
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={saving || !validCalcWeight}
                  onClick={handleApplyCalculatedGoal}
                  className="w-full min-h-[48px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline font-bold text-body-md active:scale-[0.98] transition-transform disabled:opacity-60"
                >
                  {saving ? 'Saving...' : `Apply & save ${calcWaterResult.totalMl} ml`}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="text-center">
                  <span className="font-display text-[36px] font-bold text-light-fat dark:text-dark-fat tabular-nums">
                    {(draftGoalMl / 1000).toFixed(1)} L
                  </span>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {draftGoalMl} ml per day
                  </p>
                </div>

                <input
                  type="range"
                  min={1500}
                  max={5000}
                  step={50}
                  value={draftGoalMl}
                  onChange={(e) => setDraftGoalMl(Number(e.target.value))}
                  aria-label="Daily water goal in milliliters"
                  className="w-full accent-light-fat dark:accent-dark-fat cursor-pointer"
                />

                <div className="grid grid-cols-3 gap-2">
                  {[2000, 2500, 3000, 3200, 3500, 4000].map((preset) => {
                    const active = draftGoalMl === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDraftGoalMl(preset)}
                        className={`min-h-[44px] rounded-md border text-label-md font-semibold tabular-nums transition-colors ${
                          active
                            ? 'bg-light-fat/15 dark:bg-dark-fat/20 border-light-fat dark:border-dark-fat text-light-fat dark:text-dark-fat'
                            : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text dark:text-dark-text'
                        }`}
                      >
                        {(preset / 1000).toFixed(1)} L
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveGoal}
                  className="w-full min-h-[48px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline font-bold text-body-md active:scale-[0.98] transition-transform disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save goal'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
