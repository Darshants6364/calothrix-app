import { Type } from '@google/genai';
import { VERIFIED_INDIAN_FOODS } from '../../src/data/catalog.ts';
import { EXERCISE_LIBRARY_DATA } from '../../src/data/exercises.ts';
import {
  fail,
  isPlainObject,
  ok,
  validateTrainerBulkPlanRequest,
  validateTrainerCopilotRequest,
  type TrainerCopilotRequestContract,
} from '../../src/shared/contracts/index.ts';
import {
  SAFETY_CALORIE_FLOORS,
  type ChatThread,
  type DailyAdherence,
  type DietMealSlotItem,
  type DietPlan,
  type DietPlanDay,
  type MealLog,
  type PlanExercise,
  type ProgressLog,
  type TrainerClientIntelligenceReport,
  type TrainerCopilotDraft,
  type TrainerCopilotIntent,
  type TrainerLink,
  type WeeklyCheckIn,
  type WorkoutPlan,
  type WorkoutPlanDay,
  type WorkoutSession,
} from '../../src/types/calotrix.ts';
import {
  adjustDietPlanMacrosDeterministic,
  adjustWorkoutWeeklyVolumeDeterministic,
  attach3dExerciseDemosToDays,
  buildCopilotExerciseSubstitutionPayload,
  buildDeterministicClientDietPlanFallback,
  buildDeterministicClientWorkoutPlanFallback,
  buildDietMealAlternativesDeterministic,
  buildRosterAttentionSummary,
  buildWeeklyClientReportFromIntelligence,
  compareTwoWorkoutPlans,
  createCopilotId,
  deriveClientPersonalizationProfile,
  inferTrainerCopilotIntent,
  recalculateDietDayTotals,
  replaceIngredientInDietDraftDeterministic,
} from '../../src/utils/trainerCopilot.ts';
import { buildTrainerClientIntelligence } from '../../src/utils/trainerIntelligence.ts';
import { hardenAndValidateWorkoutPlan } from '../../src/utils/workoutIntelligence.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildTrainerCopilotPrompt } from '../ai/prompts.ts';
import {
  decodeFirestoreFields,
  fetchFirestoreDocRest,
  runFirestoreQueryRest,
  type FirestoreFields,
} from '../config/firebaseRest.ts';
import { verifyTrainerClientRelationship } from './authPermissionsService.ts';
import { hardenAndValidateDietPlan } from './nutritionService.ts';
import { formatTrainerIntelligencePromptInputs } from './trainerCoachingService.ts';

function todayIsoUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function docNameToId(name?: string): string {
  if (!name) return '';
  const idx = name.lastIndexOf('/');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function queryFieldEq(fieldPath: string, value: string | boolean) {
  return {
    fieldFilter: {
      field: { fieldPath },
      op: 'EQUAL',
      value: typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value },
    },
  };
}

async function queryCopilotScopedDocs<T>(params: {
  collectionId: string;
  filters: Array<Record<string, unknown>>;
  limit?: number;
  authHeader: string;
}): Promise<T[]> {
  try {
    const rows = await runFirestoreQueryRest(
      {
        from: [{ collectionId: params.collectionId }],
        where:
          params.filters.length === 1
            ? params.filters[0]
            : { compositeFilter: { op: 'AND', filters: params.filters } },
        limit: params.limit || 160,
      },
      params.authHeader
    );
    return rows
      .filter((r) => Boolean(r.document?.fields))
      .map((r) => ({
        id: docNameToId(r.document?.name),
        ...decodeFirestoreFields(r.document?.fields as FirestoreFields),
      })) as T[];
  } catch {
    return [];
  }
}

export interface TrainerCopilotServiceDeps {
  verifyAccess?: typeof verifyTrainerClientRelationship;
  fetchDoc?: typeof fetchFirestoreDocRest;
  queryDocs?: typeof queryCopilotScopedDocs;
  executeAi?: typeof executeStructuredAiTask;
}

interface AuthorizedClientContextBundle {
  link: TrainerLink;
  report: TrainerClientIntelligenceReport;
  meals: MealLog[];
  workouts: WorkoutSession[];
  progressLogs: ProgressLog[];
  checkIns: WeeklyCheckIn[];
  adherence: DailyAdherence[];
  workoutPlans: WorkoutPlan[];
  dietPlans: DietPlan[];
  chatThreads: ChatThread[];
  activeWorkout: WorkoutPlan | null;
  activeDiet: DietPlan | null;
  sharedScopesUsed: string[];
}

