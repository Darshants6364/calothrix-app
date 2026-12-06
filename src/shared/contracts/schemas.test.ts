import { describe, expect, it } from 'vitest';
import {
  validateDietPlan,
  validateExerciseDef,
  validateGenerateWorkoutPlanRequest,
  validateImportPlanRequest,
  validateInviteAcceptRequest,
  validateInviteValidateRequest,
  validateMealPhotoRequest,
  validatePlanVersionMetadata,
  validateSharingFlags,
  validateTrainerLinkContract,
  validateUserFitnessProfile,
  validateWeeklySummaryRequest,
  validateWeeklySummaryResponse,
  validateWorkoutPlan,
  validateWorkoutSession,
} from './index.ts';

describe('Shared data contracts & runtime validators', () => {
  it('validates and clamps user fitness profile bounds safely', () => {
    expect(validateUserFitnessProfile('bad').ok).toBe(false);

    const res = validateUserFitnessProfile({
      uid: 'client_123',
      isPro: true,
      sex: 'female',
      birthYear: 1995,
      calorieTarget: 25000, // rejected above 12000 -> null
      goal: 'build_muscle',
      progressRate: 'moderate',
      activityLevel: 'very_active',
      trainingType: 'strength',
      trainingDaysPerWeek: 9, // clamped to 7
      workoutDurationMin: 5, // clamped to 15
      weightKg: 64.28, // rounded to 1 decimal
      heightCm: 172,
      bodyFatPct: 22.44,
      timezone: 'Asia/Kolkata',
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.uid).toBe('client_123');
      expect(res.data.isPro).toBe(true);
      expect(res.data.calorieTarget).toBeNull();
      expect(res.data.trainingDaysPerWeek).toBe(7);
      expect(res.data.workoutDurationMin).toBe(15);
      expect(res.data.weightKg).toBe(64.3);
      expect(res.data.bodyFatPct).toBe(22.4);
    }
  });

  it('validates exercise definitions and rejects missing name', () => {
    expect(validateExerciseDef({}).ok).toBe(false);
    const res = validateExerciseDef({
      id: 'ex_bench',
      ownerId: 'system',
      name: 'Barbell Bench Press',
      muscleGroup: 'Chest',
      targetMuscles: ['Chest', 'Triceps'],
      difficulty: 'Intermediate',
      equipment: 'Barbell & Bench',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.id).toBe('ex_bench');
      expect(res.data.targetMuscles).toEqual(['Chest', 'Triceps']);
    }
  });

  it('validates diet plans and optional versionMeta', () => {
    expect(validateDietPlan({ title: '' }).ok).toBe(false);

    const res = validateDietPlan({
      id: 'dp_1',
      ownerId: 'trainer_1',
      trainerId: 'trainer_1',
      clientId: 'client_1',
      title: '2200 kcal High Protein',
      targetKcal: 2200,
      isTemplate: false,
      status: 'active',
      startDate: '2026-12-07',
      versionMeta: {
        version: 2,
        parentPlanId: 'dp_0',
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: 'trainer_1',
      },
      days: [
        {
          dayIndex: 0,
          label: 'Monday',
          meals: [
            {
              slot: 'breakfast',
              timeLabel: '08:00 am',
              summary: 'Oats + Whey + Berries',
              calories: 480,
              protein: 36,
              carbs: 55,
              fat: 11,
            },
          ],
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.versionMeta?.version).toBe(2);
      expect(res.data.versionMeta?.approvalStatus).toBe('approved');
      expect(res.data.days[0].meals[0].protein).toBe(36);
    }
  });

  it('validates workout plans, plan version metadata, and generation request progress context', () => {
    expect(validatePlanVersionMetadata(null).ok).toBe(false);
    expect(validateWorkoutPlan({ days: [] }).ok).toBe(false);

    const planRes = validateWorkoutPlan({
      ownerId: 'client_1',
      title: 'Week 3 Upper/Lower Split',
      weeksCount: 1,
      startDate: '2026-12-07',
      isTemplate: false,
      status: 'active',
      versionMeta: {
        version: 3,
        source: 'ai_coach',
        approvalStatus: 'auto_applied',
        changeSummary: 'Adjusted volume based on 4 sessions logged.',
      },
      days: [
        {
          dayIndex: 0,
          label: 'Monday',
          focus: 'Upper Strength',
          durationMin: 45,
          exercises: [{ name: 'Bench press (barbell)', muscleGroup: 'Chest', sets: 3, reps: '6-8', restSec: 120 }],
        },
      ],
    });
    expect(planRes.ok).toBe(true);
    if (planRes.ok) {
      expect(planRes.data.versionMeta?.source).toBe('ai_coach');
      expect(planRes.data.days[0].exercises[0].sets).toBe(3);
    }

    const reqRes = validateGenerateWorkoutPlanRequest({
      goal: 'build_muscle',
      trainingDaysPerWeek: 5,
      workoutDurationMin: 45,
      progressContext: {
        weekNumber: 3,
        checkMode: 'sunday_check',
        sessionsLast7Days: 4,
        hasProgressData: true,
      },
    });
    expect(reqRes.ok).toBe(true);
    if (reqRes.ok) {
      expect(reqRes.data.progressContext?.checkMode).toBe('sunday_check');
      expect(reqRes.data.progressContext?.sessionsLast7Days).toBe(4);
    }
  });

  it('validates workout sessions with ISO date and exercise sets', () => {
    const bad = validateWorkoutSession({
      userId: 'client_1',
      title: 'Push',
      sessionDate: '12/06/2026',
    });
    expect(bad.ok).toBe(false);

    const good = validateWorkoutSession({
      userId: 'client_1',
      trainerId: 'trainer_1',
      sharedWithTrainer: true,
      title: 'Push Hypertrophy',
      sessionDate: '2026-12-06',
      durationSec: 2700,
      totalVolumeKg: 4250.5,
      exercises: [
        {
          name: 'Incline DB Press',
          sets: [{ setNumber: 1, weightKg: 24, reps: 10, completed: true }],
        },
      ],
    });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data.exercises[0].sets[0].weightKg).toBe(24);
    }
  });

  it('validates weekly summary requests/responses and AI media/import payloads', () => {
    const sumReq = validateWeeklySummaryRequest({
      weekStart: '2026-11-30',
      weekEnd: '2026-12-06',
      calorieTarget: 2200,
      proteinTarget: 140,
      avgCalories: 2100,
      avgProtein: 138,
      workoutsCompleted: 4,
      foodDaysLogged: 6,
      proteinHitDays: 5,
    });
    expect(sumReq.ok).toBe(true);

    expect(validateWeeklySummaryResponse({ wins: [] }).ok).toBe(false);
    const sumRes = validateWeeklySummaryResponse({
      summary: 'Consistent week across protein and lifting.',
      wins: ['5 protein hit days'],
      focusAreas: ['Add 15 min Zone 2'],
      coachTip: 'Keep pre-workout carbs steady.',
    });
    expect(sumRes.ok).toBe(true);

    expect(validateMealPhotoRequest({ imageBase64: '' }).ok).toBe(false);
    const mealReq = validateMealPhotoRequest({
      imageBase64: 'data:image/png;base64,AAAA',
      mimeType: 'image/png',
      scanMode: 'label',
    });
    expect(mealReq.ok).toBe(true);
    if (mealReq.ok) {
      expect(mealReq.data.imageBase64).toBe('AAAA');
      expect(mealReq.data.scanMode).toBe('label');
    }

    expect(validateImportPlanRequest({}).ok).toBe(false);
    expect(validateImportPlanRequest({ rawText: 'Mon: Push\nBench 3x8', planType: 'workout' }).ok).toBe(true);
  });

  it('validates trainer-client links, sharing flags, and invites', () => {
    const flags = validateSharingFlags({ shareFood: false, sharePhotos: true });
    expect(flags).toEqual({
      shareFood: false,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: true,
    });

    // Reject self-link
    expect(
      validateTrainerLinkContract({
        trainerId: 'u_same',
        clientId: 'u_same',
        trainerName: 'Coach',
        clientName: 'Client',
        status: 'active',
      }).ok
    ).toBe(false);

    const linkRes = validateTrainerLinkContract({
      trainerId: 'trainer_1',
      clientId: 'client_1',
      trainerName: 'Coach Vikram',
      clientName: 'Aarav',
      status: 'active',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: false,
      sharePhotos: false,
    });
    expect(linkRes.ok).toBe(true);
    if (linkRes.ok) {
      expect(linkRes.data.id).toBe('trainer_1_client_1');
      expect(linkRes.data.shareWeight).toBe(false);
    }

    const valReq = validateInviteValidateRequest({ code: 'vikram' });
    expect(valReq.ok).toBe(true);
    if (valReq.ok) expect(valReq.data.code).toBe('VIKRAM');

    expect(validateInviteAcceptRequest({}).ok).toBe(false);
    expect(
      validateInviteAcceptRequest({
        code: 'VIKRAM',
        clientName: 'Aarav',
        clientGoal: 'Build Muscle',
        sharing: { shareFood: true, shareWorkouts: true, shareWeight: true, sharePhotos: false },
      }).ok
    ).toBe(true);
  });
});
