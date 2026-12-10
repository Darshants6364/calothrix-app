import { describe, expect, it } from 'vitest';
import type { ProgressLog } from '../types/calotrix.ts';
import {
  aggregateWeightSeries,
  build7DayWeightSlots,
  buildContiguous7DayRuns,
  clampWeightKg,
  computeWeightInsights,
  deduplicateWeightEntries,
  stepWeightKg,
} from './weightIntelligence.ts';

function makeWeightLog(overrides: Partial<ProgressLog> & { logDate: string; weightKg: number }): ProgressLog {
  return {
    id: overrides.id || `wt_u1_${overrides.logDate}`,
    userId: overrides.userId || 'u1',
    unit: overrides.unit || 'kg',
    ...overrides,
  };
}

describe('weightIntelligence', () => {
  it('steps weight in exact 0.1 kg increments without floating-point drift and respects bounds', () => {
    expect(stepWeightKg(72.3, -0.1)).toBe(72.2);
    expect(stepWeightKg(72.2, 0.1)).toBe(72.3);
    expect(stepWeightKg(20.0, -0.1)).toBe(20.0);
    expect(stepWeightKg(400.0, 0.1)).toBe(400.0);
    expect(clampWeightKg(71.24)).toBe(71.2);
    expect(clampWeightKg(15)).toBeNull();
    expect(clampWeightKg(450)).toBeNull();
  });

  it('deduplicates same-date entries keeping the latest updated entry sorted chronologically', () => {
    const logs: ProgressLog[] = [
      makeWeightLog({ id: 'old_10', logDate: '2026-12-10', weightKg: 73.1, updatedAt: '2026-12-10T07:00:00Z' }),
      makeWeightLog({ id: 'new_10', logDate: '2026-12-10', weightKg: 72.8, updatedAt: '2026-12-10T09:00:00Z' }),
      makeWeightLog({ id: 'day_08', logDate: '2026-12-08', weightKg: 73.4, updatedAt: '2026-12-08T08:00:00Z' }),
    ];

    const deduped = deduplicateWeightEntries(logs);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].logDate).toBe('2026-12-08');
    expect(deduped[1].logDate).toBe('2026-12-10');
    expect(deduped[1].weightKg).toBe(72.8);
  });

  it('computes neutral insights for previous, 7-day, starting, and target weight comparisons', () => {
    const logs: ProgressLog[] = [
      makeWeightLog({ logDate: '2026-11-25', weightKg: 75.0 }),
      makeWeightLog({ logDate: '2026-12-05', weightKg: 73.6 }),
      makeWeightLog({ logDate: '2026-12-09', weightKg: 72.9 }),
      makeWeightLog({ logDate: '2026-12-10', weightKg: 72.5 }),
    ];

    const insights = computeWeightInsights({
      logs,
      todayIso: '2026-12-10',
      profileWeightKg: 75.0,
      targetWeightKg: 70.0,
    });

    expect(insights.loggedToday).toBe(true);
    expect(insights.latestWeightKg).toBe(72.5);
    expect(insights.latestDateLabel).toBe('Today');
    expect(insights.changeSincePrevKg).toBe(-0.4);
    expect(insights.changeSincePrevLabel).toBe('-0.4 kg vs prev');
    expect(insights.changeLast7DaysKg).toBe(-1.1);
    expect(insights.changeLast7DaysLabel).toBe('-1.1 kg in 7d');
    expect(insights.startWeightKg).toBe(75.0);
    expect(insights.changeFromStartKg).toBe(-2.5);
    expect(insights.distanceFromTargetKg).toBe(2.5);
    expect(insights.targetDistanceLabel).toBe('2.5 kg above target');
  });

  it('hides comparisons that lack enough historical data', () => {
    const singleEntryInsights = computeWeightInsights({
      logs: [makeWeightLog({ logDate: '2026-12-10', weightKg: 73.2 })],
      todayIso: '2026-12-10',
    });

    expect(singleEntryInsights.changeSincePrevKg).toBeNull();
    expect(singleEntryInsights.changeLast7DaysKg).toBeNull();
    expect(singleEntryInsights.changeFromStartKg).toBeNull();

    const sparseInsights = computeWeightInsights({
      logs: [
        makeWeightLog({ logDate: '2026-11-20', weightKg: 74.0 }),
        makeWeightLog({ logDate: '2026-12-10', weightKg: 73.2 }),
      ],
      todayIso: '2026-12-10',
      targetWeightKg: 75.0,
    });

    expect(sparseInsights.changeSincePrevKg).toBe(-0.8);
    expect(sparseInsights.changeLast7DaysKg).toBeNull();
    expect(sparseInsights.changeLast7DaysLabel).toBeNull();
    expect(sparseInsights.changeFromStartKg).toBe(-0.8);
    expect(sparseInsights.targetDistanceLabel).toBe('1.8 kg below target');
  });

  it('builds 7-day slots with dayShort/isToday and splits missing dates into separate contiguous runs', () => {
    const logs: ProgressLog[] = [
      makeWeightLog({ logDate: '2026-12-04', weightKg: 73.4 }),
      makeWeightLog({ logDate: '2026-12-05', weightKg: 73.2 }),
      // 2026-12-06 missing!
      makeWeightLog({ logDate: '2026-12-07', weightKg: 73.0 }),
      // 2026-12-08, 2026-12-09 missing!
      makeWeightLog({ logDate: '2026-12-10', weightKg: 72.4 }),
    ];

    const slots = build7DayWeightSlots(logs, '2026-12-10');
    expect(slots).toHaveLength(7);
    expect(slots[0].dayShort).toBe('Fri');
    expect(slots[0].isToday).toBe(false);
    expect(slots[6].dayShort).toBe('Thu');
    expect(slots[6].isToday).toBe(true);

    const runs = buildContiguous7DayRuns(slots);
    expect(runs).toHaveLength(3);
    expect(runs[0].map((p) => p.slotIndex)).toEqual([0, 1]);
    expect(runs[1].map((p) => p.slotIndex)).toEqual([3]);
    expect(runs[2].map((p) => p.slotIndex)).toEqual([6]);
  });

  it('aggregates daily, weekly, and monthly trends accurately', () => {
    const logs: ProgressLog[] = [
      makeWeightLog({ logDate: '2026-11-18', weightKg: 74.2 }),
      makeWeightLog({ logDate: '2026-11-22', weightKg: 73.8 }),
      makeWeightLog({ logDate: '2026-12-07', weightKg: 73.0 }),
      makeWeightLog({ logDate: '2026-12-10', weightKg: 72.4 }),
    ];

    const slots = build7DayWeightSlots(logs, '2026-12-10');
    expect(slots).toHaveLength(7);
    expect(slots[0].date).toBe('2026-12-04');
    expect(slots[0].weightKg).toBeNull();
    expect(slots[6].date).toBe('2026-12-10');
    expect(slots[6].weightKg).toBe(72.4);

    const daily = aggregateWeightSeries(logs, 'daily', '2026-12-10');
    expect(daily).toHaveLength(4);

    const weekly = aggregateWeightSeries(logs, 'weekly', '2026-12-10');
    expect(weekly).toHaveLength(2);
    expect(weekly[0].weightKg).toBe(74.0);
    expect(weekly[1].weightKg).toBe(72.7);

    const monthly = aggregateWeightSeries(logs, 'monthly', '2026-12-10');
    expect(monthly).toHaveLength(2);
    expect(monthly[0].weightKg).toBe(74.0);
    expect(monthly[1].weightKg).toBe(72.7);
  });
});
