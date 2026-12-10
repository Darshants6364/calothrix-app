import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { hapticImpact, hapticSuccess } from '../../lib/haptics.ts';
import {
  deleteProgressLogEntry,
  updateProgressLogEntry,
  updateUserProfile,
  upsertDailyWeightLog,
} from '../../services/firestoreService.ts';
import type { ProgressLog } from '../../types/calotrix.ts';
import { DEFAULT_TIMEZONE, formatReadableDate, todayDateIso } from '../../utils/image.ts';
import {
  aggregateWeightSeries,
  build7DayWeightSlots,
  buildContiguous7DayRuns,
  clampWeightKg,
  computeWeightInsights,
  deduplicateWeightEntries,
  formatShortWeightDate,
  formatSignedWeightDeltaKg,
  MAX_WEIGHT_KG,
  MIN_WEIGHT_KG,
  roundWeight1,
  stepWeightKg,
  WEIGHT_STEP_KG,
  type Weight7DayRunPoint,
  type WeightHistoryPoint,
  type WeightTrendRange,
} from '../../utils/weightIntelligence.ts';
import { Icon } from '../shared/CommonUI.tsx';

/**
 * Functional fine-tuning weight slider centered around a stable anchor (+/- 5.0 kg in 0.1 kg steps).
 */
const WeightRangeSlider: React.FC<{
  valueKg: number;
  anchorKg: number;
  disabled?: boolean;
  onChange: (nextKg: number) => void;
}> = ({ valueKg, anchorKg, disabled, onChange }) => {
  const minKg = Math.max(MIN_WEIGHT_KG, roundWeight1(anchorKg - 5));
  const maxKg = Math.min(MAX_WEIGHT_KG, roundWeight1(anchorKg + 5));
  const clampedValue = Math.max(minKg, Math.min(maxKg, roundWeight1(valueKg)));
  const span = Math.max(WEIGHT_STEP_KG, maxKg - minKg);
  const progressPct = Math.max(0, Math.min(100, ((clampedValue - minKg) / span) * 100));

  return (
    <div className="w-full max-w-[236px] mx-auto pt-0.5 flex flex-col items-center">
      <div className={`relative w-full h-7 flex items-center ${disabled ? 'opacity-45' : ''}`}>
        <div className="w-full h-1.5 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
          <div
            className="h-full rounded-full bg-light-success dark:bg-dark-success transition-[width] duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-light-surface dark:bg-dark-surface border-[2.5px] border-light-success dark:border-dark-success shadow-sm transition-[left] duration-75"
          style={{ left: `calc(${progressPct}% - ${(progressPct / 100) * 20}px)` }}
        />
        <input
          type="range"
          min={minKg}
          max={maxKg}
          step={WEIGHT_STEP_KG}
          disabled={disabled}
          value={clampedValue}
          onChange={(e) => {
            const parsed = clampWeightKg(parseFloat(e.target.value));
            if (parsed !== null) onChange(parsed);
          }}
          aria-label={`Adjust weight between ${minKg.toFixed(1)} and ${maxKg.toFixed(1)} kilograms`}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
};

interface SvgPoint {
  x: number;
  y: number;
  slotIndex: number;
  weightKg: number;
}

/**
 * Builds a smooth cubic Bezier path passing directly through each point of a contiguous run,
 * clamping control-point Y values inside [minY, maxY] to prevent overshoot.
 */
function buildSmoothRunPath(pts: SvgPoint[], minY: number, maxY: number): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }

  const clampY = (y: number) => Number(Math.max(minY, Math.min(maxY, y)).toFixed(1));
  const parts: string[] = [`M ${pts[0].x} ${pts[0].y}`];
  const tension = 0.22;

  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = Number((p1.x + (p2.x - p0.x) * tension).toFixed(1));
    const cp1y = clampY(p1.y + (p2.y - p0.y) * tension);
    const cp2x = Number((p2.x - (p3.x - p1.x) * tension).toFixed(1));
    const cp2y = clampY(p2.y - (p3.y - p1.y) * tension);

    parts.push(`C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`);
  }
  return parts.join(' ');
}

/**
 * Full-width 7-day trend visualization plotting ONLY actual recorded dates.
 * Contiguous logged streaks use smooth curves + soft area fill; unlogged gaps remain disconnected.
 */
