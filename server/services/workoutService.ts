import { Type } from '@google/genai';
import { EXERCISE_LIBRARY_DATA } from '../../src/data/exercises.ts';
import {
  fail,
  isPlainObject,
  ok,
  validateGenerateWorkoutPlanRequest,
} from '../../src/shared/contracts/index.ts';
import type {
  EquipmentProfile,
  ExerciseDef,
  PlanExercise,
  WeeklyCheckIn,
  WorkoutExperienceLevel,
  WorkoutPlanDay,
  WorkoutPlanIntelligenceMeta,
  WorkoutSession,
} from '../../src/types/calotrix.ts';
import {
  analyzeWorkoutProgression,
  EQUIPMENT_PROFILE_LABELS,
  EXPERIENCE_PROGRAMMING_PROFILES,
  experienceModeToDisplayLabel,
  findCatalogMatchByNameOrId,
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
  isExerciseCompatibleWithEquipment,
  isExerciseSafeForInjuries,
  normalizeEquipmentProfile,
  normalizeExperienceMode,
} from '../../src/utils/workoutIntelligence.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildWorkoutPlanPrompt } from '../ai/prompts.ts';
import { decodeFirestoreFields, runFirestoreQueryRest, type FirestoreFields } from '../config/firebaseRest.ts';

