import { Type } from '@google/genai';
import { EXERCISE_LIBRARY_DATA } from '../../src/data/exercises.ts';
import {
  fail,
  isPlainObject,
  ok,
  validateGenerateWorkoutPlanRequest,
} from '../../src/shared/contracts/index.ts';
import type { ExerciseDef } from '../../src/types/calotrix.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildWorkoutPlanPrompt } from '../ai/prompts.ts';

const EXERCISE_BY_ID = new Map<string, ExerciseDef>(
  EXERCISE_LIBRARY_DATA.map((ex) => [ex.id, ex])
);

export function matchCatalogExercise(rawId?: string, rawName?: string): ExerciseDef | null {
  const idClean = String(rawId || '').trim();
  if (idClean && EXERCISE_BY_ID.has(idClean)) {
    return EXERCISE_BY_ID.get(idClean) || null;
  }
  const nameClean = String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!nameClean) return null;

  const exact = EXERCISE_LIBRARY_DATA.find(
    (ex) =>
      ex.name
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() === nameClean
  );
  if (exact) return exact;

  const tokens = nameClean.split(' ').filter((t) => t.length > 2);
  if (tokens.length === 0) return null;
  let best: { ex: ExerciseDef; score: number } | null = null;
  for (const ex of EXERCISE_LIBRARY_DATA) {
    const exClean = ex.name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const exTokens = exClean.split(' ');
    const hits = tokens.filter((t) => exTokens.some((et) => et.includes(t) || t.includes(et))).length;
    const score = hits / Math.max(tokens.length, exTokens.length);
    if (score >= 0.45 && (!best || score > best.score)) {
      best = { ex, score };
    }
  }
  return best?.ex || null;
}

const GOAL_LABELS: Record<string, string> = {
  lose_fat: 'Lose Body Fat (fat loss while preserving lean muscle)',
  build_muscle: 'Build Muscle (hypertrophy, progressive strength)',
  maintain: 'Maintain Weight (fitness, energy, consistency)',
  recomposition: 'Body Recomposition (lose fat while building lean muscle)',
  stay_fit: 'Stay Fit & Active',
  eat_better: 'General Fitness & Energy',
};

const TRAINING_LABELS: Record<string, string> = {
  strength: 'Gym / Weights (strength & hypertrophy)',
  cardio: 'Cardio / Running (endurance & conditioning)',
  mixed: 'Mixed Training (weights + conditioning)',
  sports: 'Sports Performance (agility, power & injury resilience)',
  yoga: 'Yoga / Mobility (core, posture, flexibility & bodyweight strength)',
  other: 'General Active Training',
};

