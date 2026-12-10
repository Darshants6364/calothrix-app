import type { ProgressLog } from '../types/calotrix.ts';
import { isoDateOffsetFrom } from './adherence.ts';

export const MIN_WEIGHT_KG = 20;
export const MAX_WEIGHT_KG = 400;
export const WEIGHT_STEP_KG = 0.1;

export type WeightTrendRange = 'daily' | 'weekly' | 'monthly';

export interface WeightHistoryPoint {
  key: string;
  label: string;
  subLabel: string;
  weightKg: number;
  count: number;
  minKg: number;
  maxKg: number;
}

export interface Weight7DaySlot {
  date: string;
  dayLetter: string;
  dayShort: string;
  isToday: boolean;
  weightKg: number | null;
}

export interface Weight7DayRunPoint {
  slotIndex: number;
  date: string;
  dayShort: string;
  weightKg: number;
}

export interface SmartWeightInsights {
  latestEntry: ProgressLog | null;
  previousEntry: ProgressLog | null;
  latestWeightKg: number | null;
  latestDateIso: string | null;
  latestDateLabel: string;
  loggedToday: boolean;
  changeSincePrevKg: number | null;
  changeSincePrevLabel: string | null;
  changeLast7DaysKg: number | null;
  changeLast7DaysLabel: string | null;
  startWeightKg: number | null;
  changeFromStartKg: number | null;
  changeFromStartLabel: string | null;
  targetWeightKg: number | null;
  distanceFromTargetKg: number | null;
  targetDistanceLabel: string | null;
}

export function roundWeight1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function clampWeightKg(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded = roundWeight1(value);
  if (rounded < MIN_WEIGHT_KG || rounded > MAX_WEIGHT_KG) return null;
  return rounded;
}

export function stepWeightKg(current: number, delta: number): number {
  const base = Number.isFinite(current) ? current : 70;
  const next = roundWeight1(base + delta);
  return Math.max(MIN_WEIGHT_KG, Math.min(MAX_WEIGHT_KG, next));
}