export function matchCatalogExercise(rawId?: string, rawName?: string): ExerciseDef | null {
  return findCatalogMatchByNameOrId(rawId, rawName, EXERCISE_LIBRARY_DATA);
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

function buildExperienceProgrammingDirective(mode: WorkoutExperienceLevel): string {
  const prof = EXPERIENCE_PROGRAMMING_PROFILES[mode];
  return [
    `- Mode: ${prof.label} — ${prof.summary}`,
    `- Sets per exercise: ${prof.setsPerExerciseRange[0]}–${prof.setsPerExerciseRange[1]} working sets`,
    `- Rep bracket bias: ${prof.repRangeDefault} | Rest: ${prof.restSecRange[0]}–${prof.restSecRange[1]}s`,
    `- Target Effort: RPE ${prof.rpeRange[0]}–${prof.rpeRange[1]} (${prof.rirRange[0]}–${prof.rirRange[1]} RIR)`,
    `- Weekly sets per muscle group target: ${prof.weeklySetsPerMuscleRange[0]}–${prof.weeklySetsPerMuscleRange[1]} sets`,
    `- Max exercises per day: ${prof.maxExercisesPerDay} | Advanced movements allowed: ${prof.allowAdvancedExercises ? 'Yes' : 'NO (use Beginner/Intermediate foundational patterns only)'}`,
    `- Periodization & Progression: ${prof.periodizationModel}. ${prof.progressionStrategy}`,
    `- Recovery guidance: ${prof.recoveryGuidance}`,
  ].join('\n');
}

function inferNaturalLanguageConstraints(prompt?: string): {
  daysPerWeek?: number;
  durationMin?: number;
  equipmentProfile?: EquipmentProfile;
} {
  const txt = String(prompt || '').toLowerCase();
  if (!txt) return {};
  const dayMatch = txt.match(/\b([1-7])\s*[-\s]?\s*days?\b/);
  const durMatch = txt.match(/\b(\d{2,3})\s*[-\s]?\s*(?:min|minute|minutes)\b/);
  let eq: EquipmentProfile | undefined;
  if (txt.includes('bodyweight') || txt.includes('no equipment') || txt.includes('calisthenics')) {
    eq = 'home_bodyweight';
  } else if (txt.includes('dumbbell only') || txt.includes('dumbbells only') || txt.includes('home dumbbell')) {
    eq = 'home_dumbbells';
  }
  return {
    ...(dayMatch ? { daysPerWeek: Math.max(1, Math.min(7, Number(dayMatch[1]))) } : {}),
    ...(durMatch ? { durationMin: Math.max(20, Math.min(120, Number(durMatch[1]))) } : {}),
    ...(eq ? { equipmentProfile: eq } : {}),
  };
}

async function fetchRecentProgressDocs(uid: string, authHeader?: string): Promise<{
  sessions: WorkoutSession[];
  checkIns: WeeklyCheckIn[];
}> {
  if (!authHeader) return { sessions: [], checkIns: [] };
  try {
    const queryCollection = async (
      collectionId: string,
      limit: number
    ): Promise<Array<Record<string, unknown>>> => {
      const rows = await runFirestoreQueryRest(
        {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'userId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit,
        },
        authHeader
      );
      return rows
        .filter((r) => Boolean(r.document?.fields))
        .map((r): Record<string, unknown> => {
          const docName = r.document?.name || '';
          const id = docName.split('/').pop() || '';
          return {
            id,
            ...decodeFirestoreFields(r.document?.fields as FirestoreFields),
          };
        });
    };

    const [sessionRows, checkInRows] = await Promise.all([
      queryCollection('workoutSessions', 25).catch(() => []),
      queryCollection('weeklyCheckIns', 6).catch(() => []),
    ]);

    const sessions = sessionRows.filter(
      (s) => typeof s.sessionDate === 'string'
    ) as unknown as WorkoutSession[];
    const checkIns = checkInRows.filter(
      (c) => typeof c.weekNumber === 'number'
    ) as unknown as WeeklyCheckIn[];
    return { sessions, checkIns };
  } catch {
    return { sessions: [], checkIns: [] };
  }
}

export async function generateWeeklyWorkoutPlan(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateGenerateWorkoutPlanRequest(params.body);
  const input = reqVal.ok ? reqVal.data : {};

  const historyPromise = fetchRecentProgressDocs(params.uid, params.authHeader);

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
    experienceMode: WorkoutExperienceLevel;
    equipmentProfile: EquipmentProfile;
    availableEquipment?: string[];
    preferredStyle?: string;
    availableDays?: string[];
    musclePriorities?: string[];
    dislikedExercises?: string[];
    naturalLanguagePrompt?: string;
    injuries: string;
    deloadRecommendedByTelemetry: boolean;
    deloadTelemetryNote?: string;
    derivedLevel: string;
    isMinor: boolean;
  } | null = null;

  const recentHistory = await historyPromise;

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
      const profileRec = callerProfile as unknown as Record<string, unknown>;
      const goal = input.goal || callerProfile.goal || 'maintain';
      const progressRate = input.progressRate || callerProfile.progressRate || 'moderate';
      const activityLevel = input.activityLevel || callerProfile.activityLevel || 'moderately_active';
      const trainingType = input.trainingType || callerProfile.trainingType || 'strength';

      const nlHints = inferNaturalLanguageConstraints(input.naturalLanguagePrompt);
      const rawDays = Number(
        input.trainingDaysPerWeek ??
          nlHints.daysPerWeek ??
          (input.availableDays?.length ? input.availableDays.length : undefined) ??
          callerProfile.trainingDaysPerWeek ??
          4
      );
      const daysPerWeek = Math.max(
        1,
        Math.min(7, Math.round(Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 4))
      );
      const workoutDurationMin = Math.max(
        20,
        Math.min(
          120,
          Math.round(
            Number(
              input.workoutDurationMin ??
                nlHints.durationMin ??
                callerProfile.workoutDurationMin ??
                45
            )
          )
        )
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

      const age = callerProfile.birthYear ? new Date().getFullYear() - callerProfile.birthYear : null;
      const isMinor = age !== null && age < 18;

      const profileExpRaw =
        typeof profileRec.experienceLevel === 'string' ? profileRec.experienceLevel : undefined;
      const experienceMode: WorkoutExperienceLevel = isMinor
        ? 'beginner'
        : normalizeExperienceMode(input.experienceLevel || profileExpRaw, activityLevel);

      const profileEqRaw =
        typeof profileRec.equipmentProfile === 'string' ? profileRec.equipmentProfile : undefined;
      const equipmentProfile = normalizeEquipmentProfile(
        input.equipmentProfile || nlHints.equipmentProfile || profileEqRaw,
        trainingPlace
      );

      const availableDays =
        input.availableDays?.length
          ? input.availableDays
          : Array.isArray(profileRec.preferredWorkoutDays)
            ? (profileRec.preferredWorkoutDays as string[])
            : undefined;
      const musclePriorities =
        input.musclePriorities?.length
          ? input.musclePriorities
          : Array.isArray(profileRec.musclePriorities)
            ? (profileRec.musclePriorities as string[])
            : undefined;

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
          recentHistory.sessions.length > 0 ||
          exerciseHighlights.length > 0 ||
          checkIn ||
          weightDeltaProg !== null
      );

      // Deterministic progression telemetry from recent Firestore workout logs + recovery feedback
      const progressionAnalysis = analyzeWorkoutProgression({
        workoutSessions: recentHistory.sessions,
        weeklyCheckIns: recentHistory.checkIns,
        experienceMode,
        equipmentProfile,
        injuries,
        recoveryFeedback: input.recoveryFeedback,
      });

      const telemetryParts: string[] = [];
      if (progressionAnalysis.prHistory.length > 0) {
        telemetryParts.push(
          `Top PRs: ${progressionAnalysis.prHistory
            .slice(0, 3)
            .map((pr) => `${pr.exerciseName} ${pr.bestWeightKg}kg×${pr.bestReps}`)
            .join(', ')}`
        );
      }
      if (progressionAnalysis.plateaus.length > 0) {
        telemetryParts.push(
          `Plateaus: ${progressionAnalysis.plateaus.map((p) => p.exerciseName).join(', ')}`
        );
      }
      if (progressionAnalysis.deloadStatus.recommended) {
        telemetryParts.push(`DELOAD ADVISED: ${progressionAnalysis.deloadStatus.reason}`);
      }

      const recoveryFeedbackParts: string[] = [];
      if (input.recoveryFeedback?.readiness) {
        recoveryFeedbackParts.push(`Readiness: ${input.recoveryFeedback.readiness}`);
      }
      if (input.recoveryFeedback?.sorenessLevel !== undefined) {
        recoveryFeedbackParts.push(`Soreness: ${input.recoveryFeedback.sorenessLevel}/10`);
      }
      if (input.recoveryFeedback?.sleepQuality) {
        recoveryFeedbackParts.push(`Sleep: ${input.recoveryFeedback.sleepQuality}`);
      }
      if (input.recoveryFeedback?.note) {
        recoveryFeedbackParts.push(input.recoveryFeedback.note);
      }

      const derivedLevel = experienceModeToDisplayLabel(experienceMode);

      const dislikedSet = new Set(
        (input.dislikedExercises || []).map((s) => s.trim().toLowerCase()).filter(Boolean)
      );
      const eligibleCatalog = EXERCISE_LIBRARY_DATA.filter((ex) => {
        if (dislikedSet.has(ex.name.toLowerCase())) return false;
        if (experienceMode === 'beginner' && ex.difficulty === 'Advanced') return false;
        if (!isExerciseCompatibleWithEquipment(ex, equipmentProfile, input.availableEquipment)) {
          return false;
        }
        if (!isExerciseSafeForInjuries(ex, injuries)) return false;
        return true;
      });
      const promptCatalog =
        eligibleCatalog.length >= 12 ? eligibleCatalog : EXERCISE_LIBRARY_DATA;
      const catalogIndex = promptCatalog
        .map(
          (ex) =>
            `${ex.id}|${ex.name}|${ex.category || ex.muscleGroup}|${ex.primaryMuscle || ex.targetMuscles[0] || ex.muscleGroup}|${ex.movementPattern || ''}|${ex.equipment}|${ex.difficulty}${ex.clipId ? '|3D' : ''}`
        )
        .join('\n');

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
        experienceMode,
        equipmentProfile,
        availableEquipment: input.availableEquipment,
        preferredStyle: input.preferredStyle,
        availableDays,
        musclePriorities,
        dislikedExercises: input.dislikedExercises,
        naturalLanguagePrompt: input.naturalLanguagePrompt,
        injuries,
        deloadRecommendedByTelemetry: progressionAnalysis.deloadStatus.recommended,
        deloadTelemetryNote: progressionAnalysis.deloadStatus.recommended
          ? progressionAnalysis.deloadStatus.protocolSummary
          : undefined,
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
        experienceMode,
        experienceProgrammingDirective: buildExperienceProgrammingDirective(experienceMode),
        equipmentProfileLabel: EQUIPMENT_PROFILE_LABELS[equipmentProfile],
        availableEquipment: input.availableEquipment,
        preferredStyle: input.preferredStyle,
        availableDays,
        musclePriorities,
        preferredExercises: input.preferredExercises,
        dislikedExercises: input.dislikedExercises,
        recoveryFeedbackSummary: recoveryFeedbackParts.join(' · ') || undefined,
        naturalLanguagePrompt: input.naturalLanguagePrompt,
        progressionTelemetrySummary: telemetryParts.join(' | ') || undefined,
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
              periodizationModel: { type: Type.STRING },
              recoveryGuidance: { type: Type.STRING },
              deloadRecommended: { type: Type.BOOLEAN },
              deloadNote: { type: Type.STRING },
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
                    recoveryNote: { type: Type.STRING },
                    sessionRpeTarget: { type: Type.NUMBER },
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
                          rpeTarget: { type: Type.NUMBER },
                          rirTarget: { type: Type.NUMBER },
                          progressionRule: { type: Type.STRING },
                          tempo: { type: Type.STRING },
                          warmUpSets: { type: Type.STRING },
                          whySelected: { type: Type.STRING },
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
      const dislikedSet = new Set(
        (ctx.dislikedExercises || []).map((s) => s.trim().toLowerCase()).filter(Boolean)
      );

      const initialDays: WorkoutPlanDay[] = rawParsed.days.slice(0, ctx.daysPerWeek).map((rawDay, dIdx) => {
        const day = isPlainObject(rawDay) ? rawDay : {};
        const rawExercises = Array.isArray(day.exercises) ? day.exercises : [];
        const exercises: PlanExercise[] = rawExercises.slice(0, 10).map((rawEx, eIdx) => {
          const ex = isPlainObject(rawEx) ? rawEx : {};
          const matched = matchCatalogExercise(
            typeof ex.exerciseId === 'string' ? ex.exerciseId : undefined,
            typeof ex.name === 'string' ? ex.name : undefined
          );
          let resolvedEx: PlanExercise = {
            ...(matched ? { exerciseId: matched.id } : {}),
            name: String(matched?.name || ex.name || `Exercise ${eIdx + 1}`).slice(0, 120),
            muscleGroup: String(matched?.muscleGroup || ex.muscleGroup || 'Full Body').slice(0, 40),
            ...(matched?.category ? { category: matched.category } : {}),
            sets: Math.max(1, Math.min(8, Math.round(Number(ex.sets) || 3))),
            reps: String(ex.reps || '10-12').slice(0, 24),
            restSec: Math.max(15, Math.min(300, Math.round(Number(ex.restSec) || 60))),
            ...(typeof ex.rpeTarget === 'number' && Number.isFinite(ex.rpeTarget)
              ? { rpeTarget: Math.max(5, Math.min(10, Number(ex.rpeTarget.toFixed(1)))) }
              : {}),
            ...(typeof ex.rirTarget === 'number' && Number.isFinite(ex.rirTarget)
              ? { rirTarget: Math.max(0, Math.min(5, Math.round(ex.rirTarget))) }
              : {}),
            ...(typeof ex.progressionRule === 'string' && ex.progressionRule.trim()
              ? { progressionRule: String(ex.progressionRule).slice(0, 180) }
              : {}),
            ...(typeof ex.tempo === 'string' && ex.tempo.trim()
              ? { tempo: String(ex.tempo).slice(0, 24) }
              : {}),
            ...(typeof ex.warmUpSets === 'string' && ex.warmUpSets.trim()
              ? { warmUpSets: String(ex.warmUpSets).slice(0, 60) }
              : {}),
            ...(typeof ex.whySelected === 'string' && ex.whySelected.trim()
              ? { whySelected: String(ex.whySelected).slice(0, 220) }
              : {}),
            ...(ex.notes ? { notes: String(ex.notes).slice(0, 180) } : {}),
            ...(matched?.clipId ? { videoSource: 'calotrix_3d' as const } : {}),
          };

          if (dislikedSet.has(resolvedEx.name.toLowerCase())) {
            const replacement = findExerciseSubstitutions({
              targetExercise: resolvedEx,
              equipmentProfile: ctx.equipmentProfile,
              availableEquipment: ctx.availableEquipment,
              experienceMode: ctx.experienceMode,
              injuries: ctx.injuries,
              excludeNames: Array.from(dislikedSet),
              limit: 1,
            })[0];
            if (replacement) {
              resolvedEx = {
                ...resolvedEx,
                exerciseId: replacement.exercise.id,
                name: replacement.exercise.name,
                muscleGroup: replacement.exercise.muscleGroup,
                ...(replacement.exercise.category ? { category: replacement.exercise.category } : {}),
                movementPattern: replacement.movementPattern,
                whySelected: `Selected alternative (${replacement.reason}) matching your ${ctx.experienceMode} plan.`,
                ...(replacement.exercise.clipId ? { videoSource: 'calotrix_3d' as const } : {}),
              };
            }
          }
          return resolvedEx;
        });

        const preferredDayPrefix = ctx.availableDays?.[dIdx];
        const rawLabel = String(day.label || `Day ${dIdx + 1}`).slice(0, 60);
        const label =
          preferredDayPrefix && !rawLabel.toLowerCase().startsWith(preferredDayPrefix.toLowerCase())
            ? `${preferredDayPrefix} · ${rawLabel}`.slice(0, 60)
            : rawLabel;

        return {
          dayIndex: dIdx,
          label,
          focus: String(day.focus || 'Full body training').slice(0, 80),
          durationMin: Math.max(
            15,
            Math.min(150, Math.round(Number(day.durationMin) || ctx.workoutDurationMin))
          ),
          ...(typeof day.recoveryNote === 'string' && day.recoveryNote.trim()
            ? { recoveryNote: String(day.recoveryNote).slice(0, 200) }
            : {}),
          ...(typeof day.sessionRpeTarget === 'number' && Number.isFinite(day.sessionRpeTarget)
            ? { sessionRpeTarget: Math.max(5, Math.min(10, Number(day.sessionRpeTarget.toFixed(1)))) }
            : {}),
          exercises,
        };
      });

      const hardened = hardenAndValidateWorkoutPlan({
        days: initialDays,
        experienceMode: ctx.experienceMode,
        equipmentProfile: ctx.equipmentProfile,
        availableEquipment: ctx.availableEquipment,
        injuries: ctx.injuries,
        targetDaysPerWeek: ctx.daysPerWeek,
        targetDurationMin: ctx.workoutDurationMin,
        goal: ctx.goal,
        musclePriorities: ctx.musclePriorities,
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

      const progProfile = EXPERIENCE_PROGRAMMING_PROFILES[ctx.experienceMode];
      const coachSummary = String(
        rawParsed.coachSummary || 'Tailored to your CALOTHRIX goals, experience mode, and weekly progress.'
      ).slice(0, 600);
      const adaptationNote = String(
        rawParsed.adaptationNote ||
          (ctx.hasProgressData
            ? `Updated Week ${ctx.weekNumber} based on your ${ctx.sessions14} recent workouts and recovery trends.`
            : `Calibrated Week ${ctx.weekNumber} for ${progProfile.label} mode with ${EQUIPMENT_PROFILE_LABELS[ctx.equipmentProfile]} equipment.`)
      ).slice(0, 400);

      const deloadRecommended =
        typeof rawParsed.deloadRecommended === 'boolean'
          ? rawParsed.deloadRecommended || ctx.deloadRecommendedByTelemetry
          : ctx.deloadRecommendedByTelemetry;

      const intelligenceMeta: WorkoutPlanIntelligenceMeta = {
        experienceMode: ctx.experienceMode,
        equipmentProfile: ctx.equipmentProfile,
        ...(ctx.preferredStyle ? { preferredStyle: ctx.preferredStyle.slice(0, 60) } : {}),
        periodizationModel: String(
          rawParsed.periodizationModel || progProfile.periodizationModel
        ).slice(0, 140),
        coachSummary: coachSummary.slice(0, 500),
        adaptationNote,
        recoveryGuidance: String(
          rawParsed.recoveryGuidance || progProfile.recoveryGuidance
        ).slice(0, 300),
        deloadRecommended,
        ...((rawParsed.deloadNote || ctx.deloadTelemetryNote)
          ? {
              deloadNote: String(rawParsed.deloadNote || ctx.deloadTelemetryNote).slice(0, 260),
            }
          : {}),
        ...(ctx.naturalLanguagePrompt
          ? { naturalLanguagePrompt: ctx.naturalLanguagePrompt.slice(0, 400) }
          : {}),
        ...(ctx.availableDays?.length ? { availableDays: ctx.availableDays.slice(0, 7) } : {}),
        ...(ctx.musclePriorities?.length ? { musclePriorities: ctx.musclePriorities.slice(0, 8) } : {}),
        qualityReport: hardened.qualityReport,
      };

      return ok({
        isAiGenerated: true as const,
        disclaimer: 'AI-generated, not medical advice',
        isMinor: ctx.isMinor,
        weekNumber: ctx.weekNumber,
        planAction,
        adaptationNote,
        title: formattedTitle.slice(0, 140),
        goalTag: String(
          rawParsed.goalTag || GOAL_LABELS[ctx.goal]?.split(' (')[0] || 'Fitness'
        ).slice(0, 60),
        level: experienceModeToDisplayLabel(ctx.experienceMode),
        weeksCount: Math.max(1, Math.min(12, Math.round(Number(rawParsed.weeksCount) || 1))),
        coachSummary,
        days: hardened.days,
        intelligenceMeta,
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