const MiniWeightSparkline: React.FC<{
  slots: ReturnType<typeof build7DayWeightSlots>;
}> = ({ slots }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  // Width 350 divides evenly into 7 columns of 50px (center of column i is i * 50 + 25).
  const width = 350;
  const height = 74;
  const topY = 20;
  const bottomY = 58;
  const baseFillY = 68;
  const usableH = bottomY - topY;

  const { runCoords, allDots, latestDot } = useMemo(() => {
    const recordedValues = slots
      .map((s) => s.weightKg)
      .filter((v): v is number => v !== null);

    if (recordedValues.length === 0) {
      return { runCoords: [] as SvgPoint[][], allDots: [] as SvgPoint[], latestDot: null as SvgPoint | null };
    }

    const minVal = Math.min(...recordedValues);
    const maxVal = Math.max(...recordedValues);
    const span = Math.max(0.6, maxVal - minVal);
    const flatSeries = maxVal - minVal < 0.05;

    const toSvgPoint = (pt: Weight7DayRunPoint): SvgPoint => {
      const x = pt.slotIndex * 50 + 25;
      const y = flatSeries
        ? (topY + bottomY) / 2
        : bottomY - ((pt.weightKg - minVal) / span) * usableH;
      return {
        x: Number(x.toFixed(1)),
        y: Number(y.toFixed(1)),
        slotIndex: pt.slotIndex,
        weightKg: pt.weightKg,
      };
    };

    const runs = buildContiguous7DayRuns(slots);
    const mappedRuns = runs.map((run) => run.map(toSvgPoint));
    const flatDots = mappedRuns.flat();
    const latest = flatDots.length > 0 ? flatDots[flatDots.length - 1] : null;

    return { runCoords: mappedRuns, allDots: flatDots, latestDot: latest };
  }, [slots, usableH]);

  const latestLabelAnchor = latestDot
    ? latestDot.slotIndex >= 5
      ? 'end'
      : latestDot.slotIndex <= 1
      ? 'start'
      : 'middle'
    : 'middle';

  const latestLabelX = latestDot
    ? latestDot.slotIndex >= 5
      ? Math.min(width - 4, latestDot.x + 12)
      : latestDot.slotIndex <= 1
      ? Math.max(4, latestDot.x - 12)
      : latestDot.x
    : 0;

  return (
    <div className="w-full flex flex-col gap-1">
      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`wt-mini-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.20" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Subtle today column wash + vertical day hairlines */}
          {slots.map((slot, idx) => {
            const cx = idx * 50 + 25;
            return (
              <g key={slot.date}>
                {slot.isToday && (
                  <rect
                    x={idx * 50 + 4}
                    y={4}
                    width={42}
                    height={baseFillY - 2}
                    rx={8}
                    className="fill-light-surface-raised/70 dark:fill-dark-surface-raised/55"
                  />
                )}
                <line
                  x1={cx}
                  y1={8}
                  x2={cx}
                  y2={baseFillY}
                  strokeWidth="1"
                  strokeDasharray="2 3"
                  className="stroke-light-border/75 dark:stroke-dark-border/75"
                />
              </g>
            );
          })}

          {/* Baseline guide when no entries exist in the 7-day window */}
          {allDots.length === 0 && (
            <line
              x1={25}
              y1={(topY + bottomY) / 2}
              x2={width - 25}
              y2={(topY + bottomY) / 2}
              strokeWidth="1"
              strokeDasharray="3 4"
              className="stroke-light-border dark:stroke-dark-border"
            />
          )}

          {/* Smooth curves + gradient areas strictly per contiguous logged streak */}
          {runCoords.map((run, rIdx) => {
            if (run.length < 2) return null;
            const curvePath = buildSmoothRunPath(run, topY - 2, bottomY + 2);
            const areaPath = `${curvePath} L ${run[run.length - 1].x} ${baseFillY} L ${run[0].x} ${baseFillY} Z`;
            return (
              <g key={`run-${rIdx}`} className="text-light-success dark:text-dark-success">
                <path d={areaPath} fill={`url(#wt-mini-grad-${uid})`} />
                <path
                  d={curvePath}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Dots strictly on actual recorded dates */}
          {allDots.map((pt) => {
            const isLatest = latestDot?.slotIndex === pt.slotIndex;
            return (
              <circle
                key={`dot-${pt.slotIndex}`}
                cx={pt.x}
                cy={pt.y}
                r={isLatest ? 4.2 : 3}
                className={
                  isLatest
                    ? 'fill-light-success dark:fill-dark-success stroke-light-surface dark:stroke-dark-surface'
                    : 'fill-light-surface dark:fill-dark-surface stroke-light-success dark:stroke-dark-success'
                }
                strokeWidth={isLatest ? 2 : 1.75}
              />
            );
          })}

          {/* Clean unboxed latest weight readout near latest recorded dot */}
          {latestDot && (
            <text
              x={latestLabelX}
              y={Math.max(11, latestDot.y - 9)}
              textAnchor={latestLabelAnchor}
              className="fill-light-success dark:fill-dark-success text-[11px] font-bold tabular-nums"
            >
              {latestDot.weightKg.toFixed(1)} kg
            </text>
          )}
        </svg>

        {allDots.length === 0 && (
          <p className="text-center text-label-sm text-light-text-secondary dark:text-dark-text-secondary -mt-1 pb-1">
            No weights recorded in the last 7 days
          </p>
        )}
      </div>

      {/* Clear 7-day labels aligned directly beneath each column */}
      <div className="w-full grid grid-cols-7">
        {slots.map((slot) => (
          <span
            key={slot.date}
            className={`text-[11px] text-center tabular-nums leading-tight ${
              slot.isToday
                ? 'font-bold text-light-success dark:text-dark-success'
                : slot.weightKg !== null
                ? 'font-semibold text-light-text dark:text-dark-text'
                : 'text-light-text-secondary/70 dark:text-dark-text-secondary/70'
            }`}
          >
            {slot.dayShort}
          </span>
        ))}
      </div>
    </div>
  );
};

interface HomeWeightWidgetProps {
  onOpenHistory: () => void;
}