export function formatSignedWeightDeltaKg(deltaKg: number): string {
  const rounded = roundWeight1(deltaKg);
  if (Math.abs(rounded) < 0.05) return '0.0 kg';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} kg`;
}

export function formatShortWeightDate(iso: string, todayIso: string): string {
  if (!iso) return 'Not recorded';
  if (iso === todayIso) return 'Today';
  if (iso === isoDateOffsetFrom(todayIso, -1)) return 'Yesterday';
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function entrySortTimestamp(log: ProgressLog): number {
  const raw = (log.updatedAt ?? log.createdAt) as
    | string
    | number
    | { toMillis?: () => number; seconds?: number; _seconds?: number }
    | undefined;
  if (!raw) return 0;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof raw === 'object') {
    if (typeof raw.toMillis === 'function') return raw.toMillis();
    if (typeof raw.seconds === 'number') return raw.seconds * 1000;
    if (typeof raw._seconds === 'number') return raw._seconds * 1000;
  }
  return 0;
}

/**
 * Normalizes and deduplicates weight entries by `logDate` (keeping the most recently updated row per day),
 * sorted chronologically ascending (`oldest -> newest`).
 */
export function deduplicateWeightEntries(logs: ProgressLog[]): ProgressLog[] {
  const byDate = new Map<string, ProgressLog>();
  for (const log of logs) {
    if (!log || typeof log.weightKg !== 'number' || !Number.isFinite(log.weightKg) || log.weightKg <= 0) {
      continue;
    }
    if (!log.logDate || !/^\d{4}-\d{2}-\d{2}$/.test(log.logDate)) continue;
    const existing = byDate.get(log.logDate);
    if (!existing) {
      byDate.set(log.logDate, {
        ...log,
        weightKg: roundWeight1(log.weightKg),
        unit: log.unit === 'lbs' ? 'lbs' : 'kg',
      });
      continue;
    }
    const existingTs = entrySortTimestamp(existing);
    const candidateTs = entrySortTimestamp(log);
    if (candidateTs >= existingTs) {
      byDate.set(log.logDate, {
        ...existing,
        ...log,
        weightKg: roundWeight1(log.weightKg),
        unit: log.unit === 'lbs' ? 'lbs' : 'kg',
      });
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.logDate.localeCompare(b.logDate));
}

export function computeWeightInsights(params: {
  logs: ProgressLog[];
  todayIso: string;
  profileWeightKg?: number | null;
  targetWeightKg?: number | null;
}): SmartWeightInsights {
  const { logs, todayIso, profileWeightKg, targetWeightKg } = params;
  const sorted = deduplicateWeightEntries(logs);
  const latestEntry = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const previousEntry = sorted.length >= 2 ? sorted[sorted.length - 2] : null;

  const fallbackProfileWeight =
    typeof profileWeightKg === 'number' && Number.isFinite(profileWeightKg) && profileWeightKg > 0
      ? roundWeight1(profileWeightKg)
      : null;

  const latestWeightKg = latestEntry ? latestEntry.weightKg : fallbackProfileWeight;
  const latestDateIso = latestEntry ? latestEntry.logDate : null;
  const loggedToday = Boolean(latestEntry && latestEntry.logDate === todayIso);
  const latestDateLabel = latestDateIso
    ? formatShortWeightDate(latestDateIso, todayIso)
    : fallbackProfileWeight !== null
    ? 'Profile baseline'
    : 'No entries yet';

  // 1. Change since previous entry (neutral wording)
  let changeSincePrevKg: number | null = null;
  let changeSincePrevLabel: string | null = null;
  if (latestEntry && previousEntry) {
    changeSincePrevKg = roundWeight1(latestEntry.weightKg - previousEntry.weightKg);
    changeSincePrevLabel =
      Math.abs(changeSincePrevKg) < 0.05
        ? 'No change vs prev'
        : `${formatSignedWeightDeltaKg(changeSincePrevKg)} vs prev`;
  }

  // 2. Change over the last 7 days (requires >= 2 distinct entries inside the 7-day window)
  const cutoff7d = isoDateOffsetFrom(todayIso, -6);
  const last7Entries = sorted.filter((entry) => entry.logDate >= cutoff7d && entry.logDate <= todayIso);
  let changeLast7DaysKg: number | null = null;
  let changeLast7DaysLabel: string | null = null;
  if (last7Entries.length >= 2) {
    const first7 = last7Entries[0];
    const last7 = last7Entries[last7Entries.length - 1];
    changeLast7DaysKg = roundWeight1(last7.weightKg - first7.weightKg);
    changeLast7DaysLabel =
      Math.abs(changeLast7DaysKg) < 0.05
        ? '0.0 kg in 7d'
        : `${formatSignedWeightDeltaKg(changeLast7DaysKg)} in 7d`;
  }

  // 3. Change from starting weight (earliest recorded entry)
  const startWeightKg =
    sorted.length > 0 ? sorted[0].weightKg : fallbackProfileWeight;
  let changeFromStartKg: number | null = null;
  let changeFromStartLabel: string | null = null;
  if (latestEntry && startWeightKg !== null && sorted.length >= 2) {
    changeFromStartKg = roundWeight1(latestEntry.weightKg - startWeightKg);
    changeFromStartLabel =
      Math.abs(changeFromStartKg) < 0.05
        ? '0.0 kg from start'
        : `${formatSignedWeightDeltaKg(changeFromStartKg)} from start`;
  }

  // 4. Distance from target weight (strictly neutral phrasing)
  const validTarget =
    typeof targetWeightKg === 'number' &&
    Number.isFinite(targetWeightKg) &&
    targetWeightKg >= MIN_WEIGHT_KG &&
    targetWeightKg <= MAX_WEIGHT_KG
      ? roundWeight1(targetWeightKg)
      : null;

  let distanceFromTargetKg: number | null = null;
  let targetDistanceLabel: string | null = null;
  if (validTarget !== null && latestWeightKg !== null) {
    const diff = roundWeight1(latestWeightKg - validTarget);
    distanceFromTargetKg = roundWeight1(Math.abs(diff));
    if (distanceFromTargetKg < 0.05) {
      targetDistanceLabel = `At ${validTarget.toFixed(1)} kg target`;
    } else {
      targetDistanceLabel = `${distanceFromTargetKg.toFixed(1)} kg ${diff > 0 ? 'above' : 'below'} target`;
    }
  }

  return {
    latestEntry,
    previousEntry,
    latestWeightKg,
    latestDateIso,
    latestDateLabel,
    loggedToday,
    changeSincePrevKg,
    changeSincePrevLabel,
    changeLast7DaysKg,
    changeLast7DaysLabel,
    startWeightKg,
    changeFromStartKg,
    changeFromStartLabel,
    targetWeightKg: validTarget,
    distanceFromTargetKg,
    targetDistanceLabel,
  };
}

export function build7DayWeightSlots(logs: ProgressLog[], todayIso: string): Weight7DaySlot[] {
  const deduped = deduplicateWeightEntries(logs);
  const byDate = new Map(deduped.map((l) => [l.logDate, l.weightKg]));
  const slots: Weight7DaySlot[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const iso = isoDateOffsetFrom(todayIso, offset);
    const dt = new Date(`${iso}T12:00:00Z`);
    const dayLetter = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleDateString('en-IN', { weekday: 'narrow', timeZone: 'UTC' });
    const dayShort = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
    slots.push({
      date: iso,
      dayLetter,
      dayShort,
      isToday: iso === todayIso,
      weightKg: byDate.get(iso) ?? null,
    });
  }
  return slots;
}

/**
 * Groups consecutive recorded days into separate contiguous runs so graphs never
 * draw misleading lines across missing/unlogged dates.
 */
export function buildContiguous7DayRuns(slots: Weight7DaySlot[]): Weight7DayRunPoint[][] {
  const runs: Weight7DayRunPoint[][] = [];
  let current: Weight7DayRunPoint[] = [];

  slots.forEach((slot, idx) => {
    if (slot.weightKg !== null) {
      current.push({
        slotIndex: idx,
        date: slot.date,
        dayShort: slot.dayShort,
        weightKg: slot.weightKg,
      });
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  });

  if (current.length > 0) {
    runs.push(current);
  }
  return runs;
}

function startOfIsoWeek(isoDate: string): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

export function aggregateWeightSeries(
  logs: ProgressLog[],
  range: WeightTrendRange,
  todayIso: string
): WeightHistoryPoint[] {
  const deduped = deduplicateWeightEntries(logs);
  if (deduped.length === 0) return [];

  if (range === 'daily') {
    const recent = deduped.slice(-30);
    return recent.map((entry) => ({
      key: entry.logDate,
      label: formatShortWeightDate(entry.logDate, todayIso),
      subLabel: entry.logDate,
      weightKg: entry.weightKg,
      count: 1,
      minKg: entry.weightKg,
      maxKg: entry.weightKg,
    }));
  }

  if (range === 'weekly') {
    const buckets = new Map<string, ProgressLog[]>();
    for (const entry of deduped) {
      const weekStart = startOfIsoWeek(entry.logDate);
      const list = buckets.get(weekStart) || [];
      list.push(entry);
      buckets.set(weekStart, list);
    }
    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-16)
      .map(([weekStart, items]) => {
        const avg = roundWeight1(items.reduce((s, x) => s + x.weightKg, 0) / items.length);
        const minKg = Math.min(...items.map((x) => x.weightKg));
        const maxKg = Math.max(...items.map((x) => x.weightKg));
        const dt = new Date(`${weekStart}T12:00:00Z`);
        const label = Number.isNaN(dt.getTime())
          ? weekStart
          : dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        return {
          key: weekStart,
          label,
          subLabel: `Week of ${label} (${items.length} ${items.length === 1 ? 'entry' : 'entries'})`,
          weightKg: avg,
          count: items.length,
          minKg,
          maxKg,
        };
      });
  }

  // Monthly
  const monthBuckets = new Map<string, ProgressLog[]>();
  for (const entry of deduped) {
    const ym = entry.logDate.slice(0, 7);
    const list = monthBuckets.get(ym) || [];
    list.push(entry);
    monthBuckets.set(ym, list);
  }
  return Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([ym, items]) => {
      const avg = roundWeight1(items.reduce((s, x) => s + x.weightKg, 0) / items.length);
      const minKg = Math.min(...items.map((x) => x.weightKg));
      const maxKg = Math.max(...items.map((x) => x.weightKg));
      const dt = new Date(`${ym}-15T12:00:00Z`);
      const label = Number.isNaN(dt.getTime())
        ? ym
        : dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      return {
        key: ym,
        label,
        subLabel: `${label} avg (${items.length} ${items.length === 1 ? 'entry' : 'entries'})`,
        weightKg: avg,
        count: items.length,
        minKg,
        maxKg,
      };
    });
}