async function loadAuthorizedClientContext(params: {
  trainerUid: string;
  clientId: string;
  linkId: string;
  sharing: { shareFood: boolean; shareWorkouts: boolean; shareWeight: boolean; sharePhotos: boolean };
  authHeader: string;
  todayIso: string;
  fetchDoc: typeof fetchFirestoreDocRest;
  queryDocs: typeof queryCopilotScopedDocs;
}): Promise<AuthorizedClientContextBundle> {
  const linkDoc = await params.fetchDoc('trainerLinks', params.linkId, params.authHeader).catch(() => ({
    exists: false,
    fields: {} as FirestoreFields,
  }));
  const linkDecoded = linkDoc.exists ? decodeFirestoreFields(linkDoc.fields) : {};
  const link: TrainerLink = {
    id: params.linkId,
    trainerId: params.trainerUid,
    trainerName: String(linkDecoded.trainerName || 'Trainer'),
    clientId: params.clientId,
    clientName: String(linkDecoded.clientName || 'Client'),
    clientGoal: typeof linkDecoded.clientGoal === 'string' ? linkDecoded.clientGoal : 'General fitness',
    status: 'active',
    shareFood: params.sharing.shareFood,
    shareWorkouts: params.sharing.shareWorkouts,
    shareWeight: params.sharing.shareWeight,
    sharePhotos: params.sharing.sharePhotos,
    dismissedAlerts: Array.isArray(linkDecoded.dismissedAlerts)
      ? (linkDecoded.dismissedAlerts as string[])
      : [],
  };

  // PRIVACY INVARIANT: private `trainerNotes` are NEVER queried or added to Copilot context.
  // Each client collection is strictly gated by its individual sharing flag.
  const [meals, workouts, progressLogs, checkIns, adherence, workoutPlans, dietPlans, chatThreads] =
    await Promise.all([
      link.shareFood
        ? params.queryDocs<MealLog>({
            collectionId: 'mealLogs',
            filters: [
              queryFieldEq('userId', params.clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 160,
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      link.shareWorkouts
        ? params.queryDocs<WorkoutSession>({
            collectionId: 'workoutSessions',
            filters: [
              queryFieldEq('userId', params.clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 80,
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      link.shareWeight
        ? params.queryDocs<ProgressLog>({
            collectionId: 'progressLogs',
            filters: [
              queryFieldEq('userId', params.clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 80,
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      link.shareWeight || link.sharePhotos
        ? params.queryDocs<WeeklyCheckIn>({
            collectionId: 'weeklyCheckIns',
            filters: [
              queryFieldEq('userId', params.clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 16,
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      link.shareFood || link.shareWorkouts
        ? params.queryDocs<DailyAdherence>({
            collectionId: 'dailyAdherence',
            filters: [
              queryFieldEq('userId', params.clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 60,
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      params.queryDocs<WorkoutPlan>({
        collectionId: 'workoutPlans',
        filters: [
          queryFieldEq('trainerId', params.trainerUid),
          queryFieldEq('clientId', params.clientId),
        ],
        limit: 12,
        authHeader: params.authHeader,
      }),
      params.queryDocs<DietPlan>({
        collectionId: 'dietPlans',
        filters: [
          queryFieldEq('trainerId', params.trainerUid),
          queryFieldEq('clientId', params.clientId),
        ],
        limit: 12,
        authHeader: params.authHeader,
      }),
      params.queryDocs<ChatThread>({
        collectionId: 'chatThreads',
        filters: [
          queryFieldEq('trainerId', params.trainerUid),
          queryFieldEq('clientId', params.clientId),
        ],
        limit: 2,
        authHeader: params.authHeader,
      }),
    ]);

  const report = buildTrainerClientIntelligence({
    link,
    meals,
    workouts,
    progressLogs,
    checkIns,
    adherence,
    workoutPlans,
    dietPlans,
    chatThreads,
    todayIso: params.todayIso,
  });

  const activeWorkout =
    workoutPlans.find((w) => !w.isTemplate && w.status === 'active') || workoutPlans[0] || null;
  const activeDiet =
    dietPlans.find((d) => !d.isTemplate && d.status === 'active') || dietPlans[0] || null;
  const sharedScopesUsed = [
    link.shareFood && 'food',
    link.shareWorkouts && 'workouts',
    link.shareWeight && 'weight',
    link.sharePhotos && 'photos',
  ].filter(Boolean) as string[];

  return {
    link,
    report,
    meals,
    workouts,
    progressLogs,
    checkIns,
    adherence,
    workoutPlans,
    dietPlans,
    chatThreads,
    activeWorkout,
    activeDiet,
    sharedScopesUsed,
  };
}

function summarizeSelectedClientBlock(bundle: AuthorizedClientContextBundle): string {
  const formatted = formatTrainerIntelligencePromptInputs(bundle.report, bundle.chatThreads[0] || null);
  return [
    `Client: ${bundle.link.clientName} (Goal: ${bundle.link.clientGoal || 'General fitness'})`,
    `Shared Scopes Enabled: ${bundle.sharedScopesUsed.join(', ') || 'None (Respect hidden scopes!)'}`,
    `Hidden / Unshared Scopes (DO NOT ACCESS OR FABRICATE): ${bundle.report.hiddenScopes.join(', ') || 'None'}`,
    formatted.deterministicSummaryBlock,
    formatted.comparisonsBlock,
    formatted.recentChatSnippet ? `Chat Status: ${formatted.recentChatSnippet}` : '',
    `Active Workout Plan: ${bundle.activeWorkout ? `${bundle.activeWorkout.title} (${bundle.activeWorkout.days.length} days, ${bundle.activeWorkout.weeksCount} weeks)` : 'None assigned'}`,
    `Active Diet Plan: ${bundle.activeDiet ? `${bundle.activeDiet.title} (${bundle.activeDiet.targetKcal} kcal, P ${bundle.activeDiet.targetProtein || 0}g)` : 'None assigned'}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildCatalogHintsForCopilot(isWorkout: boolean): string {
  if (isWorkout) {
    return EXERCISE_LIBRARY_DATA.slice(0, 65)
      .map(
        (ex) =>
          `${ex.id}|${ex.name}|${ex.category || ex.muscleGroup}|${ex.movementPattern || ''}|${ex.equipment}|${ex.difficulty}${ex.clipId ? '|3D' : ''}`
      )
      .join('\n');
  }
  return VERIFIED_INDIAN_FOODS.slice(0, 45)
    .map(
      (f) =>
        `${f.id}|${f.name}|${f.servingLabel}|${f.calories}kcal|P${f.protein}g|C${f.carbs}g|F${f.fat}g`
    )
    .join('\n');
}

export async function runTrainerCopilotTask(params: {
  trainerUid: string;
  authHeader?: string;
  body: unknown;
  deps?: TrainerCopilotServiceDeps;
}) {
  if (!params.authHeader) {
    return { statusCode: 401, body: { error: 'Authentication required.' } };
  }
  const authHeader: string = params.authHeader;

  const reqVal = validateTrainerCopilotRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }
  const input: TrainerCopilotRequestContract = reqVal.data;

  const verifyAccess = params.deps?.verifyAccess || verifyTrainerClientRelationship;
  const fetchDoc = params.deps?.fetchDoc || fetchFirestoreDocRest;
  const queryDocs = params.deps?.queryDocs || queryCopilotScopedDocs;
  const executeAi: typeof executeStructuredAiTask = params.deps?.executeAi || executeStructuredAiTask;
  const todayIso = input.localDate || todayIsoUtc();

  const intent: TrainerCopilotIntent = inferTrainerCopilotIntent({
    prompt: input.prompt,
    explicitIntent: input.intent,
    hasClientSelected: Boolean(input.clientId),
    screenContext: input.screenContext,
  });

  // Load trainer display name (safe public/self profile fields)
  const trainerDoc = await fetchDoc('users', params.trainerUid, authHeader).catch(() => ({
    exists: false,
    fields: {} as FirestoreFields,
  }));
  const trainerProfile = trainerDoc.exists ? decodeFirestoreFields(trainerDoc.fields) : {};
  const trainerName = String(trainerProfile.displayName || 'Coach');

  // Strict authorization gate when clientId is supplied
  let clientBundle: AuthorizedClientContextBundle | null = null;
  if (input.clientId) {
    const access = await verifyAccess({
      trainerId: params.trainerUid,
      clientId: input.clientId,
      authHeader,
    });
    if (!access.allowed || !access.linkId || !access.sharing) {
      return {
        statusCode: 403,
        body: {
          error: 'Active trainer-client relationship is required.',
          reason: access.reason || 'not_linked',
        },
      };
    }
    clientBundle = await loadAuthorizedClientContext({
      trainerUid: params.trainerUid,
      clientId: input.clientId,
      linkId: access.linkId,
      sharing: access.sharing,
      authHeader,
      todayIso,
      fetchDoc,
      queryDocs,
    });
  }

  const disclaimer =
    'AI Copilot draft only (private trainer notes excluded) — review, edit, and approve before assigning or sending.';
  const nowIso = new Date().toISOString();

  // 1. Roster Analysis across active linked clients
  if (intent === 'roster_analysis') {
    const links = await queryDocs<TrainerLink>({
      collectionId: 'trainerLinks',
      filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('status', 'active')],
      limit: 25,
      authHeader,
    });

    const bundles = await Promise.all(
      links.slice(0, 12).map(async (lnk) => {
        const access = await verifyAccess({
          trainerId: params.trainerUid,
          clientId: lnk.clientId,
          authHeader,
        });
        if (!access.allowed || !access.linkId || !access.sharing) return null;
        return loadAuthorizedClientContext({
          trainerUid: params.trainerUid,
          clientId: lnk.clientId,
          linkId: access.linkId,
          sharing: access.sharing,
          authHeader,
          todayIso,
          fetchDoc,
          queryDocs,
        });
      })
    );
    const validBundles = bundles.filter((b): b is AuthorizedClientContextBundle => Boolean(b));
    const deterministic = buildRosterAttentionSummary({
      clients: validBundles.map((b) => ({ link: b.link, report: b.report })),
    });

    const promptObj = buildTrainerCopilotPrompt({
      trainerName,
      screenContext: input.screenContext,
      intent,
      instruction: input.prompt,
      rosterSummaryBlock: deterministic.reply,
    });

    try {
      const aiRes = await executeAi({
        task: 'trainer_copilot',
        uid: params.trainerUid,
        trainerId: params.trainerUid,
        authHeader: params.authHeader,
        promptVersion: promptObj.promptVersion,
        enforceWeeklyQuota: false,
        rateLimit: {
          bucketPrefix: 'trainer_copilot',
          maxRequests: 30,
          windowMs: 60_000,
          limitMessage: (sec) => `Please wait ${sec}s before sending another Copilot request.`,
        },
        fallbackErrorMessage: 'Copilot could not summarize your roster right now.',
        buildRequest: ({ ai, modelName }) =>
          ai.models.generateContent({
            model: modelName,
            contents: promptObj.text,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.25,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reply: { type: Type.STRING },
                  suggestedFollowUps: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['reply', 'suggestedFollowUps'],
              },
            },
          }),
        validateAndTransform: (raw) => {
          if (!isPlainObject(raw) || typeof raw.reply !== 'string' || !raw.reply.trim()) {
            return fail('Missing roster reply');
          }
          return ok({
            reply: raw.reply.trim().slice(0, 4000),
            suggestedFollowUps: Array.isArray(raw.suggestedFollowUps)
              ? raw.suggestedFollowUps.map(String).slice(0, 4)
              : [],
          });
        },
      });

      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: aiRes.data.reply,
          knownFactsUsed: deterministic.knownFactsUsed,
          suggestedFollowUps:
            aiRes.data.suggestedFollowUps.length > 0
              ? aiRes.data.suggestedFollowUps
              : ['Open client with highest attention priority', 'Generate bulk check-in drafts'],
          draft: null,
          usage: aiRes.usage,
        },
      };
    } catch {
      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: deterministic.reply,
          knownFactsUsed: deterministic.knownFactsUsed,
          suggestedFollowUps: ['Analyze top attention client', 'Prepare weekly reports'],
          draft: null,
        },
      };
    }
  }

  // 2. Compare two workout plans deterministically + explain
  if (intent === 'compare_workout_plans') {
    const planA = input.comparePlanA?.days?.length
      ? { title: input.comparePlanA.title || 'Current Plan', days: input.comparePlanA.days }
      : input.currentWorkoutDraft?.days?.length
        ? { title: input.currentWorkoutDraft.title || 'Draft Plan', days: input.currentWorkoutDraft.days }
        : clientBundle?.activeWorkout
          ? { title: clientBundle.activeWorkout.title, days: clientBundle.activeWorkout.days }
          : null;

    const secondFromHistory = clientBundle?.workoutPlans.find((p) => p.id !== clientBundle?.activeWorkout?.id);
    const planB = input.comparePlanB?.days?.length
      ? { title: input.comparePlanB.title || 'Comparison Plan', days: input.comparePlanB.days }
      : secondFromHistory
        ? { title: secondFromHistory.title, days: secondFromHistory.days }
        : planA
          ? {
              title: `${planA.title} · Higher Volume Variant`,
              days: adjustWorkoutWeeklyVolumeDeterministic({ days: planA.days, deltaPct: 20 }).days,
            }
          : null;

    if (!planA || !planB) {
      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: 'Select a client with an active/previous workout plan or open a plan in Workout Builder to compare two plans.',
          knownFactsUsed: [],
          suggestedFollowUps: ['Create a 4-day workout plan'],
          draft: null,
        },
      };
    }

    const comparison = compareTwoWorkoutPlans({ planA, planB });
    const draft: TrainerCopilotDraft = {
      id: createCopilotId('cmp'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'plan_comparison',
      title: `Plan Comparison: ${comparison.planATitle} vs ${comparison.planBTitle}`,
      summary: comparison.summary,
      rationale: comparison.recommendations.join(' '),
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: comparison,
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: `${comparison.summary}\n• ${comparison.recommendations.join('\n• ')}`,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: [comparison.daysCompare],
        suggestedFollowUps: ['Apply recommended volume tweak', 'Draft exercise substitutions'],
        draft,
      },
    };
  }

  // 3. Exercise Substitution Draft (with 3D catalog demos)
  if (intent === 'exercise_substitution') {
    const dayIdx = input.sectionTarget?.dayIndex ?? 0;
    const sourceDays = input.currentWorkoutDraft?.days || clientBundle?.activeWorkout?.days || [];
    const targetName =
      input.sectionTarget?.exerciseName ||
      input.modificationParams?.replaceFrom ||
      sourceDays[dayIdx]?.exercises?.[0]?.name ||
      'Bench press (barbell)';

    const pers = clientBundle
      ? deriveClientPersonalizationProfile({
          link: clientBundle.link,
          report: clientBundle.report,
          activeWorkoutPlan: clientBundle.activeWorkout,
          sharedWorkouts: clientBundle.workouts,
        })
      : null;

    const subPayload = buildCopilotExerciseSubstitutionPayload({
      targetExerciseName: targetName,
      dayIndex: dayIdx,
      equipmentProfile:
        (input.modificationParams?.equipmentProfile as 'full_gym' | undefined) || pers?.equipmentProfile,
      experienceMode: pers?.experienceMode,
      reason: `Coached substitution requested: "${input.prompt.slice(0, 120)}"`,
    });

    const draft: TrainerCopilotDraft = {
      id: createCopilotId('sub'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'exercise_substitution',
      title: `Replace ${subPayload.targetExerciseName}`,
      summary: `Found ${subPayload.alternatives.length} biomechanically matched catalog alternatives with 3D form guides.`,
      rationale: subPayload.reason,
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: subPayload,
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: `Prepared ${subPayload.alternatives.length} replacement options for "${subPayload.targetExerciseName}" (${subPayload.alternatives.map((a) => a.name).join(', ')}). Choose one in the draft preview before applying.`,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: [`Target exercise: ${subPayload.targetExerciseName}`],
        suggestedFollowUps: ['Adjust weekly volume', 'Create updated workout split'],
        draft,
      },
    };
  }

  // 4. Deterministic Diet Adjustments (Macro adjust / Ingredient replace / Meal alternatives)
  if (
    intent === 'diet_macro_adjust' ||
    intent === 'diet_ingredient_replace' ||
    intent === 'diet_meal_alternatives'
  ) {
    const baseDays: DietPlanDay[] =
      input.currentDietDraft?.days?.length
        ? input.currentDietDraft.days
        : clientBundle?.activeDiet?.days?.length
          ? clientBundle.activeDiet.days
          : clientBundle
            ? buildDeterministicClientDietPlanFallback({
                profile: deriveClientPersonalizationProfile({
                  link: clientBundle.link,
                  report: clientBundle.report,
                  activeDietPlan: clientBundle.activeDiet,
                  sharedMeals: clientBundle.meals,
                }),
              })
            : [
                {
                  dayIndex: 0,
                  label: 'Day 1',
                  meals: [
                    {
                      slot: 'breakfast',
                      slotLabel: 'Breakfast',
                      timeLabel: '8:30 am',
                      summary: 'Moong Dal Chilla + Mint Chutney',
                      calories: 380,
                      protein: 22,
                      carbs: 48,
                      fat: 10,
                    },
                  ],
                },
              ];

    const currTargets = {
      targetKcal: input.currentDietDraft?.targetKcal || clientBundle?.activeDiet?.targetKcal || 1900,
      targetProtein: input.currentDietDraft?.targetProtein || clientBundle?.activeDiet?.targetProtein || 140,
      targetCarbs: input.currentDietDraft?.targetCarbs || clientBundle?.activeDiet?.targetCarbs || 200,
      targetFat: input.currentDietDraft?.targetFat || clientBundle?.activeDiet?.targetFat || 60,
      targetFiberG: input.currentDietDraft?.targetFiberG || clientBundle?.activeDiet?.targetFiberG || 28,
    };

    if (intent === 'diet_meal_alternatives') {
      const dIdx = Math.max(0, Math.min(baseDays.length - 1, input.sectionTarget?.dayIndex ?? 0));
      const meals = baseDays[dIdx]?.meals || [];
      const mIdx = Math.max(0, Math.min(Math.max(0, meals.length - 1), input.sectionTarget?.mealIndex ?? 0));
      const targetMeal = meals[mIdx];
      if (!targetMeal) {
        return { statusCode: 400, body: { error: 'No meal found to generate alternatives for.' } };
      }
      const altPayload = buildDietMealAlternativesDeterministic({
        dayIndex: dIdx,
        mealIndex: mIdx,
        meal: targetMeal,
        preferences: {
          dietType: clientBundle?.activeDiet?.isVegetarian ? 'vegetarian' : input.modificationParams?.dietType,
        },
      });
      const draft: TrainerCopilotDraft = {
        id: createCopilotId('malt'),
        trainerId: params.trainerUid,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        draftType: 'diet_alternatives',
        title: `Alternatives for ${targetMeal.slotLabel || targetMeal.slot}`,
        summary: `Verified Indian catalog alternatives matching ~${targetMeal.calories} kcal & ${targetMeal.protein}g protein.`,
        rationale: 'Macro-matched verified catalog replacements.',
        requiresApproval: true,
        status: 'pending',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        payload: altPayload,
      };
      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: `Generated ${altPayload.alternatives.length} verified meal alternatives for "${targetMeal.summary}".`,
          ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
          knownFactsUsed: [`Target meal: ${targetMeal.summary} (${targetMeal.calories} kcal)`],
          suggestedFollowUps: ['Adjust daily macros', 'Regenerate entire day menu'],
          draft,
        },
      };
    }

    if (intent === 'diet_ingredient_replace') {
      const dIdx = input.sectionTarget?.dayIndex ?? 0;
      const fromText =
        input.modificationParams?.replaceFrom ||
        input.prompt.match(/replace\s+([a-z0-9\s]+?)\s+with/i)?.[1]?.trim() ||
        'paneer';
      const toText =
        input.modificationParams?.replaceTo ||
        input.prompt.match(/with\s+([a-z0-9\s]+)/i)?.[1]?.trim();

      const replaced = replaceIngredientInDietDraftDeterministic({
        days: baseDays,
        dayIndex: dIdx,
        mealIndex: input.sectionTarget?.mealIndex,
        replaceFrom: fromText,
        replaceTo: toText,
        preferences: {
          dietType: clientBundle?.activeDiet?.isVegetarian ? 'vegetarian' : input.modificationParams?.dietType,
        },
      });

      const dayTotals = recalculateDietDayTotals(replaced.days[0]);
      const draft: TrainerCopilotDraft = {
        id: createCopilotId('diet'),
        trainerId: params.trainerUid,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        draftType: 'diet_plan',
        title: input.currentDietDraft?.title || clientBundle?.activeDiet?.title || 'Updated Diet Plan Draft',
        summary: `Replaced "${fromText}" with "${replaced.replacementName}" (${dayTotals.calories} kcal · P ${dayTotals.protein}g).`,
        rationale: 'Ingredient replacement verified against catalog nutrition.',
        requiresApproval: true,
        status: 'pending',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        payload: {
          title: input.currentDietDraft?.title || clientBundle?.activeDiet?.title || 'Updated Diet Plan Draft',
          goal: clientBundle?.link.clientGoal || 'maintain',
          dietType: clientBundle?.activeDiet?.intelligenceMeta?.dietType || 'mixed',
          customizationLevel: 'advanced',
          targetKcal: currTargets.targetKcal,
          targetProtein: currTargets.targetProtein,
          targetCarbs: currTargets.targetCarbs,
          targetFat: currTargets.targetFat,
          targetFiberG: currTargets.targetFiberG,
          isVegetarian: Boolean(input.currentDietDraft?.isVegetarian ?? clientBundle?.activeDiet?.isVegetarian),
          days: replaced.days,
          coachSummary: `Replaced "${fromText}" with "${replaced.replacementName}".`,
          deterministicNote: `Recalculated day total: ${dayTotals.calories} kcal, P ${dayTotals.protein}g / C ${dayTotals.carbs}g / F ${dayTotals.fat}g.`,
        },
      };

      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: `Updated draft by replacing "${fromText}" with "${replaced.replacementName}". Review and approve before assigning.`,
          ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
          knownFactsUsed: [`Modified ${replaced.replacedCount} meal slot(s)`],
          suggestedFollowUps: ['Adjust macros', 'Suggest meal alternatives'],
          draft,
        },
      };
    }

    // diet_macro_adjust
    const protMatch = input.prompt.match(/(\d{2,3})\s*g?\s*protein/i);
    const kcalMatch = input.prompt.match(/(\d{4})\s*kcal/i);
    const adjusted = adjustDietPlanMacrosDeterministic({
      days: baseDays,
      currentTargets: currTargets,
      nextTargets: {
        targetKcal: input.modificationParams?.targetKcal ?? (kcalMatch ? Number(kcalMatch[1]) : undefined),
        targetProtein:
          input.modificationParams?.targetProtein ??
          (protMatch ? Number(protMatch[1]) : currTargets.targetProtein + (input.prompt.toLowerCase().includes('higher protein') ? 25 : 0)),
        targetCarbs: input.modificationParams?.targetCarbs,
        targetFat: input.modificationParams?.targetFat,
      },
      calorieFloor: SAFETY_CALORIE_FLOORS.other,
    });

    const draft: TrainerCopilotDraft = {
      id: createCopilotId('diet'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'diet_plan',
      title: input.currentDietDraft?.title || clientBundle?.activeDiet?.title || 'Macro-Adjusted Diet Draft',
      summary: adjusted.summaryNote,
      rationale: 'Deterministic calorie & macro scaling with safety floor protection.',
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: {
        title: input.currentDietDraft?.title || clientBundle?.activeDiet?.title || 'Macro-Adjusted Diet Draft',
        goal: clientBundle?.link.clientGoal || 'maintain',
        dietType: clientBundle?.activeDiet?.intelligenceMeta?.dietType || 'mixed',
        customizationLevel: 'advanced',
        targetKcal: adjusted.targetKcal,
        targetProtein: adjusted.targetProtein,
        targetCarbs: adjusted.targetCarbs,
        targetFat: adjusted.targetFat,
        targetFiberG: adjusted.targetFiberG,
        isVegetarian: Boolean(input.currentDietDraft?.isVegetarian ?? clientBundle?.activeDiet?.isVegetarian),
        days: adjusted.days,
        coachSummary: adjusted.summaryNote,
        deterministicNote: adjusted.summaryNote,
      },
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: `${adjusted.summaryNote} Review the updated meal portions in the draft preview before approving.`,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: [`Target: ${adjusted.targetKcal} kcal / ${adjusted.targetProtein}g protein`],
        suggestedFollowUps: ['Suggest meal alternatives', 'Assign after reviewing'],
        draft,
      },
    };
  }

  // 5. Deterministic Workout Volume Adjustment
  if (intent === 'workout_volume_adjust') {
    const sourceDays: WorkoutPlanDay[] =
      input.currentWorkoutDraft?.days?.length
        ? input.currentWorkoutDraft.days
        : clientBundle?.activeWorkout?.days?.length
          ? clientBundle.activeWorkout.days
          : clientBundle
            ? buildDeterministicClientWorkoutPlanFallback({
                profile: deriveClientPersonalizationProfile({
                  link: clientBundle.link,
                  report: clientBundle.report,
                  activeWorkoutPlan: clientBundle.activeWorkout,
                  sharedWorkouts: clientBundle.workouts,
                }),
              })
            : [
                {
                  dayIndex: 0,
                  label: 'Day 1 · Full Body',
                  focus: 'Compound Strength',
                  durationMin: 45,
                  exercises: [
                    {
                      exerciseId: 'ex-bench-press',
                      name: 'Bench press (barbell)',
                      muscleGroup: 'Chest',
                      sets: 3,
                      reps: '8-10',
                      restSec: 90,
                      videoSource: 'calotrix_3d',
                    },
                  ],
                },
              ];

    const inferredDelta =
      input.modificationParams?.volumeDeltaPct ??
      (input.prompt.toLowerCase().includes('reduce') ||
      input.prompt.toLowerCase().includes('lower') ||
      input.prompt.toLowerCase().includes('deload')
        ? -25
        : 20);

    const adjusted = adjustWorkoutWeeklyVolumeDeterministic({
      days: attach3dExerciseDemosToDays(sourceDays).days,
      deltaPct: inferredDelta,
    });

    const draft: TrainerCopilotDraft = {
      id: createCopilotId('wrk'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'workout_plan',
      title: input.currentWorkoutDraft?.title || clientBundle?.activeWorkout?.title || 'Volume-Adjusted Plan Draft',
      summary: adjusted.summaryNote,
      rationale: 'Weekly working sets adjusted deterministically while preserving 3D exercise demos.',
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: {
        title: input.currentWorkoutDraft?.title || clientBundle?.activeWorkout?.title || 'Volume-Adjusted Plan Draft',
        goalTag: input.currentWorkoutDraft?.goalTag || clientBundle?.activeWorkout?.goalTag || 'Muscle gain',
        level: input.currentWorkoutDraft?.level || clientBundle?.activeWorkout?.level || 'Intermediate',
        weeksCount:
          input.modificationParams?.weeksCount ||
          input.currentWorkoutDraft?.weeksCount ||
          clientBundle?.activeWorkout?.weeksCount ||
          4,
        days: adjusted.days,
        coachSummary: adjusted.summaryNote,
        weeklyVolumeNote: adjusted.summaryNote,
        basedOnPlanId: clientBundle?.activeWorkout?.id,
      },
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: `${adjusted.summaryNote} Review day-by-day sets before approving.`,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: [`Weekly sets: ${adjusted.beforeTotalSets} → ${adjusted.afterTotalSets}`],
        suggestedFollowUps: ['Compare against previous plan', 'Suggest exercise substitutions'],
        draft,
      },
    };
  }

  // 6. Weekly Report Draft
  if (intent === 'weekly_report') {
    if (!clientBundle) {
      return {
        statusCode: 200,
        body: {
          isAiGenerated: true,
          advisoryOnly: true,
          privateNotesExcluded: true,
          disclaimer,
          intent,
          reply: 'Select a client first so I can prepare their shared-data weekly report.',
          knownFactsUsed: [],
          suggestedFollowUps: ['Analyze all my clients'],
          draft: null,
        },
      };
    }

    const reportPayload = buildWeeklyClientReportFromIntelligence({ report: clientBundle.report });
    const draft: TrainerCopilotDraft = {
      id: createCopilotId('rep'),
      trainerId: params.trainerUid,
      clientId: clientBundle.link.clientId,
      clientName: clientBundle.link.clientName,
      draftType: 'weekly_report',
      title: reportPayload.headline,
      summary: reportPayload.summary,
      rationale: 'Built exclusively from shared food, workout, weight, and check-in history.',
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: reportPayload,
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: `Prepared weekly report draft for ${clientBundle.link.clientName}. Review, edit any talking points, and approve before sharing.`,
        clientId: clientBundle.link.clientId,
        clientName: clientBundle.link.clientName,
        knownFactsUsed: [
          `Period: ${reportPayload.periodLabel}`,
          `Shared scopes: ${clientBundle.sharedScopesUsed.join(', ') || 'none'}`,
        ],
        ...(clientBundle.report.hiddenScopes.length > 0
          ? {
              hiddenScopesNotice: `Client disabled sharing for: ${clientBundle.report.hiddenScopes.join(', ')}.`,
            }
          : {}),
        suggestedFollowUps: ['Draft personalized client message', 'Adjust next week diet or workout'],
        draft,
      },
    };
  }

  // 7. AI-powered Tasks (Client Analysis, Assistant Chat, Client Message Draft, AI Diet Draft/Section Regen, AI Workout Draft/Section Regen)
  const isDietGeneration =
    intent === 'diet_plan' || intent === 'diet_section_regen' || intent === 'diet_meal_modify';
  const isWorkoutGeneration =
    intent === 'workout_plan' || intent === 'workout_section_regen' || intent === 'workout_modify';

  const pers = clientBundle
    ? deriveClientPersonalizationProfile({
        link: clientBundle.link,
        report: clientBundle.report,
        activeDietPlan: clientBundle.activeDiet,
        activeWorkoutPlan: clientBundle.activeWorkout,
        sharedMeals: clientBundle.meals,
        sharedWorkouts: clientBundle.workouts,
        instruction: input.prompt,
      })
    : null;

  const selectedClientBlock = clientBundle ? summarizeSelectedClientBlock(clientBundle) : undefined;
  const activePlansBlock = [
    input.currentDietDraft
      ? `Current Diet Builder Draft: ${input.currentDietDraft.title || 'Draft'} (${input.currentDietDraft.targetKcal || 1800} kcal, ${input.currentDietDraft.days?.length || 1} days)`
      : '',
    input.currentWorkoutDraft
      ? `Current Workout Builder Draft: ${input.currentWorkoutDraft.title || 'Draft'} (${input.currentWorkoutDraft.days?.length || 1} days, ${input.currentWorkoutDraft.weeksCount || 4} weeks)`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const promptObj = buildTrainerCopilotPrompt({
    trainerName,
    screenContext: input.screenContext,
    intent,
    instruction: input.prompt,
    selectedClientSummaryBlock: selectedClientBlock,
    activePlansBlock: activePlansBlock || undefined,
    catalogHintBlock:
      isDietGeneration || isWorkoutGeneration
        ? buildCatalogHintsForCopilot(isWorkoutGeneration)
        : undefined,
    historyBlock: input.history?.map((h) => `${h.role}: ${h.content}`).join('\n'),
  });

  if (isDietGeneration) {
    const targetKcal = input.modificationParams?.targetKcal || pers?.targetKcal || 1900;
    const targetProtein = input.modificationParams?.targetProtein || pers?.targetProtein || 140;
    const targetCarbs = input.modificationParams?.targetCarbs || pers?.targetCarbs || 200;
    const targetFat = input.modificationParams?.targetFat || pers?.targetFat || 60;
    const targetFiberG = input.modificationParams?.targetFiberG || pers?.targetFiberG || 28;
    const dietType = input.modificationParams?.dietType || pers?.dietType || 'mixed';
    const goal = input.modificationParams?.goal || pers?.goal || 'maintain';
    const mealsPerDay = input.modificationParams?.mealsPerDay || 4;

    let generatedDiet = null as ReturnType<typeof hardenAndValidateDietPlan> | null;
    let aiReply = '';
    try {
      const aiRes = await executeAi({
        task: 'trainer_copilot',
        uid: params.trainerUid,
        trainerId: params.trainerUid,
        ...(clientBundle?.link.clientId ? { targetUserId: clientBundle.link.clientId } : {}),
        authHeader: params.authHeader,
        promptVersion: promptObj.promptVersion,
        enforceWeeklyQuota: false,
        rateLimit: {
          bucketPrefix: 'trainer_copilot_diet',
          maxRequests: 25,
          windowMs: 60_000,
          limitMessage: (sec) => `Please wait ${sec}s before generating another diet draft.`,
        },
        fallbackErrorMessage: 'Copilot could not generate a diet draft right now.',
        buildRequest: ({ ai, modelName }) =>
          ai.models.generateContent({
            model: modelName,
            contents: promptObj.text,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.25,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reply: { type: Type.STRING },
                  title: { type: Type.STRING },
                  coachSummary: { type: Type.STRING },
                  days: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dayIndex: { type: Type.NUMBER },
                        label: { type: Type.STRING },
                        meals: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              slot: { type: Type.STRING },
                              slotLabel: { type: Type.STRING },
                              timeLabel: { type: Type.STRING },
                              summary: { type: Type.STRING },
                              calories: { type: Type.NUMBER },
                              protein: { type: Type.NUMBER },
                              carbs: { type: Type.NUMBER },
                              fat: { type: Type.NUMBER },
                              fiber: { type: Type.NUMBER },
                              alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
                              coachNote: { type: Type.STRING },
                            },
                            required: ['slot', 'summary', 'calories', 'protein', 'carbs', 'fat'],
                          },
                        },
                      },
                      required: ['dayIndex', 'label', 'meals'],
                    },
                  },
                },
                required: ['reply', 'title', 'days'],
              },
            },
          }),
        validateAndTransform: (raw) => {
          if (!isPlainObject(raw)) return fail('Diet draft must be an object.');
          const hardened = hardenAndValidateDietPlan({
            rawParsed: raw,
            goal,
            customizationLevel: pers?.customizationLevel || 'advanced',
            dietType,
            targetKcal,
            targetProtein,
            targetCarbs,
            targetFat,
            targetFiberG,
            calorieFloorApplied: SAFETY_CALORIE_FLOORS.other,
            isMinor: false,
            mealsPerDay,
            preferences: { dietType },
            titleFallback: `${pers?.clientName ? `${pers.clientName} · ` : ''}${targetKcal} kcal Plan`,
          });
          return ok({
            reply: String(raw.reply || `Prepared editable diet draft "${hardened.title}".`),
            hardened,
          });
        },
      });
      generatedDiet = aiRes.data.hardened;
      aiReply = aiRes.data.reply;
    } catch {
      const fallbackDays = buildDeterministicClientDietPlanFallback({
        profile: pers || {
          clientId: 'draft',
          clientName: 'Client',
          goal,
          dietType,
          isVegetarian: dietType === 'vegetarian',
          targetKcal,
          targetProtein,
          targetCarbs,
          targetFat,
          targetFiberG,
          customizationLevel: 'advanced',
          experienceMode: 'intermediate',
          equipmentProfile: 'full_gym',
          daysPerWeek: 4,
          workoutDurationMin: 45,
          musclePriorities: ['Full Body'],
          deloadRecommended: false,
          stalledExercises: [],
          sharedScopesUsed: [],
          hiddenScopes: [],
          personalizationFingerprint: 'default',
        },
        mealsPerDay,
      });
      generatedDiet = hardenAndValidateDietPlan({
        rawParsed: {
          title: `${pers?.clientName ? `${pers.clientName} · ` : ''}${targetKcal} kcal ${dietType} Plan`,
          days: fallbackDays,
        },
        goal,
        customizationLevel: pers?.customizationLevel || 'advanced',
        dietType,
        targetKcal,
        targetProtein,
        targetCarbs,
        targetFat,
        targetFiberG,
        calorieFloorApplied: SAFETY_CALORIE_FLOORS.other,
        isMinor: false,
        mealsPerDay,
        preferences: { dietType },
      });
      aiReply = `Prepared editable diet draft "${generatedDiet.title}" using verified catalog foods.`;
    }

    // If section regeneration or single meal edit, merge ONLY the targeted meal/day cleanly onto currentDietDraft
    let finalDays = generatedDiet.days;
    if (
      (intent === 'diet_section_regen' || intent === 'diet_meal_modify') &&
      input.currentDietDraft?.days?.length
    ) {
      const baseDays = input.currentDietDraft.days;
      const tDayIdx = Math.max(0, Math.min(baseDays.length - 1, input.sectionTarget?.dayIndex ?? 0));
      const newDayMeals = finalDays[0]?.meals || [];
      if (input.sectionTarget?.mealIndex !== undefined) {
        const mIdx = input.sectionTarget.mealIndex;
        const replacementMeal: DietMealSlotItem | undefined =
          newDayMeals[mIdx] || newDayMeals[0];
        if (replacementMeal) {
          finalDays = baseDays.map((d, dIdx) =>
            dIdx !== tDayIdx
              ? d
              : {
                  ...d,
                  meals: d.meals.map((m, idx) =>
                    idx === mIdx
                      ? { ...replacementMeal, slot: m.slot, slotLabel: m.slotLabel, timeLabel: m.timeLabel }
                      : m
                  ),
                }
          );
        }
      } else {
        finalDays = baseDays.map((d, dIdx) =>
          dIdx === tDayIdx ? { ...finalDays[0], dayIndex: dIdx, label: d.label } : d
        );
      }
    }

    const dayTotals = recalculateDietDayTotals(finalDays[0] || { dayIndex: 0, label: 'Day 1', meals: [] });
    const draft: TrainerCopilotDraft = {
      id: createCopilotId('diet'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'diet_plan',
      title: generatedDiet.title,
      summary: `${generatedDiet.targetKcal} kcal/day · P ${generatedDiet.targetProtein}g · C ${generatedDiet.targetCarbs}g · F ${generatedDiet.targetFat}g (${finalDays[0]?.meals.length || 0} meals).`,
      rationale: generatedDiet.intelligenceMeta.coachSummary || 'Verified Indian catalog nutrition draft.',
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: {
        title: generatedDiet.title,
        goal,
        dietType,
        customizationLevel: generatedDiet.intelligenceMeta.customizationLevel,
        targetKcal: generatedDiet.targetKcal,
        targetProtein: generatedDiet.targetProtein,
        targetCarbs: generatedDiet.targetCarbs,
        targetFat: generatedDiet.targetFat,
        targetFiberG: generatedDiet.targetFiberG,
        isVegetarian: generatedDiet.isVegetarian,
        days: finalDays,
        coachSummary:
          generatedDiet.intelligenceMeta.coachSummary || 'Tailored AI diet draft awaiting trainer approval.',
        deterministicNote: `Recalculated day 1 sum: ${dayTotals.calories} kcal (P ${dayTotals.protein}g / C ${dayTotals.carbs}g / F ${dayTotals.fat}g).`,
        verifiedItemRatioPct: generatedDiet.intelligenceMeta.verifiedItemRatioPct,
        qualityWarnings: generatedDiet.intelligenceMeta.qualityWarnings,
        basedOnPlanId: clientBundle?.activeDiet?.id,
      },
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply: aiReply,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: clientBundle
          ? [`Goal: ${clientBundle.link.clientGoal}`, `Shared scopes: ${clientBundle.sharedScopesUsed.join(', ') || 'none'}`]
          : ['Built from trainer prompt & verified catalog'],
        ...(clientBundle?.report.hiddenScopes.length
          ? { hiddenScopesNotice: `Hidden scopes excluded: ${clientBundle.report.hiddenScopes.join(', ')}.` }
          : {}),
        suggestedFollowUps: ['Adjust macros', 'Replace an ingredient', 'Suggest meal alternatives'],
        draft,
      },
    };
  }

  if (isWorkoutGeneration) {
    const daysPerWeek = input.modificationParams?.daysPerWeek || pers?.daysPerWeek || 4;
    const weeksCount = input.modificationParams?.weeksCount || 4;
    const experienceMode = (input.modificationParams?.experienceLevel ||
      pers?.experienceMode ||
      'intermediate') as 'beginner' | 'intermediate' | 'advanced' | 'custom';
    const equipmentProfile = (input.modificationParams?.equipmentProfile ||
      pers?.equipmentProfile ||
      'full_gym') as 'full_gym' | 'home_dumbbells' | 'home_bodyweight' | 'mixed_equipment';

    let generatedDays: WorkoutPlanDay[] = [];
    let planTitle = `${pers?.clientName ? `${pers.clientName} · ` : ''}${daysPerWeek}-Day ${weeksCount}-Week Plan`;
    let goalTag = pers?.goal === 'lose_fat' ? 'Fat loss' : pers?.goal === 'build_muscle' ? 'Muscle gain' : 'General';
    let coachSummary = 'AI-generated coaching draft awaiting trainer approval.';
    let reply = '';

    try {
      const aiRes = await executeAi({
        task: 'trainer_copilot',
        uid: params.trainerUid,
        trainerId: params.trainerUid,
        ...(clientBundle?.link.clientId ? { targetUserId: clientBundle.link.clientId } : {}),
        authHeader: params.authHeader,
        promptVersion: promptObj.promptVersion,
        enforceWeeklyQuota: false,
        rateLimit: {
          bucketPrefix: 'trainer_copilot_workout',
          maxRequests: 25,
          windowMs: 60_000,
          limitMessage: (sec) => `Please wait ${sec}s before generating another workout draft.`,
        },
        fallbackErrorMessage: 'Copilot could not generate a workout draft right now.',
        buildRequest: ({ ai, modelName }) =>
          ai.models.generateContent({
            model: modelName,
            contents: promptObj.text,
            config: {
              responseMimeType: 'application/json',
              temperature: 0.25,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reply: { type: Type.STRING },
                  title: { type: Type.STRING },
                  goalTag: { type: Type.STRING },
                  weeksCount: { type: Type.NUMBER },
                  coachSummary: { type: Type.STRING },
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
                            required: ['name', 'muscleGroup', 'sets', 'reps', 'restSec'],
                          },
                        },
                      },
                      required: ['dayIndex', 'label', 'focus', 'durationMin', 'exercises'],
                    },
                  },
                },
                required: ['reply', 'title', 'days'],
              },
            },
          }),
        validateAndTransform: (raw) => {
          if (!isPlainObject(raw) || !Array.isArray(raw.days) || raw.days.length === 0) {
            return fail('Missing workout days.');
          }
          const mappedDays: WorkoutPlanDay[] = raw.days.slice(0, 7).map((dRaw, idx) => {
            const d = isPlainObject(dRaw) ? dRaw : {};
            const exs = Array.isArray(d.exercises) ? d.exercises : [];
            return {
              dayIndex: idx,
              label: String(d.label || `Day ${idx + 1}`).slice(0, 60),
              focus: String(d.focus || 'Strength').slice(0, 80),
              durationMin: Math.max(20, Math.min(120, Math.round(Number(d.durationMin) || 45))),
              exercises: exs.slice(0, 10).map((exRaw, eIdx) => {
                const ex = isPlainObject(exRaw) ? exRaw : {};
                return {
                  ...(typeof ex.exerciseId === 'string' && ex.exerciseId ? { exerciseId: ex.exerciseId } : {}),
                  name: String(ex.name || `Exercise ${eIdx + 1}`).slice(0, 120),
                  muscleGroup: String(ex.muscleGroup || 'Chest').slice(0, 40),
                  sets: Math.max(1, Math.min(8, Math.round(Number(ex.sets) || 3))),
                  reps: String(ex.reps || '8-12').slice(0, 24),
                  restSec: Math.max(20, Math.min(300, Math.round(Number(ex.restSec) || 90))),
                  ...(typeof ex.notes === 'string' && ex.notes ? { notes: ex.notes.slice(0, 180) } : {}),
                } as PlanExercise;
              }),
            };
          });
          return ok({
            reply: String(raw.reply || 'Prepared editable workout draft.'),
            title: String(raw.title || planTitle).slice(0, 140),
            goalTag: String(raw.goalTag || goalTag).slice(0, 60),
            coachSummary: String(raw.coachSummary || coachSummary).slice(0, 500),
            days: mappedDays,
          });
        },
      });
      planTitle = aiRes.data.title;
      goalTag = aiRes.data.goalTag;
      coachSummary = aiRes.data.coachSummary;
      reply = aiRes.data.reply;
      generatedDays = aiRes.data.days;
    } catch {
      generatedDays = buildDeterministicClientWorkoutPlanFallback({
        profile: pers || {
          clientId: 'draft',
          clientName: 'Client',
          goal: 'build_muscle',
          dietType: 'mixed',
          isVegetarian: false,
          targetKcal: 2100,
          targetProtein: 145,
          targetCarbs: 220,
          targetFat: 65,
          targetFiberG: 28,
          customizationLevel: 'advanced',
          experienceMode,
          equipmentProfile,
          daysPerWeek,
          workoutDurationMin: 45,
          musclePriorities: ['Chest', 'Back', 'Legs'],
          deloadRecommended: false,
          stalledExercises: [],
          sharedScopesUsed: [],
          hiddenScopes: [],
          personalizationFingerprint: 'default',
        },
        weeksCount,
      });
      reply = `Prepared ${daysPerWeek}-day, ${weeksCount}-week workout draft "${planTitle}" with 3D demos.`;
    }

    // Regenerate single day only when requested
    if (intent === 'workout_section_regen' && input.currentWorkoutDraft?.days?.length) {
      const targetDayIdx = Math.max(
        0,
        Math.min(input.currentWorkoutDraft.days.length - 1, input.sectionTarget?.dayIndex ?? 0)
      );
      const regeneratedDay = generatedDays[0] || generatedDays[targetDayIdx];
      if (regeneratedDay) {
        generatedDays = input.currentWorkoutDraft.days.map((d, idx) =>
          idx === targetDayIdx ? { ...regeneratedDay, dayIndex: idx } : d
        );
      }
    }

    const withDemos = attach3dExerciseDemosToDays(generatedDays);
    const hardened = hardenAndValidateWorkoutPlan({
      days: withDemos.days,
      experienceMode,
      equipmentProfile,
      targetDaysPerWeek: Math.max(1, withDemos.days.length),
      targetDurationMin: 45,
      goal: pers?.goal || 'maintain',
    });

    const draft: TrainerCopilotDraft = {
      id: createCopilotId('wrk'),
      trainerId: params.trainerUid,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      draftType: 'workout_plan',
      title: planTitle,
      summary: `${hardened.days.length}-day · ${weeksCount}-week ${experienceMode} program (3D demos mapped).`,
      rationale: coachSummary,
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: {
        title: planTitle,
        goalTag,
        level: experienceMode[0].toUpperCase() + experienceMode.slice(1),
        weeksCount,
        days: hardened.days,
        coachSummary,
        periodizationNote: `${weeksCount}-week mesocycle calibrated for ${experienceMode} training (${equipmentProfile.replace('_', ' ')}).`,
        ...(withDemos.unmatchedExercises.length > 0
          ? { unmatchedExercises: withDemos.unmatchedExercises }
          : {}),
        basedOnPlanId: clientBundle?.activeWorkout?.id,
      },
    };

    return {
      statusCode: 200,
      body: {
        isAiGenerated: true,
        advisoryOnly: true,
        privateNotesExcluded: true,
        disclaimer,
        intent,
        reply,
        ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
        knownFactsUsed: clientBundle
          ? [`Experience: ${experienceMode}`, `Shared scopes: ${clientBundle.sharedScopesUsed.join(', ') || 'none'}`]
          : [`Split: ${hardened.days.length} days · ${weeksCount} weeks`],
        ...(clientBundle?.report.hiddenScopes.length
          ? { hiddenScopesNotice: `Hidden scopes excluded: ${clientBundle.report.hiddenScopes.join(', ')}.` }
          : {}),
        suggestedFollowUps: ['Adjust weekly volume', 'Compare against current plan', 'Regenerate Day 1'],
        draft,
      },
    };
  }

  // Client Message Draft or General/Client Analysis Chat
  const aiRes = await executeAi({
    task: 'trainer_copilot',
    uid: params.trainerUid,
    trainerId: params.trainerUid,
    ...(clientBundle?.link.clientId ? { targetUserId: clientBundle.link.clientId } : {}),
    authHeader: params.authHeader,
    promptVersion: promptObj.promptVersion,
    enforceWeeklyQuota: false,
    rateLimit: {
      bucketPrefix: 'trainer_copilot_chat',
      maxRequests: 30,
      windowMs: 60_000,
      limitMessage: (sec) => `Please wait ${sec}s before sending another Copilot message.`,
    },
    fallbackErrorMessage: 'Trainer Copilot could not respond right now.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: promptObj.text,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.3,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              knownFactsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedFollowUps: { type: Type.ARRAY, items: { type: Type.STRING } },
              messageSubject: { type: Type.STRING },
              messageDraftText: { type: Type.STRING },
            },
            required: ['reply', 'knownFactsUsed', 'suggestedFollowUps'],
          },
        },
      }),
    validateAndTransform: (raw) => {
      if (!isPlainObject(raw) || typeof raw.reply !== 'string' || !raw.reply.trim()) {
        return fail('Copilot reply must be a non-empty string.');
      }
      return ok({
        reply: raw.reply.trim().slice(0, 5000),
        knownFactsUsed: Array.isArray(raw.knownFactsUsed)
          ? raw.knownFactsUsed.map(String).slice(0, 8)
          : [],
        suggestedFollowUps: Array.isArray(raw.suggestedFollowUps)
          ? raw.suggestedFollowUps.map(String).slice(0, 4)
          : [],
        messageSubject: typeof raw.messageSubject === 'string' ? raw.messageSubject.slice(0, 120) : '',
        messageDraftText: typeof raw.messageDraftText === 'string' ? raw.messageDraftText.slice(0, 1500) : '',
      });
    },
  }).catch(() => null);

  const fallbackReply = clientBundle
    ? `${clientBundle.report.sections.currentStatus.summary} ${clientBundle.report.sections.potentialProblems.summary}`
    : 'Ask about any client, workout plan comparison, nutrition target adjustment, or generate individualized plans.';

  let msgDraft: TrainerCopilotDraft | null = null;
  if (intent === 'client_message' && clientBundle) {
    const msgText =
      aiRes?.data.messageDraftText ||
      `Hi ${clientBundle.link.clientName.split(' ')[0]}, I reviewed your recent check-in and shared logs (${clientBundle.report.sections.currentStatus.periodLabel}). Let's focus this week on hitting your target protein and completing your scheduled sessions — let me know how energy feels!`;
    msgDraft = {
      id: createCopilotId('msg'),
      trainerId: params.trainerUid,
      clientId: clientBundle.link.clientId,
      clientName: clientBundle.link.clientName,
      draftType: 'client_message',
      title: aiRes?.data.messageSubject || `Message Draft for ${clientBundle.link.clientName}`,
      summary: msgText.slice(0, 180),
      rationale: 'Drafted strictly from client-shared progress data (private notes excluded).',
      requiresApproval: true,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      payload: {
        clientId: clientBundle.link.clientId,
        clientName: clientBundle.link.clientName,
        subject: aiRes?.data.messageSubject || 'Weekly Coaching Check-In',
        messageText: msgText,
        tone: 'supportive',
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      isAiGenerated: true,
      advisoryOnly: true,
      privateNotesExcluded: true,
      disclaimer,
      intent,
      reply: aiRes?.data.reply || fallbackReply,
      ...(clientBundle ? { clientId: clientBundle.link.clientId, clientName: clientBundle.link.clientName } : {}),
      knownFactsUsed:
        aiRes?.data.knownFactsUsed?.length
          ? aiRes.data.knownFactsUsed
          : clientBundle
            ? [`Shared scopes: ${clientBundle.sharedScopesUsed.join(', ') || 'none'}`]
            : [],
      ...(clientBundle?.report.hiddenScopes.length
        ? { hiddenScopesNotice: `Client disabled sharing for: ${clientBundle.report.hiddenScopes.join(', ')}.` }
        : {}),
      suggestedFollowUps:
        aiRes?.data.suggestedFollowUps?.length
          ? aiRes.data.suggestedFollowUps
          : ['Prepare a weekly client report', 'Create a new diet plan', 'Create a workout plan'],
      draft: msgDraft,
      ...(aiRes?.usage ? { usage: aiRes.usage } : {}),
    },
  };
}

export async function generateBulkTrainerPlans(params: {
  trainerUid: string;
  authHeader?: string;
  body: unknown;
  deps?: TrainerCopilotServiceDeps;
}) {
  if (!params.authHeader) {
    return { statusCode: 401, body: { error: 'Authentication required.' } };
  }

  const reqVal = validateTrainerBulkPlanRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }
  const input = reqVal.data;

  const verifyAccess = params.deps?.verifyAccess || verifyTrainerClientRelationship;
  const fetchDoc = params.deps?.fetchDoc || fetchFirestoreDocRest;
  const queryDocs = params.deps?.queryDocs || queryCopilotScopedDocs;
  const executeAi: typeof executeStructuredAiTask = params.deps?.executeAi || executeStructuredAiTask;
  const todayIso = input.localDate || todayIsoUtc();
  const batchId = createCopilotId('bulk');
  const nowIso = new Date().toISOString();

  const drafts: TrainerCopilotDraft[] = [];
  const errors: Array<{ clientId: string; error: string }> = [];

  for (const clientId of input.clientIds) {
    const access = await verifyAccess({
      trainerId: params.trainerUid,
      clientId,
      authHeader: params.authHeader,
    });
    if (!access.allowed || !access.linkId || !access.sharing) {
      errors.push({ clientId, error: 'Active trainer-client relationship is required.' });
      continue;
    }

    const bundle = await loadAuthorizedClientContext({
      trainerUid: params.trainerUid,
      clientId,
      linkId: access.linkId,
      sharing: access.sharing,
      authHeader: params.authHeader,
      todayIso,
      fetchDoc,
      queryDocs,
    });

    const pers = deriveClientPersonalizationProfile({
      link: bundle.link,
      report: bundle.report,
      activeDietPlan: bundle.activeDiet,
      activeWorkoutPlan: bundle.activeWorkout,
      sharedMeals: bundle.meals,
      sharedWorkouts: bundle.workouts,
      instruction: input.instruction,
    });

    if (input.planKind === 'diet') {
      const promptRes = buildTrainerCopilotPrompt({
        trainerName: bundle.link.trainerName || 'Coach',
        screenContext: 'copilot',
        intent: 'bulk_diet_plans',
        instruction:
          input.instruction ||
          `Create an individually personalized ${pers.targetKcal} kcal ${pers.dietType} diet plan for ${pers.clientName} aligned with their goal (${pers.goal}).`,
        selectedClientSummaryBlock: summarizeSelectedClientBlock(bundle),
        catalogHintBlock: buildCatalogHintsForCopilot(false),
      });

      let hardenedDiet = hardenAndValidateDietPlan({
        rawParsed: {
          title: `${pers.clientName} · ${pers.targetKcal} kcal ${pers.dietType} (${pers.goal.replace('_', ' ')})`,
          days: buildDeterministicClientDietPlanFallback({
            profile: pers,
            mealsPerDay: input.mealsPerDay || 4,
            basedOnPlan: bundle.activeDiet,
          }),
        },
        goal: pers.goal,
        customizationLevel: pers.customizationLevel,
        dietType: pers.dietType,
        targetKcal: pers.targetKcal,
        targetProtein: pers.targetProtein,
        targetCarbs: pers.targetCarbs,
        targetFat: pers.targetFat,
        targetFiberG: pers.targetFiberG,
        calorieFloorApplied: SAFETY_CALORIE_FLOORS.other,
        isMinor: false,
        mealsPerDay: input.mealsPerDay || 4,
        preferences: { dietType: pers.dietType },
      });

      try {
        const aiRes = await executeAi({
          task: 'trainer_copilot',
          uid: params.trainerUid,
          trainerId: params.trainerUid,
          targetUserId: bundle.link.clientId,
          authHeader: params.authHeader,
          promptVersion: promptRes.promptVersion,
          enforceWeeklyQuota: false,
          fallbackErrorMessage: 'AI bulk diet generation fallback activated.',
          buildRequest: ({ ai, modelName }) =>
            ai.models.generateContent({
              model: modelName,
              contents: promptRes.text,
              config: {
                responseMimeType: 'application/json',
                temperature: 0.25,
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    coachSummary: { type: Type.STRING },
                    days: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          dayIndex: { type: Type.NUMBER },
                          label: { type: Type.STRING },
                          meals: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                slot: { type: Type.STRING },
                                summary: { type: Type.STRING },
                                calories: { type: Type.NUMBER },
                                protein: { type: Type.NUMBER },
                                carbs: { type: Type.NUMBER },
                                fat: { type: Type.NUMBER },
                              },
                              required: ['slot', 'summary', 'calories', 'protein', 'carbs', 'fat'],
                            },
                          },
                        },
                        required: ['dayIndex', 'label', 'meals'],
                      },
                    },
                  },
                  required: ['title', 'days'],
                },
              },
            }),
          validateAndTransform: (raw) => {
            if (!isPlainObject(raw)) return fail('Invalid AI bulk diet');
            return ok(
              hardenAndValidateDietPlan({
                rawParsed: raw,
                goal: pers.goal,
                customizationLevel: pers.customizationLevel,
                dietType: pers.dietType,
                targetKcal: pers.targetKcal,
                targetProtein: pers.targetProtein,
                targetCarbs: pers.targetCarbs,
                targetFat: pers.targetFat,
                targetFiberG: pers.targetFiberG,
                calorieFloorApplied: SAFETY_CALORIE_FLOORS.other,
                isMinor: false,
                mealsPerDay: input.mealsPerDay || 4,
                preferences: { dietType: pers.dietType },
                titleFallback: `${pers.clientName} · ${pers.targetKcal} kcal Plan`,
              })
            );
          },
        });
        hardenedDiet = aiRes.data;
      } catch {
        // Keep personalized deterministic fallback already tailored to `pers`
      }

      const dayTotals = recalculateDietDayTotals(hardenedDiet.days[0]);
      drafts.push({
        id: createCopilotId(`bd-${clientId.slice(0, 6)}`),
        trainerId: params.trainerUid,
        clientId,
        clientName: pers.clientName,
        draftType: 'diet_plan',
        title: hardenedDiet.title,
        summary: `${pers.clientName} (${pers.goal.replace('_', ' ')}) · ${hardenedDiet.targetKcal} kcal/day · P ${hardenedDiet.targetProtein}g · ${pers.dietType}`,
        rationale: `Personalized for ${pers.clientName} using shared scopes (${pers.sharedScopesUsed.join(', ') || 'goal/plan only'}).`,
        requiresApproval: true,
        status: 'pending',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        bulkBatchId: batchId,
        payload: {
          title: hardenedDiet.title,
          goal: pers.goal,
          dietType: pers.dietType,
          customizationLevel: hardenedDiet.intelligenceMeta.customizationLevel,
          targetKcal: hardenedDiet.targetKcal,
          targetProtein: hardenedDiet.targetProtein,
          targetCarbs: hardenedDiet.targetCarbs,
          targetFat: hardenedDiet.targetFat,
          targetFiberG: hardenedDiet.targetFiberG,
          isVegetarian: hardenedDiet.isVegetarian,
          days: hardenedDiet.days,
          coachSummary: `Individualized for ${pers.clientName}: ${pers.personalizationFingerprint}`,
          deterministicNote: `Recalculated day sum: ${dayTotals.calories} kcal, P ${dayTotals.protein}g / C ${dayTotals.carbs}g / F ${dayTotals.fat}g.`,
          verifiedItemRatioPct: hardenedDiet.intelligenceMeta.verifiedItemRatioPct,
          basedOnPlanId: bundle.activeDiet?.id,
        },
      });
    } else {
      const weeksCount = input.weeksCount || bundle.activeWorkout?.weeksCount || 4;
      const promptRes = buildTrainerCopilotPrompt({
        trainerName: bundle.link.trainerName || 'Coach',
        screenContext: 'copilot',
        intent: 'bulk_workout_plans',
        instruction:
          input.instruction ||
          `Create an individually personalized ${pers.daysPerWeek}-day, ${weeksCount}-week ${pers.experienceMode} workout plan for ${pers.clientName} (${pers.goal}).`,
        selectedClientSummaryBlock: summarizeSelectedClientBlock(bundle),
        catalogHintBlock: buildCatalogHintsForCopilot(true),
      });

      let finalDays = buildDeterministicClientWorkoutPlanFallback({
        profile: pers,
        weeksCount,
      });
      let planTitle = `${pers.clientName} · ${pers.daysPerWeek}-Day ${pers.experienceMode} (${weeksCount}w)`;
      let coachSummary = `Individualized for ${pers.clientName}: ${pers.personalizationFingerprint}`;

      try {
        const aiRes = await executeAi({
          task: 'trainer_copilot',
          uid: params.trainerUid,
          trainerId: params.trainerUid,
          targetUserId: bundle.link.clientId,
          authHeader: params.authHeader,
          promptVersion: promptRes.promptVersion,
          enforceWeeklyQuota: false,
          fallbackErrorMessage: 'AI bulk workout fallback activated.',
          buildRequest: ({ ai, modelName }) =>
            ai.models.generateContent({
              model: modelName,
              contents: promptRes.text,
              config: {
                responseMimeType: 'application/json',
                temperature: 0.25,
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    coachSummary: { type: Type.STRING },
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
                              },
                              required: ['name', 'muscleGroup', 'sets', 'reps', 'restSec'],
                            },
                          },
                        },
                        required: ['dayIndex', 'label', 'focus', 'durationMin', 'exercises'],
                      },
                    },
                  },
                  required: ['title', 'days'],
                },
              },
            }),
          validateAndTransform: (raw) => {
            if (!isPlainObject(raw) || !Array.isArray(raw.days) || raw.days.length === 0) {
              return fail('Invalid AI bulk workout');
            }
            const mappedDays: WorkoutPlanDay[] = raw.days.slice(0, 7).map((dRaw, idx) => {
              const d = isPlainObject(dRaw) ? dRaw : {};
              const exs = Array.isArray(d.exercises) ? d.exercises : [];
              return {
                dayIndex: idx,
                label: String(d.label || `Day ${idx + 1}`).slice(0, 60),
                focus: String(d.focus || 'Strength').slice(0, 80),
                durationMin: Math.max(20, Math.min(120, Math.round(Number(d.durationMin) || 45))),
                exercises: exs.slice(0, 10).map((exRaw, eIdx) => {
                  const ex = isPlainObject(exRaw) ? exRaw : {};
                  return {
                    ...(typeof ex.exerciseId === 'string' ? { exerciseId: ex.exerciseId } : {}),
                    name: String(ex.name || `Exercise ${eIdx + 1}`).slice(0, 120),
                    muscleGroup: String(ex.muscleGroup || 'Chest').slice(0, 40),
                    sets: Math.max(1, Math.min(8, Math.round(Number(ex.sets) || 3))),
                    reps: String(ex.reps || '8-12').slice(0, 24),
                    restSec: Math.max(20, Math.min(300, Math.round(Number(ex.restSec) || 90))),
                  } as PlanExercise;
                }),
              };
            });
            return ok({
              title: String(raw.title || planTitle).slice(0, 140),
              coachSummary: String(raw.coachSummary || coachSummary).slice(0, 500),
              days: attach3dExerciseDemosToDays(mappedDays).days,
            });
          },
        });
        planTitle = aiRes.data.title;
        coachSummary = aiRes.data.coachSummary;
        finalDays = aiRes.data.days;
      } catch {
        // Keep personalized deterministic fallback
      }

      const hardenedWorkout = hardenAndValidateWorkoutPlan({
        days: finalDays,
        experienceMode: pers.experienceMode,
        equipmentProfile: pers.equipmentProfile,
        targetDaysPerWeek: pers.daysPerWeek,
        targetDurationMin: pers.workoutDurationMin,
        goal: pers.goal,
      });

      drafts.push({
        id: createCopilotId(`bw-${clientId.slice(0, 6)}`),
        trainerId: params.trainerUid,
        clientId,
        clientName: pers.clientName,
        draftType: 'workout_plan',
        title: planTitle,
        summary: `${pers.clientName} (${pers.goal.replace('_', ' ')}) · ${hardenedWorkout.days.length}d/wk × ${weeksCount}w · ${pers.experienceMode}`,
        rationale: `Personalized for ${pers.clientName} using shared scopes (${pers.sharedScopesUsed.join(', ') || 'goal/plan only'}).`,
        requiresApproval: true,
        status: 'pending',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        bulkBatchId: batchId,
        payload: {
          title: planTitle,
          goalTag: pers.goal === 'lose_fat' ? 'Fat loss' : pers.goal === 'build_muscle' ? 'Muscle gain' : 'General',
          level: pers.experienceMode[0].toUpperCase() + pers.experienceMode.slice(1),
          weeksCount,
          days: hardenedWorkout.days,
          coachSummary,
          periodizationNote: `${weeksCount}-week personalized split for ${pers.clientName} (${pers.experienceMode}).`,
          basedOnPlanId: bundle.activeWorkout?.id,
        },
      });
    }
  }

  if (drafts.length === 0 && errors.length > 0) {
    return {
      statusCode: 403,
      body: {
        error: 'None of the selected clients are actively linked to this trainer.',
        errors,
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      isAiGenerated: true,
      advisoryOnly: true,
      privateNotesExcluded: true,
      disclaimer:
        'AI bulk drafts generated individually per client — review, edit, and approve each draft before assigning.',
      batchId,
      planKind: input.planKind,
      drafts,
      errors,
    },
  };
}
