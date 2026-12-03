import { describe, expect, it } from 'vitest';
import type { TrainerLink } from '../types/calotrix.ts';
import {
  build28DayAdherenceMatrix,
  computeDailyAdherence,
  evaluateTrainerClientStatus,
} from './adherence.ts';
import { DEFAULT_TIMEZONE, formatDateInTimeZone } from './image.ts';

function makeLink(overrides: Partial<TrainerLink> = {}): TrainerLink {
  return {
    id: 'trainer_1_client_1',
    trainerId: 'trainer_1',
    trainerName: 'Coach Vikram',
    clientId: 'client_1',
    clientName: 'Aarav',
    status: 'active',
    shareFood: true,
    shareWorkouts: true,
    shareWeight: true,
    sharePhotos: false,
    ...overrides,
  };
}

describe('Daily adherence, missing-doc alerts & timezone behavior', () => {
  it('treats a client with zero dailyAdherence docs for 3+ days as both "Missed 2+ days" and "Hasn\'t logged food"', () => {
    const res = evaluateTrainerClientStatus({
      link: makeLink(),
      clientAdherence: [],
      clientCheckIns: [],
      todayIso: '2026-12-03',
    });

    expect(res.chips).toContain('Missed 2+ days');
    expect(res.chips).toContain("Hasn't logged food");
    expect(res.alerts.map((a) => a.kind)).toContain('missed_workouts');
    expect(res.alerts.map((a) => a.kind)).toContain('no_food');
    expect(res.adherencePct).toBe(0);
    expect(res.proteinAdherencePct).toBe(0);
  });

  it('still flags a client who only logged 5 days ago (missing docs for recent 3 days)', () => {
    const res = evaluateTrainerClientStatus({
      link: makeLink(),
      clientAdherence: [
        {
          id: 'client_1_2026-11-28',
          userId: 'client_1',
          date: '2026-11-28',
          workoutDone: true,
          calorieHit: true,
          proteinHit: true,
          foodLogged: true,
          trainerId: 'trainer_1',
          sharedWithTrainer: true,
        },
      ],
      clientCheckIns: [],
      todayIso: '2026-12-03',
    });

    expect(res.chips).toContain('Missed 2+ days');
    expect(res.chips).toContain("Hasn't logged food");
  });

  it('computes daily adherence accurately and builds 28-day matrix respecting sharing flags', () => {
    const doc = computeDailyAdherence({
      userId: 'client_1',
      date: '2026-12-03',
      mealLogs: [
        {
          id: 'm1',
          userId: 'client_1',
          logDate: '2026-12-03',
          mealSlot: 'lunch',
          foodName: 'Paneer Bhurji + Roti',
          calories: 2050,
          protein: 135,
          carbs: 190,
          fat: 65,
          source: 'manual',
          status: 'logged',
        },
      ],
      workoutSessions: [
        {
          id: 'w1',
          userId: 'client_1',
          title: 'Upper Body',
          sessionDate: '2026-12-03',
          durationSec: 2100,
          totalVolumeKg: 3500,
          prsCount: 1,
          exercises: [],
        },
      ],
      calorieTarget: 2000,
      proteinTarget: 140,
      trainerId: 'trainer_1',
      sharedWithTrainer: true,
    });

    expect(doc.foodLogged).toBe(true);
    expect(doc.workoutDone).toBe(true);
    expect(doc.calorieHit).toBe(true);
    expect(doc.proteinHit).toBe(true);

    const matrix = build28DayAdherenceMatrix(
      [{ ...doc, id: 'client_1_2026-12-03' }],
      '2026-12-03',
      true,
      false
    );
    expect(matrix).toHaveLength(28);
    expect(matrix[27].date).toBe('2026-12-03');
    expect(matrix[27].workoutDone).toBe(false);
    expect(matrix[27].foodLogged).toBe(true);
  });

  it('formats date keys in Asia/Kolkata rather than UTC across midnight boundary', () => {
    // 2026-12-02T20:00:00Z is already 2026-12-03 01:30 AM IST in Asia/Kolkata
    const instant = new Date('2026-12-02T20:00:00Z');
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kolkata');
    expect(formatDateInTimeZone(instant, 'Asia/Kolkata')).toBe('2026-12-03');
    expect(formatDateInTimeZone(instant, 'UTC')).toBe('2026-12-02');
  });
});
