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
  type WeightHistoryPoint,
  type WeightTrendRange,
} from '../../utils/weightIntelligence.ts';
import { Icon } from '../shared/CommonUI.tsx';

/**
 * Calibrated scale micro-ruler motif unique to Weight tracking.
 * Shifts tick spacing softly with the fractional decimal part (0.0 – 0.9 kg).
 */
const ScaleTickRuler: React.FC<{ weightKg: number }> = ({ weightKg }) => {
  const frac = ((weightKg * 10) % 10 + 10) % 10;
  const shiftPx = (frac - 5) * -3.5;

  return (
    <div
      aria-hidden="true"
      className="relative w-full max-w-[164px] h-3.5 overflow-hidden select-none flex items-end justify-center"
    >
      <div
        className="flex items-end gap-[7px] transition-transform duration-150 ease-out"
        style={{ transform: `translateX(${shiftPx}px)` }}
      >
        {Array.from({ length: 19 }, (_, idx) => {
          const isMajor = idx % 5 === 4;
          return (
            <span
              key={idx}
              className={`block w-[1.5px] rounded-full ${
                isMajor
                  ? 'h-2.5 bg-light-text-secondary/55 dark:bg-dark-text-secondary/55'
                  : 'h-1.5 bg-light-border dark:bg-dark-border'
              }`}
            />
          );
        })}
      </div>
      {/* Center indicator needle */}
      <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[2px] h-3 rounded-full bg-light-primary-text dark:bg-dark-primary" />
    </div>
  );
};

/**
 * Compact 7-day SVG sparkline with recorded dots & neutral baseline.
 */