export const HomeWeightWidget: React.FC<HomeWeightWidgetProps> = ({ onOpenHistory }) => {
  const { profile, firebaseUser, progressLogs, clientLinks, showToast } = useApp();
  const userTz = profile?.timezone || DEFAULT_TIMEZONE;
  const todayIso = todayDateIso(userTz);

  const activeLink = useMemo(
    () => clientLinks.find((l) => l.status === 'active'),
    [clientLinks]
  );

  const insights = useMemo(
    () =>
      computeWeightInsights({
        logs: progressLogs,
        todayIso,
        profileWeightKg: profile?.weightKg,
        targetWeightKg: profile?.targetWeightKg,
      }),
    [progressLogs, todayIso, profile?.weightKg, profile?.targetWeightKg]
  );

  const sevenDaySlots = useMemo(
    () => build7DayWeightSlots(progressLogs, todayIso),
    [progressLogs, todayIso]
  );

  const recordedTodayEntry = useMemo(
    () =>
      deduplicateWeightEntries(progressLogs).find((entry) => entry.logDate === todayIso) || null,
    [progressLogs, todayIso]
  );

  const baseDisplayWeight = insights.latestWeightKg ?? 70.0;
  const [draftWeight, setDraftWeight] = useState<number>(baseDisplayWeight);
  const [sliderAnchorKg, setSliderAnchorKg] = useState<number>(baseDisplayWeight);
  const [editingManual, setEditingManual] = useState(false);
  const [isEditingToday, setIsEditingToday] = useState(false);
  const [manualText, setManualText] = useState<string>(baseDisplayWeight.toFixed(1));
  const [saving, setSaving] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);
  const [highlightedFocus, setHighlightedFocus] = useState(false);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const widgetRef = useRef<HTMLElement | null>(null);

  // Sync draft and slider anchor when server logs/profile update while not actively editing
  useEffect(() => {
    if (editingManual || isEditingToday) return;
    setDraftWeight(baseDisplayWeight);
    setSliderAnchorKg(baseDisplayWeight);
    setManualText(baseDisplayWeight.toFixed(1));
  }, [baseDisplayWeight, editingManual, isEditingToday]);

  useEffect(() => {
    if (editingManual) {
      requestAnimationFrame(() => {
        manualInputRef.current?.focus();
        manualInputRef.current?.select();
      });
    }
  }, [editingManual]);

  useEffect(() => {
    let timerId: number | undefined;
    let highlightTimerId: number | undefined;

    const triggerFocusScroll = () => {
      let shouldFocus = false;
      try {
        shouldFocus = window.sessionStorage.getItem('calotrix_focus_weight_widget') === '1';
        if (shouldFocus) window.sessionStorage.removeItem('calotrix_focus_weight_widget');
      } catch {
        shouldFocus = false;
      }
      if (!shouldFocus) return;

      timerId = window.setTimeout(() => {
        widgetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedFocus(true);
        highlightTimerId = window.setTimeout(() => setHighlightedFocus(false), 1400);
      }, 60);
    };

    triggerFocusScroll();
    window.addEventListener('calotrix:focus-weight-widget', triggerFocusScroll);
    return () => {
      window.removeEventListener('calotrix:focus-weight-widget', triggerFocusScroll);
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (highlightTimerId !== undefined) window.clearTimeout(highlightTimerId);
    };
  }, []);

  const handleStep = (delta: number) => {
    if (saving) return;
    setEditingManual(false);
    if (recordedTodayEntry) setIsEditingToday(true);
    const next = stepWeightKg(draftWeight, delta);
    setDraftWeight(next);
    setManualText(next.toFixed(1));
    if (next < sliderAnchorKg - 5 || next > sliderAnchorKg + 5) {
      setSliderAnchorKg(next);
    }
    setPulseKey((k) => k + 1);
    hapticImpact('light').catch(() => {});
  };

  const handleSliderChange = (nextKg: number) => {
    if (saving) return;
    setEditingManual(false);
    if (recordedTodayEntry) setIsEditingToday(true);
    setDraftWeight(nextKg);
    setManualText(nextKg.toFixed(1));
  };

  const commitManualEntry = (): number | null => {
    const parsed = clampWeightKg(parseFloat(manualText));
    if (parsed === null) {
      showToast(`Enter a weight between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`, 'error');
      setManualText(draftWeight.toFixed(1));
      setEditingManual(false);
      return null;
    }
    setDraftWeight(parsed);
    setManualText(parsed.toFixed(1));
    if (parsed < sliderAnchorKg - 5 || parsed > sliderAnchorKg + 5) {
      setSliderAnchorKg(parsed);
    }
    setEditingManual(false);
    setPulseKey((k) => k + 1);
    return parsed;
  };

  const handleCancelEdit = () => {
    if (saving || !recordedTodayEntry) return;
    setEditingManual(false);
    setIsEditingToday(false);
    setDraftWeight(recordedTodayEntry.weightKg);
    setSliderAnchorKg(recordedTodayEntry.weightKg);
    setManualText(recordedTodayEntry.weightKg.toFixed(1));
  };

  const handleSaveWeight = async () => {
    if (!firebaseUser || saving) return;
    let valueToSave = draftWeight;
    if (editingManual) {
      const committed = commitManualEntry();
      if (committed === null) return;
      valueToSave = committed;
    }
    const safeWeight = clampWeightKg(valueToSave);
    if (safeWeight === null) {
      showToast(`Enter a weight between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`, 'error');
      return;
    }

    setSaving(true);
    try {
      const prevTodayEntry = recordedTodayEntry;
      const prevWeightForUndo = prevTodayEntry?.weightKg ?? null;
      const result = await upsertDailyWeightLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareWeight),
        logDate: todayIso,
        weightKg: safeWeight,
        unit: 'kg',
      });

      setIsEditingToday(false);
      setSliderAnchorKg(safeWeight);
      hapticSuccess().catch(() => {});
      const actionVerb = result.isUpdate ? 'Updated' : 'Saved';
      showToast(
        `${actionVerb} today's weight: ${safeWeight.toFixed(1)} kg`,
        'success',
        async () => {
          if (prevWeightForUndo !== null) {
            await upsertDailyWeightLog({
              userId: firebaseUser.uid,
              trainerId: activeLink?.trainerId || '',
              sharedWithTrainer: Boolean(activeLink?.shareWeight),
              logDate: todayIso,
              weightKg: prevWeightForUndo,
              unit: prevTodayEntry?.unit || 'kg',
            });
          } else {
            await deleteProgressLogEntry({
              id: result.id,
              userId: firebaseUser.uid,
              logDate: todayIso,
            });
          }
        }
      );
    } catch {
      showToast('Could not save weight. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const hasUnsavedTodayChange =
    recordedTodayEntry !== null && Math.abs(draftWeight - recordedTodayEntry.weightKg) >= 0.05;

  const isSavedIdleState =
    recordedTodayEntry !== null && !isEditingToday && !hasUnsavedTodayChange && !editingManual;

  const organizedInsights = useMemo(() => {
    const items: Array<{
      key: string;
      icon: string;
      iconTone: string;
      value: string;
      label: string;
    }> = [];

    if (insights.changeSincePrevKg !== null) {
      items.push({
        key: 'previous',
        icon: 'trending_up',
        iconTone: 'text-light-fat dark:text-dark-fat',
        value: formatSignedWeightDeltaKg(insights.changeSincePrevKg),
        label: 'vs previous',
      });
    }
    if (insights.changeLast7DaysKg !== null) {
      items.push({
        key: 'seven_day',
        icon: 'calendar_today',
        iconTone: 'text-light-success dark:text-dark-success',
        value: formatSignedWeightDeltaKg(insights.changeLast7DaysKg),
        label: '7-day change',
      });
    }
    if (insights.changeFromStartKg !== null) {
      items.push({
        key: 'starting',
        icon: 'target',
        iconTone: 'text-light-carbs dark:text-dark-carbs',
        value: formatSignedWeightDeltaKg(insights.changeFromStartKg),
        label: 'vs starting',
      });
    }

    return items;
  }, [insights.changeSincePrevKg, insights.changeLast7DaysKg, insights.changeFromStartKg]);

  const headerSubtitle = insights.latestDateIso
    ? `Last entry: ${insights.latestDateLabel}`
    : 'Track your progress, stay on track!';

  return (
    <section
      id="today-weight-widget"
      ref={widgetRef}
      aria-label="Today's Weight tracker"
      className={`w-full scroll-mt-4 rounded-lg bg-light-surface dark:bg-dark-surface border p-gutter-md flex flex-col gap-3.5 transition-shadow duration-300 ${
        highlightedFocus
          ? 'border-light-success dark:border-dark-success ring-2 ring-light-success/35 dark:ring-dark-success/35'
          : 'border-light-border dark:border-dark-border'
      }`}
    >
      {/* Card Header: Title + Subtitle (no duplicate comparison) + Saved Status / Action */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex items-center gap-2.5">
          <div
            aria-hidden="true"
            className="w-10 h-10 rounded-md bg-light-success/12 dark:bg-dark-success/15 flex items-center justify-center shrink-0"
          >
            <Icon
              name="monitor_weight"
              className="text-[20px] text-light-success dark:text-dark-success"
            />
          </div>
          <div className="min-w-0">
            <h2 className="font-headline text-title-md leading-tight truncate">
              Today&apos;s Weight
            </h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate mt-0.5">
              {headerSubtitle}
            </p>
          </div>
        </div>

        {/* Status indicator (non-button) with small Edit button OR primary Save/Update CTA */}
        <div className="shrink-0 flex items-center gap-1.5">
          {isSavedIdleState ? (
            <div className="flex items-center gap-1.5">
              <div
                aria-label="Today's weight is saved"
                className="inline-flex items-center gap-1 text-label-sm sm:text-label-md font-semibold text-light-success dark:text-dark-success select-none"
              >
                <Icon name="check_circle" className="text-[17px]" />
                <span>Saved Today</span>
              </div>
              <span aria-hidden="true" className="h-4 w-px bg-light-border dark:bg-dark-border" />
              <button
                type="button"
                onClick={() => setIsEditingToday(true)}
                aria-label="Edit today's weight"
                className="w-9 h-9 rounded-sm hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text inline-flex items-center justify-center transition-colors"
              >
                <Icon name="edit" className="text-[17px]" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {recordedTodayEntry && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleCancelEdit}
                  className="min-h-[38px] px-2.5 rounded-md text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised transition-colors disabled:opacity-45"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveWeight}
                className="min-h-[38px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-sm sm:text-label-md inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-transform duration-150 disabled:opacity-50"
              >
                <Icon name="save" className="text-[15px]" />
                <span>
                  {saving ? 'Saving...' : recordedTodayEntry ? 'Update Weight' : 'Save Weight'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Central Stepper Row + Functional Weight Slider */}
      <div className="flex flex-col items-center gap-2.5 pt-0.5">
        <div className="w-full max-w-[296px] flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={saving || draftWeight <= MIN_WEIGHT_KG}
            onClick={() => handleStep(-WEIGHT_STEP_KG)}
            aria-label="Decrease weight by 0.1 kg"
            className="w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 flex items-center justify-center shrink-0 active:scale-95 transition-transform duration-150 disabled:opacity-40"
          >
            <Icon name="remove" className="text-[20px]" />
          </button>

          <div className="flex-1 flex items-center justify-center min-w-[126px]">
            {editingManual ? (
              <div className="flex items-baseline justify-center gap-1.5">
                <input
                  ref={manualInputRef}
                  type="number"
                  step="0.1"
                  min={MIN_WEIGHT_KG}
                  max={MAX_WEIGHT_KG}
                  inputMode="decimal"
                  aria-label="Enter weight in kilograms"
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  onBlur={() => commitManualEntry()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitManualEntry();
                    } else if (e.key === 'Escape') {
                      setManualText(draftWeight.toFixed(1));
                      setEditingManual(false);
                    }
                  }}
                  className="w-[104px] text-center font-display text-[32px] leading-none font-bold tabular-nums rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary py-1.5 px-2 focus:outline-none"
                />
                <span className="text-body-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                  kg
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setManualText(draftWeight.toFixed(1));
                  if (recordedTodayEntry) setIsEditingToday(true);
                  setEditingManual(true);
                }}
                aria-label={`Current weight ${draftWeight.toFixed(1)} kilograms, tap to edit`}
                className="min-h-[44px] px-3 py-1 rounded-md hover:bg-light-surface-raised/70 dark:hover:bg-dark-surface-raised/70 transition-colors flex items-baseline justify-center gap-1.5 group"
              >
                <span
                  key={pulseKey}
                  className="font-display text-[34px] leading-none font-bold tabular-nums tracking-tight group-active:scale-95 transition-transform duration-150"
                >
                  {draftWeight.toFixed(1)}
                </span>
                <span className="text-body-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                  kg
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={saving || draftWeight >= MAX_WEIGHT_KG}
            onClick={() => handleStep(WEIGHT_STEP_KG)}
            aria-label="Increase weight by 0.1 kg"
            className="w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 flex items-center justify-center shrink-0 active:scale-95 transition-transform duration-150 disabled:opacity-40"
          >
            <Icon name="add" className="text-[20px]" />
          </button>
        </div>

        <WeightRangeSlider
          valueKg={draftWeight}
          anchorKg={sliderAnchorKg}
          disabled={saving}
          onChange={handleSliderChange}
        />
      </div>

      {/* Smooth 7-Day Actual-Data Graph */}
      <div className="w-full pt-1">
        <MiniWeightSparkline slots={sevenDaySlots} />
      </div>

      {/* Organized 3 Weight Insights + View Progress on ONE single horizontal row */}
      <div className="w-full rounded-md bg-light-surface-raised/65 dark:bg-dark-surface-raised/60 border border-light-border/80 dark:border-dark-border/80 px-1.5 sm:px-2.5 py-2 flex flex-nowrap items-center justify-between gap-1 sm:gap-2">
        {organizedInsights.length > 0 ? (
          <div className="flex-1 min-w-0 flex flex-nowrap items-center">
            {organizedInsights.map((item, idx) => (
              <div
                key={item.key}
                className={`flex-1 min-w-0 flex flex-col justify-center ${
                  idx > 0
                    ? 'border-l border-light-border/75 dark:border-dark-border/75 pl-1 sm:pl-2 ml-1 sm:ml-2'
                    : ''
                }`}
              >
                <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
                  <Icon
                    name={item.icon}
                    className={`text-[12px] sm:text-[14px] shrink-0 ${item.iconTone}`}
                  />
                  <span className="font-display text-[11px] sm:text-[13px] font-bold leading-tight tabular-nums text-light-text dark:text-dark-text whitespace-nowrap truncate">
                    {item.value}
                  </span>
                </div>
                <span className="text-[9px] sm:text-[10.5px] leading-tight text-light-text-secondary dark:text-dark-text-secondary whitespace-nowrap truncate mt-0.5">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="flex-1 min-w-0 text-[10.5px] sm:text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
            Tap weight to type · Log across days for stats
          </p>
        )}

        <div className="shrink-0 border-l border-light-border/75 dark:border-dark-border/75 pl-1 sm:pl-2">
          <button
            type="button"
            onClick={onOpenHistory}
            className="min-h-[32px] sm:min-h-[34px] px-1.5 sm:px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 text-[9.5px] sm:text-label-sm font-semibold text-light-text dark:text-dark-text inline-flex items-center gap-0.5 sm:gap-1 shrink-0 transition-colors"
          >
            <span className="leading-[1.1] text-center sm:whitespace-nowrap">
              View
              <br className="sm:hidden" />
              <span className="hidden sm:inline"> </span>
              Progress
            </span>
            <Icon name="chevron_right" className="text-[13px] sm:text-[15px] shrink-0" />
          </button>
        </div>
      </div>
    </section>
  );
};

interface WeightHistorySheetProps {
  open: boolean;
  onClose: () => void;
}

export const WeightHistorySheet: React.FC<WeightHistorySheetProps> = ({ open, onClose }) => {
  const { profile, firebaseUser, progressLogs, clientLinks, setCurrentView, showToast } = useApp();
  const userTz = profile?.timezone || DEFAULT_TIMEZONE;
  const todayIso = todayDateIso(userTz);
  const chartGradId = useId().replace(/[^a-zA-Z0-9]/g, '');

  const [range, setRange] = useState<WeightTrendRange>('daily');
  const [selectedPointKey, setSelectedPointKey] = useState<string | null>(null);

  // Target weight quick editor
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetInput, setTargetInput] = useState<string>(
    profile?.targetWeightKg ? String(profile.targetWeightKg) : ''
  );
  const [savingTarget, setSavingTarget] = useState(false);

  // Historical entry editor & delete confirmation
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editWeightStr, setEditWeightStr] = useState('');
  const [editDateStr, setEditDateStr] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedPointKey(null);
    setEditingId(null);
    setConfirmDeleteId(null);
    setEditingTarget(false);
    setTargetInput(profile?.targetWeightKg ? String(profile.targetWeightKg) : '');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, profile?.targetWeightKg]);

  const activeLink = useMemo(
    () => clientLinks.find((l) => l.status === 'active'),
    [clientLinks]
  );

  const dedupedDesc = useMemo(
    () => [...deduplicateWeightEntries(progressLogs)].reverse(),
    [progressLogs]
  );

  const insights = useMemo(
    () =>
      computeWeightInsights({
        logs: progressLogs,
        todayIso,
        profileWeightKg: profile?.weightKg,
        targetWeightKg: profile?.targetWeightKg,
      }),
    [progressLogs, todayIso, profile?.weightKg, profile?.targetWeightKg]
  );

  const series = useMemo<WeightHistoryPoint[]>(
    () => aggregateWeightSeries(progressLogs, range, todayIso),
    [progressLogs, range, todayIso]
  );

  const chartGeometry = useMemo(() => {
    const width = 340;
    const height = 136;
    const padL = 8;
    const padR = 8;
    const padT = 16;
    const padB = 18;
    const usableW = width - padL - padR;
    const usableH = height - padT - padB;

    if (series.length === 0) {
      return {
        width,
        height,
        points: [] as Array<WeightHistoryPoint & { x: number; y: number }>,
        polyline: '',
        areaPath: '',
        minAxis: 0,
        maxAxis: 0,
        targetY: null as number | null,
      };
    }

    const vals = series.map((p) => p.weightKg);
    if (insights.targetWeightKg !== null) vals.push(insights.targetWeightKg);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const padVal = Math.max(0.5, roundWeight1((rawMax - rawMin) * 0.2));
    const minAxis = roundWeight1(rawMin - padVal);
    const maxAxis = roundWeight1(rawMax + padVal);
    const span = Math.max(0.5, maxAxis - minAxis);

    const points = series.map((p, i) => {
      const x = series.length === 1 ? width / 2 : padL + (i / (series.length - 1)) * usableW;
      const y = padT + usableH - ((p.weightKg - minAxis) / span) * usableH;
      return { ...p, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });

    const targetY =
      insights.targetWeightKg !== null
        ? Number((padT + usableH - ((insights.targetWeightKg - minAxis) / span) * usableH).toFixed(1))
        : null;

    const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');
    const areaPath =
      points.length >= 2
        ? `M ${points[0].x} ${height - padB} L ${points.map((p) => `${p.x} ${p.y}`).join(' L ')} L ${points[points.length - 1].x} ${height - padB} Z`
        : '';

    return {
      width,
      height,
      points,
      polyline,
      areaPath,
      minAxis,
      maxAxis,
      targetY,
    };
  }, [series, insights.targetWeightKg]);

  const activePoint =
    chartGeometry.points.find((p) => p.key === selectedPointKey) ||
    chartGeometry.points[chartGeometry.points.length - 1] ||
    null;

  if (!open) return null;

  const handleSaveTargetWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || savingTarget) return;
    const trimmed = targetInput.trim();
    if (!trimmed) {
      setEditingTarget(false);
      return;
    }
    const parsed = clampWeightKg(parseFloat(trimmed));
    if (parsed === null) {
      showToast(`Enter a target weight between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`, 'error');
      return;
    }
    setSavingTarget(true);
    try {
      await updateUserProfile(firebaseUser.uid, { targetWeightKg: parsed });
      setEditingTarget(false);
      showToast(`Target weight set to ${parsed.toFixed(1)} kg`, 'success');
    } catch {
      showToast('Could not update target weight.', 'error');
    } finally {
      setSavingTarget(false);
    }
  };

  const startEditRow = (entry: ProgressLog) => {
    setConfirmDeleteId(null);
    setEditingId(entry.id);
    setEditWeightStr(entry.weightKg.toFixed(1));
    setEditDateStr(entry.logDate);
  };

  const handleSaveRowEdit = async (entry: ProgressLog) => {
    if (!firebaseUser || savingEntry) return;
    const parsed = clampWeightKg(parseFloat(editWeightStr));
    if (parsed === null) {
      showToast(`Enter a weight between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`, 'error');
      return;
    }
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(editDateStr) ? editDateStr : entry.logDate;
    setSavingEntry(true);
    try {
      await updateProgressLogEntry({
        id: entry.id,
        userId: firebaseUser.uid,
        logDate: targetDate,
        previousLogDate: entry.logDate,
        weightKg: parsed,
        unit: entry.unit || 'kg',
        trainerId: activeLink?.trainerId || entry.trainerId || '',
        sharedWithTrainer:
          activeLink !== undefined ? Boolean(activeLink.shareWeight) : Boolean(entry.sharedWithTrainer),
      });
      setEditingId(null);
      showToast(`Updated entry (${parsed.toFixed(1)} kg)`, 'success');
    } catch {
      showToast('Could not update weight entry.', 'error');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleDeleteRow = async (entry: ProgressLog) => {
    if (!firebaseUser || deletingId) return;
    setDeletingId(entry.id);
    try {
      await deleteProgressLogEntry({
        id: entry.id,
        userId: firebaseUser.uid,
        logDate: entry.logDate,
      });
      setConfirmDeleteId(null);
      showToast(`Removed entry for ${formatShortWeightDate(entry.logDate, todayIso)}`, 'info');
    } catch {
      showToast('Could not delete weight entry.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="weight-history-title"
        className="w-full max-w-[460px] max-h-[90vh] rounded-t-xl sm:rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex flex-col overflow-hidden"
      >
        {/* Mobile drag affordance */}
        <div className="sm:hidden pt-2.5 flex justify-center">
          <span className="w-10 h-1 rounded-full bg-light-border dark:bg-dark-border" />
        </div>

        {/* Sheet Header */}
        <div className="px-gutter-lg pt-3 pb-3 border-b border-light-border dark:border-dark-border flex items-center justify-between gap-2">
          <div>
            <h2 id="weight-history-title" className="font-headline text-headline-lg leading-tight">
              Weight History
            </h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              {dedupedDesc.length} recorded {dedupedDesc.length === 1 ? 'entry' : 'entries'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close weight history"
            className="w-11 h-11 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
          >
            <Icon name="close" className="text-[20px]" />
          </button>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto px-gutter-lg py-4 flex flex-col gap-4">
          {/* Starting Weight & Target Weight Row */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Starting weight
              </span>
              <p className="mt-1 font-display text-title-md font-bold tabular-nums">
                {insights.startWeightKg !== null ? `${insights.startWeightKg.toFixed(1)} kg` : '—'}
              </p>
            </div>

            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3">
              <div className="flex items-center justify-between gap-1">
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Target weight
                </span>
                <button
                  type="button"
                  onClick={() => setEditingTarget((v) => !v)}
                  className="text-label-sm font-semibold text-light-success dark:text-dark-success hover:underline"
                >
                  {editingTarget ? 'Cancel' : insights.targetWeightKg !== null ? 'Edit' : 'Set'}
                </button>
              </div>
              {editingTarget ? (
                <form onSubmit={handleSaveTargetWeight} className="mt-1.5 flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.1"
                    min={MIN_WEIGHT_KG}
                    max={MAX_WEIGHT_KG}
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    placeholder="70.0"
                    aria-label="Target weight in kg"
                    className="w-full min-h-[34px] rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 text-label-md font-semibold tabular-nums"
                  />
                  <button
                    type="submit"
                    disabled={savingTarget}
                    className="min-h-[34px] px-2.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                  >
                    Save
                  </button>
                </form>
              ) : (
                <p className="mt-1 font-display text-title-md font-bold tabular-nums">
                  {insights.targetWeightKg !== null
                    ? `${insights.targetWeightKg.toFixed(1)} kg`
                    : 'Not set'}
                </p>
              )}
            </div>
          </div>

          {/* Smart Weight Insights (Strictly Neutral Language) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 pb-3 border-b border-light-border dark:border-dark-border">
            <div>
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Vs previous
              </span>
              <p className="text-label-md font-semibold tabular-nums">
                {insights.changeSincePrevKg !== null
                  ? formatSignedWeightDeltaKg(insights.changeSincePrevKg)
                  : '—'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Last 7 days
              </span>
              <p className="text-label-md font-semibold tabular-nums">
                {insights.changeLast7DaysKg !== null
                  ? formatSignedWeightDeltaKg(insights.changeLast7DaysKg)
                  : '—'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                From start
              </span>
              <p className="text-label-md font-semibold tabular-nums">
                {insights.changeFromStartKg !== null
                  ? formatSignedWeightDeltaKg(insights.changeFromStartKg)
                  : '—'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Target distance
              </span>
              <p className="text-label-md font-semibold tabular-nums">
                {insights.targetDistanceLabel || '—'}
              </p>
            </div>
          </div>

          {/* Daily / Weekly / Monthly Trend Switcher */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                role="tablist"
                aria-label="Weight trend period"
                className="grid grid-cols-3 gap-1 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
              >
                {(
                  [
                    { id: 'daily', label: 'Daily' },
                    { id: 'weekly', label: 'Weekly' },
                    { id: 'monthly', label: 'Monthly' },
                  ] as Array<{ id: WeightTrendRange; label: string }>
                ).map((tab) => {
                  const active = range === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setRange(tab.id);
                        setSelectedPointKey(null);
                      }}
                      className={`min-h-[34px] px-3 rounded-sm text-label-sm font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-light-surface dark:bg-dark-surface text-light-text dark:text-dark-text shadow-xs'
                          : 'text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {activePoint && (
                <div className="text-right tabular-nums">
                  <p className="text-label-md font-bold">{activePoint.weightKg.toFixed(1)} kg</p>
                  <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                    {activePoint.subLabel}
                  </p>
                </div>
              )}
            </div>

            {/* Weight Chart */}
            {chartGeometry.points.length > 0 ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                  <span>Max {chartGeometry.maxAxis.toFixed(1)} kg</span>
                  {insights.targetWeightKg !== null && (
                    <span>Target line: {insights.targetWeightKg.toFixed(1)} kg</span>
                  )}
                  <span>Min {chartGeometry.minAxis.toFixed(1)} kg</span>
                </div>

                <svg
                  viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                  className="w-full h-[140px] overflow-visible"
                  role="img"
                  aria-label={`${range} weight trend chart`}
                >
                  <defs>
                    <linearGradient id={`wt-hist-grad-${chartGradId}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>

                  {chartGeometry.targetY !== null && (
                    <line
                      x1="0"
                      y1={chartGeometry.targetY}
                      x2={chartGeometry.width}
                      y2={chartGeometry.targetY}
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                      className="stroke-light-text-secondary/55 dark:stroke-dark-text-secondary/55"
                    />
                  )}

                  {chartGeometry.points.length >= 2 && (
                    <>
                      <path
                        d={chartGeometry.areaPath}
                        fill={`url(#wt-hist-grad-${chartGradId})`}
                        className="text-light-success dark:text-dark-success"
                      />
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={chartGeometry.polyline}
                        className="text-light-success dark:text-dark-success"
                      />
                    </>
                  )}

                  {chartGeometry.points.map((pt) => {
                    const isSelected = activePoint?.key === pt.key;
                    return (
                      <g
                        key={pt.key}
                        onClick={() => setSelectedPointKey(pt.key)}
                        className="cursor-pointer"
                      >
                        <circle cx={pt.x} cy={pt.y} r="12" fill="transparent" />
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isSelected ? 4.8 : 3.2}
                          className={
                            isSelected
                              ? 'fill-light-success dark:fill-dark-success stroke-light-surface dark:stroke-dark-surface'
                              : 'fill-light-surface dark:fill-dark-surface stroke-light-success dark:stroke-dark-success'
                          }
                          strokeWidth="2"
                        />
                      </g>
                    );
                  })}
                </svg>

                <div className="flex items-center justify-between text-[11px] tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                  <span>{chartGeometry.points[0]?.label}</span>
                  {chartGeometry.points.length > 2 && (
                    <span>
                      {chartGeometry.points[Math.floor(chartGeometry.points.length / 2)]?.label}
                    </span>
                  )}
                  <span>{chartGeometry.points[chartGeometry.points.length - 1]?.label}</span>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No weight records yet. Use Today&apos;s Weight on the homepage to save your first check-in.
              </div>
            )}
          </div>

          {/* Recorded Entries List (Editable & Deletable) */}
          <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-title-md">Recorded entries</h3>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setCurrentView('client_progress');
                }}
                className="text-label-sm font-semibold text-light-success dark:text-dark-success hover:underline"
              >
                Full Progress tab →
              </button>
            </div>

            {dedupedDesc.length === 0 ? (
              <p className="py-3 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Your saved weights will appear here by date.
              </p>
            ) : (
              <ul className="divide-y divide-light-border dark:divide-dark-border">
                {dedupedDesc.map((entry, idx) => {
                  const olderEntry = dedupedDesc[idx + 1];
                  const rowDelta = olderEntry
                    ? roundWeight1(entry.weightKg - olderEntry.weightKg)
                    : null;
                  const isEditing = editingId === entry.id;
                  const isConfirmingDelete = confirmDeleteId === entry.id;

                  return (
                    <li key={entry.id} className="py-2.5 flex flex-col gap-2">
                      {isEditing ? (
                        <div className="flex flex-col gap-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 border border-light-border dark:border-dark-border">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                                Weight (kg)
                              </span>
                              <input
                                type="number"
                                step="0.1"
                                min={MIN_WEIGHT_KG}
                                max={MAX_WEIGHT_KG}
                                value={editWeightStr}
                                onChange={(e) => setEditWeightStr(e.target.value)}
                                className="min-h-[38px] rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 text-label-md font-semibold tabular-nums"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                                Date
                              </span>
                              <input
                                type="date"
                                max={todayIso}
                                value={editDateStr}
                                onChange={(e) => setEditDateStr(e.target.value)}
                                className="min-h-[38px] rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 text-label-md tabular-nums"
                              />
                            </label>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="min-h-[36px] px-3 rounded-sm border border-light-border dark:border-dark-border text-label-sm font-medium"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingEntry}
                              onClick={() => handleSaveRowEdit(entry)}
                              className="min-h-[36px] px-3 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-50"
                            >
                              {savingEntry ? 'Saving...' : 'Save'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-baseline gap-2">
                              <span className="font-display text-title-md font-bold tabular-nums">
                                {entry.weightKg.toFixed(1)} {entry.unit || 'kg'}
                              </span>
                              {rowDelta !== null && (
                                <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                                  ({formatSignedWeightDeltaKg(rowDelta)})
                                </span>
                              )}
                            </div>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                              {entry.logDate === todayIso
                                ? 'Today'
                                : formatReadableDate(entry.logDate)}{' '}
                              · {entry.logDate}
                            </p>
                          </div>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[36px] px-2.5 rounded-sm border border-light-border dark:border-dark-border text-label-sm font-medium"
                              >
                                Keep
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === entry.id}
                                onClick={() => handleDeleteRow(entry)}
                                className="min-h-[36px] px-2.5 rounded-sm bg-light-error dark:bg-dark-error text-white text-label-sm font-semibold disabled:opacity-50"
                              >
                                {deletingId === entry.id ? 'Deleting...' : 'Delete'}
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditRow(entry)}
                                aria-label={`Edit weight entry for ${entry.logDate}`}
                                className="w-11 h-11 rounded-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text"
                              >
                                <Icon name="edit" className="text-[18px]" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setConfirmDeleteId(entry.id);
                                }}
                                aria-label={`Delete weight entry for ${entry.logDate}`}
                                className="w-11 h-11 rounded-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                              >
                                <Icon name="delete_outline" className="text-[18px]" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