export async function generateWeeklyWorkoutPlan(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateGenerateWorkoutPlanRequest(params.body);
  const input = reqVal.ok ? reqVal.data : {};

  let computedContext: {
    weekNumber: number;
    daysPerWeek: number;
    workoutDurationMin: number;
    goal: string;
    trainingPlace: string;
    checkMode: 'initial' | 'sunday_check' | 'manual_refresh';
    previousPlanTitle: string;
    sessions14: number;
    hasProgressData: boolean;
    derivedLevel: string;
    isMinor: boolean;
  } | null = null;

  const catalogIndex = EXERCISE_LIBRARY_DATA.map(
    (ex) => `${ex.id}|${ex.name}|${ex.muscleGroup}|${ex.equipment}|${ex.difficulty}`
  ).join('\n');

  const result = await executeStructuredAiTask({
    task: 'workout_plan',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: AI_PROMPT_VERSIONS.workout_plan,
    rateLimit: {
      bucketPrefix: 'workout_ai',
      maxRequests: 8,
      windowMs: 60_000,
      limitMessage: (sec) => `Please wait ${sec}s before generating another workout plan.`,
    },
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited AI workout plans.`,
    fallbackErrorMessage: 'Failed to generate workout plan.',
    buildRequest: ({ ai, modelName, callerProfile }) => {
      const goal = input.goal || callerProfile.goal || 'maintain';
      const progressRate = input.progressRate || callerProfile.progressRate || 'moderate';
      const activityLevel = input.activityLevel || callerProfile.activityLevel || 'moderately_active';
      const trainingType = input.trainingType || callerProfile.trainingType || 'strength';

      const rawDays = Number(input.trainingDaysPerWeek ?? callerProfile.trainingDaysPerWeek ?? 4);
      const daysPerWeek = Math.max(
        1,
        Math.min(7, Math.round(Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 3))
      );
      const workoutDurationMin = Math.max(
        20,
        Math.min(120, Math.round(Number(input.workoutDurationMin ?? callerProfile.workoutDurationMin ?? 45)))
      );
      const weightKg = Math.max(
        35,
        Math.min(250, Math.round(Number(input.weightKg ?? callerProfile.weightKg ?? 70)))
      );
      const heightCm = Math.max(
        120,
        Math.min(240, Math.round(Number(input.heightCm ?? callerProfile.heightCm ?? 170)))
      );
      const rawBf = input.bodyFatPct ?? callerProfile.bodyFatPct;
      const bodyFatPct =
        typeof rawBf === 'number' && Number.isFinite(rawBf) && rawBf >= 4 && rawBf <= 65
          ? Number(rawBf.toFixed(1))
          : null;

      const derivedDefaultSetting =
        trainingType === 'yoga'
          ? 'Bodyweight & Mat'
          : trainingType === 'cardio'
            ? 'Cardio / Track & Bodyweight'
            : trainingType === 'mixed'
              ? 'Gym & Conditioning'
              : trainingType === 'sports'
                ? 'Gym & Athletic Conditioning'
                : 'Full Gym';

      const trainingPlace = String(input.trainingPlace || callerProfile.trainingPlace || derivedDefaultSetting)
        .trim()
        .slice(0, 60);
      const injuries = String(input.injuries || callerProfile.injuries || '')
        .trim()
        .slice(0, 300);

      const rawProgress = input.progressContext || {};
      const weekNumber = Math.max(1, Math.min(520, Math.round(Number(rawProgress.weekNumber) || 1)));
      const checkMode =
        rawProgress.checkMode === 'sunday_check'
          ? 'sunday_check'
          : rawProgress.checkMode === 'manual_refresh'
            ? 'manual_refresh'
            : 'initial';
      const sessions7 = Math.max(0, Math.min(28, Math.round(Number(rawProgress.sessionsLast7Days) || 0)));
      const sessions14 = Math.max(0, Math.min(56, Math.round(Number(rawProgress.sessionsLast14Days) || 0)));
      const totalVolume7 = Math.max(
        0,
        Math.min(1_000_000, Math.round(Number(rawProgress.totalVolumeLast7DaysKg) || 0))
      );
      const exerciseHighlights = Array.isArray(rawProgress.recentExerciseHighlights)
        ? rawProgress.recentExerciseHighlights.slice(0, 8).map((s) => String(s).slice(0, 80))
        : [];
      const latestWeightKg =
        typeof rawProgress.latestWeightKg === 'number' && Number.isFinite(rawProgress.latestWeightKg)
          ? Math.max(35, Math.min(250, Number(rawProgress.latestWeightKg.toFixed(1))))
          : weightKg;
      const weightDeltaProg =
        typeof rawProgress.weightChangeKg === 'number' && Number.isFinite(rawProgress.weightChangeKg)
          ? Math.max(-30, Math.min(30, Number(rawProgress.weightChangeKg.toFixed(1))))
          : null;
      const checkIn = rawProgress.latestCheckIn || null;
      const avgCalories7d =
        typeof rawProgress.avgCalories7d === 'number' ? Math.round(rawProgress.avgCalories7d) : null;
      const avgProtein7d =
        typeof rawProgress.avgProtein7d === 'number' ? Math.round(rawProgress.avgProtein7d) : null;
      const previousPlanTitle = String(rawProgress.previousPlanTitle || '').trim().slice(0, 140);
      const previousPlanFocuses = Array.isArray(rawProgress.previousPlanFocuses)
        ? rawProgress.previousPlanFocuses.slice(0, 7)
        : [];
      const hasProgressData = Boolean(
        rawProgress.hasProgressData ||
          sessions14 > 0 ||
          exerciseHighlights.length > 0 ||
          checkIn ||
          weightDeltaProg !== null
      );

      const age = callerProfile.birthYear ? new Date().getFullYear() - callerProfile.birthYear : null;
      const isMinor = age !== null && age < 18;
      const derivedLevel =
        input.experienceLevel ||
        (isMinor || activityLevel === 'sedentary' || activityLevel === 'lightly_active'
          ? 'Beginner'
          : 'Intermediate');

      computedContext = {
        weekNumber,
        daysPerWeek,
        workoutDurationMin,
        goal,
        trainingPlace,
        checkMode,
        previousPlanTitle,
        sessions14,
        hasProgressData,
        derivedLevel,
        isMinor,
      };

      const prompt = buildWorkoutPlanPrompt({
        weekNumber,
        daysPerWeek,
        workoutDurationMin,
        goalLabel: GOAL_LABELS[goal] || goal,
        progressRate,
        trainingLabel: TRAINING_LABELS[trainingType] || trainingType,
        trainingPlace,
        activityLevel,
        derivedLevel,
        latestWeightKg,
        heightCm,
        bodyFatPct,
        age,
        isMinor,
        injuries,
        catalogIndex,
        hasProgressData,
        checkMode,
        sessions7,
        sessions14,
        totalVolume7,
        exerciseHighlights,
        weightDeltaProg,
        avgCalories7d,
        calorieTarget: callerProfile.calorieTarget,
        avgProtein7d,
        checkIn,
        previousPlanTitle,
        previousPlanFocuses,
      });

      return ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: prompt.text }] }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              goalTag: { type: Type.STRING },
              level: { type: Type.STRING },
              weeksCount: { type: Type.NUMBER },
              coachSummary: { type: Type.STRING },
              planAction: { type: Type.STRING, enum: ['update', 'continue'] },
              adaptationNote: { type: Type.STRING },
              days: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayIndex: { type: Type.NUMBER },
                    label: { type: Type.STRING },
                    focus: { type: Type.STRING },
                    durationMin: { type: Type.NUMBER },
                    exercises: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          exerciseId: { type: Type.STRING },
                          name: { type: Type.STRING },
                          muscleGroup: { type: Type.STRING },
                          sets: { type: Type.NUMBER },
                          reps: { type: Type.STRING },
                          restSec: { type: Type.NUMBER },
                          notes: { type: Type.STRING },
                        },
                        required: [
                          'exerciseId',
                          'name',
                          'muscleGroup',
                          'sets',
                          'reps',
                          'restSec',
                        ],
                      },
                    },
                  },
                  required: ['dayIndex', 'label', 'focus', 'durationMin', 'exercises'],
                },
              },
            },
            required: [
              'title',
              'goalTag',
              'level',
              'weeksCount',
              'coachSummary',
              'planAction',
              'adaptationNote',
              'days',
            ],
          },
        },
      });
    },
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed) || !Array.isArray(rawParsed.days) || rawParsed.days.length === 0) {
        return fail('AI did not return any workout days. Please try again.');
      }

      const ctx = computedContext!;
      const sanitizedDays = rawParsed.days.slice(0, ctx.daysPerWeek).map((rawDay, dIdx) => {
        const day = isPlainObject(rawDay) ? rawDay : {};
        const rawExercises = Array.isArray(day.exercises) ? day.exercises : [];
        const exercises = rawExercises.slice(0, 10).map((rawEx, eIdx) => {
          const ex = isPlainObject(rawEx) ? rawEx : {};
          const matched = matchCatalogExercise(
            typeof ex.exerciseId === 'string' ? ex.exerciseId : undefined,
            typeof ex.name === 'string' ? ex.name : undefined
          );
          return {
            ...(matched ? { exerciseId: matched.id } : {}),
            name: String(matched?.name || ex.name || `Exercise ${eIdx + 1}`).slice(0, 120),
            muscleGroup: String(matched?.muscleGroup || ex.muscleGroup || 'Full Body').slice(0, 40),
            sets: Math.max(1, Math.min(8, Math.round(Number(ex.sets) || 3))),
            reps: String(ex.reps || '10-12').slice(0, 24),
            restSec: Math.max(15, Math.min(300, Math.round(Number(ex.restSec) || 60))),
            ...(ex.notes ? { notes: String(ex.notes).slice(0, 180) } : {}),
            ...(matched?.clipId ? { videoSource: 'calotrix_3d' as const } : {}),
          };
        });

        return {
          dayIndex: dIdx,
          label: String(day.label || `Day ${dIdx + 1}`).slice(0, 60),
          focus: String(day.focus || 'Full body training').slice(0, 80),
          durationMin: Math.max(
            15,
            Math.min(150, Math.round(Number(day.durationMin) || ctx.workoutDurationMin))
          ),
          exercises,
        };
      });

      const rawTitle = String(
        rawParsed.title || `Week ${ctx.weekNumber} · ${ctx.daysPerWeek}-Day Plan`
      ).trim();
      const formattedTitle = /^Week\s+\d+/i.test(rawTitle)
        ? rawTitle
        : `Week ${ctx.weekNumber} · ${rawTitle}`;

      const planAction =
        ctx.checkMode === 'sunday_check' &&
        ctx.previousPlanTitle &&
        rawParsed.planAction === 'continue'
          ? ('continue' as const)
          : ('update' as const);

      return ok({
        isAiGenerated: true as const,
        disclaimer: 'AI-generated, not medical advice',
        isMinor: ctx.isMinor,
        weekNumber: ctx.weekNumber,
        planAction,
        adaptationNote: String(
          rawParsed.adaptationNote ||
            (ctx.hasProgressData
              ? `Updated Week ${ctx.weekNumber} based on your ${ctx.sessions14} recent workouts and logged progress.`
              : `Calibrated Week ${ctx.weekNumber} from your onboarding goal, ${ctx.daysPerWeek}×/wk schedule, and ${ctx.trainingPlace.toLowerCase()} style.`)
        ).slice(0, 400),
        title: formattedTitle.slice(0, 140),
        goalTag: String(
          rawParsed.goalTag || GOAL_LABELS[ctx.goal]?.split(' (')[0] || 'Fitness'
        ).slice(0, 60),
        level: String(rawParsed.level || ctx.derivedLevel).slice(0, 40),
        weeksCount: Math.max(1, Math.min(12, Math.round(Number(rawParsed.weeksCount) || 1))),
        coachSummary: String(
          rawParsed.coachSummary || 'Tailored to your CALOTHRIX onboarding goals and weekly progress.'
        ).slice(0, 600),
        days: sanitizedDays,
      });
    },
  });

  return {
    statusCode: 200,
    body: {
      ...result.data,
      usage: result.usage,
      limits: result.limits,
    },
  };
}