const MiniWeightSparkline: React.FC<{
  slots: ReturnType<typeof build7DayWeightSlots>;
}> = ({ slots }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const recorded = slots
    .map((s, idx) => (s.weightKg !== null ? { idx, weightKg: s.weightKg } : null))
    .filter((v): v is { idx: number; weightKg: number } => v !== null);

  const width = 132;
  const height = 40;
  const padX = 8;
  const padY = 6;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const coords = useMemo(() => {
    if (recorded.length === 0) return [];
    const values = recorded.map((r) => r.weightKg);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(0.4, max - min);

    return recorded.map((r) => {
      const x = padX + (r.idx / 6) * usableW;
      const normY = (r.weightKg - min) / span;
      const y =
        recorded.length === 1 || max - min < 0.05
          ? height / 2
          : padY + usableH - normY * usableH;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), weightKg: r.weightKg };
    });
  }, [recorded, usableW, usableH]);

  const polylinePoints = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPath =
    coords.length >= 2
      ? `M ${coords[0].x} ${height} L ${coords.map((c) => `${c.x} ${c.y}`).join(' L ')} L ${coords[coords.length - 1].x} ${height} Z`
      : '';

  return (
    <div className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-[132px] h-[40px] overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`wt-mini-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.20" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Subtle reference baseline */}
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          strokeWidth="1"
          strokeDasharray="2 3"
          className="stroke-light-border dark:stroke-dark-border"
        />

        {coords.length >= 2 && (
          <>
            <path
              d={areaPath}
              fill={`url(#wt-mini-grad-${uid})`}
              className="text-light-primary-text dark:text-dark-primary"
            />
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
              className="text-light-primary-text dark:text-dark-primary"
            />
          </>
        )}

        {coords.map((c, idx) => {
          const isLast = idx === coords.length - 1;
          return (
            <circle
              key={`${c.x}-${idx}`}
              cx={c.x}
              cy={c.y}
              r={isLast ? 3.2 : 2.1}
              className={
                isLast
                  ? 'fill-light-primary dark:fill-dark-primary stroke-light-surface dark:stroke-dark-surface'
                  : 'fill-light-surface dark:fill-dark-surface stroke-light-primary-text dark:stroke-dark-primary'
              }
              strokeWidth={isLast ? 1.5 : 1.4}
            />
          );
        })}
      </svg>

      <div className="w-[132px] grid grid-cols-7 px-[4px]">
        {slots.map((slot) => (
          <span
            key={slot.date}
            className={`text-[9.5px] text-center tabular-nums leading-none ${
              slot.weightKg !== null
                ? 'font-semibold text-light-text dark:text-dark-text'
                : 'text-light-text-secondary/60 dark:text-dark-text-secondary/60'
            }`}
          >
            {slot.dayLetter}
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
  const [editingManual, setEditingManual] = useState(false);
  const [manualText, setManualText] = useState<string>(baseDisplayWeight.toFixed(1));
  const [saving, setSaving] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  // Sync draft when server logs or profile baseline loads/updates while user isn't typing
  useEffect(() => {
    if (editingManual) return;
    setDraftWeight(baseDisplayWeight);
    setManualText(baseDisplayWeight.toFixed(1));
  }, [baseDisplayWeight, editingManual]);

  useEffect(() => {
    if (editingManual) {
      requestAnimationFrame(() => {
        manualInputRef.current?.focus();
        manualInputRef.current?.select();
      });
    }
  }, [editingManual]);

  const handleStep = (delta: number) => {
    if (saving) return;
    setEditingManual(false);
    const next = stepWeightKg(draftWeight, delta);
    setDraftWeight(next);
    setManualText(next.toFixed(1));
    setPulseKey((k) => k + 1);
    hapticImpact('light').catch(() => {});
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
    setEditingManual(false);
    setPulseKey((k) => k + 1);
    return parsed;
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

  const buttonLabel = saving
    ? 'Saving...'
    : recordedTodayEntry
    ? hasUnsavedTodayChange
      ? 'Update Weight'
      : 'Saved Today'
    : 'Save Weight';

  const neutralInsightItems = useMemo(() => {
    const items: Array<{ label: string; value: string }> = [];
    if (insights.changeSincePrevLabel) {
      items.push({
        label: 'Previous',
        value:
          insights.changeSincePrevKg !== null
            ? formatSignedWeightDeltaKg(insights.changeSincePrevKg)
            : '0.0 kg',
      });
    }
    if (insights.changeLast7DaysKg !== null) {
      items.push({
        label: '7-day',
        value: formatSignedWeightDeltaKg(insights.changeLast7DaysKg),
      });
    }
    if (insights.changeFromStartKg !== null) {
      items.push({
        label: 'From start',
        value: formatSignedWeightDeltaKg(insights.changeFromStartKg),
      });
    }
    if (insights.targetDistanceLabel) {
      items.push({
        label: 'Target',
        value: insights.targetDistanceLabel,
      });
    }
    return items;
  }, [insights]);

  return (
    <section
      aria-label="Today's Weight tracker"
      className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-md flex flex-col gap-3"
    >
      {/* Card Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            <Icon
              name="monitor_weight"
              className="text-[18px] text-light-primary-text dark:text-dark-primary-text shrink-0"
            />
            <h2 className="font-headline text-title-md leading-tight">Today&apos;s Weight</h2>
          </div>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums flex items-center gap-1.5 flex-wrap">
            <span>
              {insights.latestDateIso
                ? `Last entry: ${insights.latestDateLabel}`
                : insights.latestDateLabel}
            </span>
            {insights.changeSincePrevLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{insights.changeSincePrevLabel}</span>
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenHistory}
          className="min-h-[36px] px-2.5 py-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
        >
          <span>View Progress</span>
          <Icon name="chevron_right" className="text-[15px]" />
        </button>
      </div>

      {/* Interactive Quick Stepper + Primary Save CTA */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            disabled={saving || draftWeight <= MIN_WEIGHT_KG}
            onClick={() => handleStep(-WEIGHT_STEP_KG)}
            aria-label="Decrease weight by 0.1 kg"
            className="w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 flex items-center justify-center shrink-0 active:scale-95 transition-transform duration-150 disabled:opacity-40"
          >
            <Icon name="remove" className="text-[20px]" />
          </button>

          <div className="flex flex-col items-center min-w-[104px]">
            {editingManual ? (
              <div className="flex items-baseline justify-center gap-1">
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
                  className="w-[82px] text-center font-display text-[28px] leading-none font-bold tabular-nums rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary py-1 px-1.5 focus:outline-none"
                />
                <span className="text-label-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                  kg
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setManualText(draftWeight.toFixed(1));
                  setEditingManual(true);
                }}
                aria-label={`Current weight ${draftWeight.toFixed(1)} kilograms, tap to type manually`}
                className="min-h-[40px] px-2 rounded-md hover:bg-light-surface-raised/70 dark:hover:bg-dark-surface-raised/70 transition-colors flex flex-col items-center justify-center group"
              >
                <div
                  key={pulseKey}
                  className="flex items-baseline justify-center gap-1 transition-transform duration-150 group-active:scale-95"
                >
                  <span className="font-display text-[30px] leading-none font-bold tabular-nums tracking-tight">
                    {draftWeight.toFixed(1)}
                  </span>
                  <span className="text-label-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                    kg
                  </span>
                </div>
                <ScaleTickRuler weightKg={draftWeight} />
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

        <button
          type="button"
          disabled={saving}
          onClick={handleSaveWeight}
          className={`min-h-[44px] px-3.5 rounded-md font-semibold text-label-md inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap active:scale-[0.97] transition-all duration-150 disabled:opacity-50 ${
            recordedTodayEntry && !hasUnsavedTodayChange
              ? 'bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-light-text dark:text-dark-text hover:border-light-primary/60 dark:hover:border-dark-primary/60'
              : 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
          }`}
        >
          <Icon
            name={recordedTodayEntry && !hasUnsavedTodayChange ? 'check' : 'save'}
            className="text-[16px]"
          />
          <span>{buttonLabel}</span>
        </button>
      </div>

      {/* Tap-to-Inspect 7-Day Trend + Neutral Weight Insights */}
      <button
        type="button"
        onClick={onOpenHistory}
        aria-label="Open weight trend and history"
        className="w-full pt-2.5 border-t border-light-border dark:border-dark-border flex items-center justify-between gap-3 text-left group rounded-b-sm focus:outline-none"
      >
        <div className="shrink-0">
          <MiniWeightSparkline slots={sevenDaySlots} />
        </div>

        <div className="flex-1 min-w-0 flex flex-col items-end text-right gap-1">
          {neutralInsightItems.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 text-label-sm tabular-nums">
                {neutralInsightItems.slice(0, 3).map((item, idx) => (
                  <span
                    key={item.label}
                    className="inline-flex items-center gap-1 text-light-text-secondary dark:text-dark-text-secondary"
                  >
                    {idx > 0 && (
                      <span aria-hidden="true" className="opacity-50">
                        ·
                      </span>
                    )}
                    <span>{item.label}:</span>
                    <strong className="font-semibold text-light-text dark:text-dark-text">
                      {item.value}
                    </strong>
                  </span>
                ))}
              </div>
              {neutralInsightItems[3] && (
                <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                  {neutralInsightItems[3].label}:{' '}
                  <strong className="font-semibold text-light-text dark:text-dark-text">
                    {neutralInsightItems[3].value}
                  </strong>
                </span>
              )}
            </>
          ) : (
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Tap weight to type · Save daily to build your 7-day trend
            </span>
          )}
        </div>
      </button>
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
                  className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text hover:underline"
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
                        className="text-light-primary-text dark:text-dark-primary"
                      />
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={chartGeometry.polyline}
                        className="text-light-primary-text dark:text-dark-primary"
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
                              ? 'fill-light-primary dark:fill-dark-primary stroke-light-text dark:stroke-dark-text'
                              : 'fill-light-surface dark:fill-dark-surface stroke-light-primary-text dark:stroke-dark-primary'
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
                className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text hover:underline"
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
