import { Type } from '@google/genai';
import {
  validateInviteAcceptRequest,
  validateTrainerAiBriefResponse,
  validateTrainerClientIntelligenceRequest,
  type InviteValidateRequestContract,
  type ShareScope,
} from '../../src/shared/contracts/index.ts';
import type {
  ChatThread,
  DailyAdherence,
  DietPlan,
  MealLog,
  ProgressLog,
  TrainerAiClientBrief,
  TrainerClientIntelligenceReport,
  TrainerLink,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../../src/types/calotrix.ts';
import { buildTrainerClientIntelligence } from '../../src/utils/trainerIntelligence.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { AI_PROMPT_VERSIONS, buildTrainerClientIntelligencePrompt } from '../ai/prompts.ts';
import {
  getTableRowByKey,
  isSafeDocId,
  queryTableRows,
  updateTableRow,
  upsertTableRow,
  type TableQueryFilter,
} from '../config/supabaseStore.ts';
import { checkUserRateLimit } from './aiUsageService.ts';
import { verifyTrainerClientRelationship } from './authPermissionsService.ts';

function todayIsoUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function serverParseInviteInput(
  rawInput?: string,
  explicitInviteId?: string,
  explicitCode?: string
): { inviteId: string; code: string; rawToken: string } {
  const trimmed = String(rawInput || '').trim();
  let inviteId = String(explicitInviteId || '').trim();
  let code = String(explicitCode || '').trim().toUpperCase();

  if (trimmed && (!inviteId || !code)) {
    if (
      trimmed.includes('invite=') ||
      trimmed.includes('coach=') ||
      trimmed.includes('://') ||
      trimmed.startsWith('/?')
    ) {
      try {
        const normalizedUrl = trimmed.startsWith('http')
          ? trimmed
          : trimmed.startsWith('/')
            ? `https://calotrix.app${trimmed}`
            : `https://calotrix.app/?${trimmed.replace(/^\?/, '')}`;
        const url = new URL(normalizedUrl);
        if (!inviteId) inviteId = (url.searchParams.get('invite') || '').trim();
        if (!code) code = (url.searchParams.get('coach') || '').trim().toUpperCase();
      } catch {
        const invMatch = trimmed.match(/invite=([a-zA-Z0-9_\-]+)/);
        const coachMatch = trimmed.match(/coach=([a-zA-Z0-9_\-]+)/i);
        if (!inviteId && invMatch) inviteId = invMatch[1].trim();
        if (!code && coachMatch) code = coachMatch[1].trim().toUpperCase();
      }
    } else if (!code) {
      code = trimmed.toUpperCase();
    }
  }

  return { inviteId, code, rawToken: trimmed };
}

export async function validateTrainerInvite(params: {
  ip: string;
  body: InviteValidateRequestContract;
}) {
  const rate = checkUserRateLimit(`invite_validate:${params.ip}`, 25, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: {
        valid: false,
        errorCode: 'rate_limited',
        errorMessage: `Too many validation attempts. Try again in ${rate.retryAfterSec}s.`,
        referralCode: '',
        trainerUid: '',
        trainerName: '',
      },
    };
  }

  const parsed = serverParseInviteInput(
    params.body.rawInput,
    params.body.inviteId,
    params.body.code
  );
  const candidates = Array.from(
    new Set([parsed.inviteId, parsed.rawToken, parsed.code].filter((v) => isSafeDocId(v)))
  );

  for (const candidateId of candidates) {
    const f = await getTableRowByKey<Record<string, unknown>>('invite_previews', candidateId).catch(
      () => null
    );
    if (f) {
      const status = typeof f.status === 'string' && f.status ? f.status : 'pending';
      const expiresAt = typeof f.expiresAt === 'string' && f.expiresAt ? f.expiresAt : undefined;
      const trainerUid = typeof f.trainerUid === 'string' ? f.trainerUid : '';
      const trainerName =
        typeof f.trainerName === 'string' && f.trainerName ? f.trainerName : 'Your Trainer';
      const trainerPhotoUrl =
        typeof f.trainerPhotoUrl === 'string' && f.trainerPhotoUrl ? f.trainerPhotoUrl : undefined;
      const specialty = typeof f.specialty === 'string' && f.specialty ? f.specialty : undefined;
      const referralCode =
        typeof f.referralCode === 'string' && f.referralCode ? f.referralCode : parsed.code;
      const inviteId =
        typeof f.inviteId === 'string' && f.inviteId ? f.inviteId : candidateId;

      if (status === 'accepted') {
        return {
          statusCode: 409,
          body: {
            valid: false,
            errorCode: 'already_accepted',
            errorMessage:
              'This invitation has already been accepted. Sign in with your account to continue.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          },
        };
      }
      if (status === 'cancelled') {
        return {
          statusCode: 400,
          body: {
            valid: false,
            errorCode: 'cancelled',
            errorMessage: 'This invitation was cancelled by the trainer.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          },
        };
      }
      if (status === 'expired' || (expiresAt && expiresAt < todayIsoUtc())) {
        return {
          statusCode: 410,
          body: {
            valid: false,
            errorCode: 'expired',
            errorMessage: 'This invitation has expired. Ask your trainer for a new invitation.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          },
        };
      }

      return {
        statusCode: 200,
        body: {
          valid: true,
          type: 'personal_invite',
          inviteId,
          referralCode,
          trainerUid,
          trainerName,
          trainerPhotoUrl,
          specialty,
          expiresAt,
        },
      };
    }
  }

  if (parsed.code && /^[A-Z0-9_\-]{3,32}$/.test(parsed.code)) {
    const f = await getTableRowByKey<Record<string, unknown>>('trainer_codes', parsed.code).catch(
      () => null
    );
    if (f) {
      return {
        statusCode: 200,
        body: {
          valid: true,
          type: 'trainer_code',
          referralCode: typeof f.code === 'string' && f.code ? f.code : parsed.code,
          trainerUid: typeof f.trainerUid === 'string' ? f.trainerUid : '',
          trainerName:
            typeof f.trainerName === 'string' && f.trainerName ? f.trainerName : 'Your Trainer',
          trainerPhotoUrl:
            typeof f.trainerPhotoUrl === 'string' && f.trainerPhotoUrl
              ? f.trainerPhotoUrl
              : undefined,
          specialty: typeof f.specialty === 'string' && f.specialty ? f.specialty : undefined,
        },
      };
    }
  }

  return {
    statusCode: 404,
    body: {
      valid: false,
      errorCode: 'invalid',
      errorMessage: 'This invitation code is invalid. Please check with your trainer.',
      referralCode: parsed.code,
      trainerUid: '',
      trainerName: '',
    },
  };
}

export async function acceptTrainerInvite(params: {
  uid: string;
  authHeader: string;
  body: unknown;
}) {
  const reqVal = validateInviteAcceptRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error, code: 'invalid' } };
  }

  const { uid } = params;
  const input = reqVal.data;
  const inviteId = input.inviteId || '';
  let referralCode = input.code || '';
  let trainerUid = '';
  let trainerName = 'Trainer';
  let inviteToken = '';
  let alreadyAcceptedByMe = false;

  if (inviteId && isSafeDocId(inviteId)) {
    const f = await getTableRowByKey<Record<string, unknown>>('pending_invites', inviteId).catch(
      () => null
    );
    if (f) {
      trainerUid = typeof f.trainerId === 'string' ? f.trainerId : '';
      trainerName = typeof f.trainerName === 'string' && f.trainerName ? f.trainerName : 'Trainer';
      referralCode =
        typeof f.referralCode === 'string' && f.referralCode ? f.referralCode : referralCode;
      inviteToken = typeof f.inviteToken === 'string' ? f.inviteToken : '';
      const status = typeof f.status === 'string' && f.status ? f.status : 'pending';
      const expiresAt = typeof f.expiresAt === 'string' ? f.expiresAt : '';
      const acceptedBy = typeof f.acceptedBy === 'string' ? f.acceptedBy : '';

      if (trainerUid === uid) {
        return {
          statusCode: 400,
          body: { error: 'You cannot accept your own trainer invitation code.', code: 'self_referral' },
        };
      }
      if (status === 'cancelled') {
        return {
          statusCode: 400,
          body: { error: 'This invitation was cancelled by the trainer.', code: 'cancelled' },
        };
      }
      if (status === 'expired' || (expiresAt && expiresAt < todayIsoUtc())) {
        return {
          statusCode: 410,
          body: {
            error: 'This invitation has expired. Ask your trainer for a new invitation.',
            code: 'expired',
          },
        };
      }
      if (status === 'accepted') {
        if (acceptedBy === uid) {
          alreadyAcceptedByMe = true;
        } else {
          return {
            statusCode: 409,
            body: { error: 'This invitation has already been accepted.', code: 'already_accepted' },
          };
        }
      }
    }
  }

  if (!trainerUid && referralCode && /^[A-Z0-9_\-]{3,32}$/.test(referralCode)) {
    const codeDoc = await getTableRowByKey<Record<string, unknown>>(
      'trainer_codes',
      referralCode
    ).catch(() => null);
    if (codeDoc) {
      trainerUid = typeof codeDoc.trainerUid === 'string' ? codeDoc.trainerUid : '';
      trainerName =
        typeof codeDoc.trainerName === 'string' && codeDoc.trainerName
          ? codeDoc.trainerName
          : 'Trainer';
    }
  }

  if (!trainerUid) {
    return {
      statusCode: 404,
      body: {
        error: 'This invitation code is invalid. Please check with your trainer.',
        code: 'invalid',
      },
    };
  }

  if (trainerUid === uid) {
    return {
      statusCode: 400,
      body: { error: 'You cannot accept your own trainer invitation code.', code: 'self_referral' },
    };
  }

  const linkId = `${trainerUid}_${uid}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  const { clientName, clientGoal, sharing } = input;
  const { shareFood, shareWorkouts, shareWeight, sharePhotos } = sharing;

  const [existingLink, existingUser] = await Promise.all([
    getTableRowByKey<Record<string, unknown>>('trainer_links', linkId).catch(() => null),
    getTableRowByKey<Record<string, unknown>>('users', uid).catch(() => null),
  ]);

  if (!existingUser) {
    return {
      statusCode: 400,
      body: { error: 'User profile must exist before accepting an invitation.' },
    };
  }

  const existingRefTrainer =
    typeof existingUser.referralTrainerId === 'string' ? existingUser.referralTrainerId : '';
  const nowIso = new Date().toISOString();

  try {
    await upsertTableRow(
      'trainer_links',
      {
        trainerId: trainerUid,
        clientId: uid,
        clientName,
        trainerName,
        clientGoal,
        status: 'active',
        shareFood,
        shareWorkouts,
        shareWeight,
        sharePhotos,
        ...(!existingLink ? { attentionStatus: 'none', attentionReason: '' } : {}),
      },
      linkId
    );

    const userPatch: Record<string, unknown> = {
      activeTrainerId: trainerUid,
      onboardingCompleted: true,
      onboardingSource: 'trainer_assigned',
      trainerAcceptedAt: nowIso,
    };
    if (!existingRefTrainer) {
      userPatch.referralTrainerId = trainerUid;
    }
    if (inviteId) {
      userPatch.acceptedInviteId = inviteId;
    }
    await updateTableRow('users', uid, userPatch);

    if (inviteId && isSafeDocId(inviteId) && !alreadyAcceptedByMe) {
      await updateTableRow('pending_invites', inviteId, {
        status: 'accepted',
        acceptedBy: uid,
        acceptedAt: nowIso,
      });

      const previewCandidates = [inviteId, inviteToken].filter((v) => v && isSafeDocId(v));
      for (const pid of previewCandidates) {
        const pDoc = await getTableRowByKey<Record<string, unknown>>('invite_previews', pid).catch(
          () => null
        );
        if (pDoc && pDoc.status === 'pending') {
          await updateTableRow('invite_previews', pid, {
            status: 'accepted',
          });
        }
      }
    }
  } catch (err) {
    console.error('Supabase commit in /api/invites/accept failed:', err);
    return {
      statusCode: 502,
      body: { error: 'Could not finalize trainer invite connection.' },
    };
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      trainerUid,
      trainerName,
      inviteId: inviteId || undefined,
      trainerLink: {
        id: linkId,
        trainerId: trainerUid,
        clientId: uid,
        clientName,
        trainerName,
        clientGoal,
        status: 'active',
        shareFood,
        shareWorkouts,
        shareWeight,
        sharePhotos,
      },
    },
  };
}

export async function authorizeTrainerClientAccess(params: {
  trainerUid: string;
  clientId: string;
  scope?: ShareScope;
  authHeader?: string;
}) {
  const access = await verifyTrainerClientRelationship({
    trainerId: params.trainerUid,
    clientId: params.clientId,
    requiredScope: params.scope,
    authHeader: params.authHeader,
  });
  if (!access.allowed) {
    return {
      statusCode: 403,
      body: {
        allowed: false,
        reason: access.reason,
        error:
          access.reason === 'sharing_disabled'
            ? 'Client has not enabled sharing for this category.'
            : 'Active trainer-client relationship is required.',
      },
    };
  }
  return {
    statusCode: 200,
    body: {
      allowed: true,
      linkId: access.linkId,
      sharing: access.sharing,
    },
  };
}

function queryFieldEq(col: string, val: string | boolean): TableQueryFilter {
  return { col, op: 'eq', val };
}

async function queryTrainerScopedDocs<T>(params: {
  collectionId: string;
  filters: TableQueryFilter[];
  limit?: number;
}): Promise<T[]> {
  try {
    return await queryTableRows<T>(params.collectionId, params.filters, params.limit || 180);
  } catch {
    return [];
  }
}

export function formatTrainerIntelligencePromptInputs(report: TrainerClientIntelligenceReport, chatThread: ChatThread | null) {
  const s = report.sections;
  const deterministicSummaryBlock = [
    `- Current Status (${s.currentStatus.periodLabel}): ${s.currentStatus.summary}`,
    `- Nutrition Adherence (${s.nutritionAdherence.periodLabel}): ${s.nutritionAdherence.summary}`,
    `- Workout Adherence (${s.workoutAdherence.periodLabel}): ${s.workoutAdherence.summary}`,
    `- Weight & Measurements (${s.weightMeasurementTrends.periodLabel}): ${s.weightMeasurementTrends.summary}`,
    `- Strength Progression (${s.strengthProgression.periodLabel}): ${s.strengthProgression.summary}`,
    `- Recovery Observations (${s.recoveryObservations.periodLabel}): ${s.recoveryObservations.summary}`,
    `- Positive Developments: ${s.positiveDevelopments.items.join(' | ') || s.positiveDevelopments.summary}`,
    `- Potential Problems: ${s.potentialProblems.items.join(' | ') || s.potentialProblems.summary}`,
  ].join('\n');

  const c = report.comparisons;
  const comparisonsBlock = [
    `- This 7d (${c.thisWeekVsLastWeek.periodCurrentLabel}) vs Prior 7d (${c.thisWeekVsLastWeek.periodPreviousLabel}): workouts ${c.thisWeekVsLastWeek.workoutsCurrent ?? 'hidden'} vs ${c.thisWeekVsLastWeek.workoutsPrevious ?? 'hidden'}; volume ${c.thisWeekVsLastWeek.volumeCurrentKg ?? 'hidden'} kg vs ${c.thisWeekVsLastWeek.volumePreviousKg ?? 'hidden'} kg; food days ${c.thisWeekVsLastWeek.foodLoggedDaysCurrent ?? 'hidden'} vs ${c.thisWeekVsLastWeek.foodLoggedDaysPrevious ?? 'hidden'}.`,
    `- Last 28d (${c.last28VsPrevious28.periodCurrentLabel}) vs Prior 28d (${c.last28VsPrevious28.periodPreviousLabel}): baseline available=${c.last28VsPrevious28.hasPriorBaseline}; workouts ${c.last28VsPrevious28.workoutsCurrent ?? 'hidden'} vs ${c.last28VsPrevious28.workoutsPrevious ?? 'hidden'}.`,
    `- Workout Plan Comparison: ${c.workoutPlanComparison.summary}`,
    `- Nutrition vs Targets: ${c.nutritionVsTargets.summary}`,
    `- Weight & Measurements: ${c.weightAndMeasurements.summary}`,
  ].join('\n');

  const recentChatSnippet = chatThread
    ? `${chatThread.unreadForTrainer || 0} unread for trainer${chatThread.lastMessage ? `; lastMessage: "${chatThread.lastMessage.slice(0, 120)}"` : ''}`
    : undefined;

  return {
    deterministicSummaryBlock,
    comparisonsBlock,
    recentChatSnippet,
  };
}

export interface TrainerIntelligenceServiceDeps {
  verifyAccess?: typeof verifyTrainerClientRelationship;
  fetchDoc?: (table: string, id: string) => Promise<Record<string, unknown> | null>;
  queryDocs?: typeof queryTrainerScopedDocs;
  executeAi?: typeof executeStructuredAiTask;
}

export async function generateTrainerClientIntelligence(params: {
  trainerUid: string;
  authHeader?: string;
  body: unknown;
  deps?: TrainerIntelligenceServiceDeps;
}) {
  const reqVal = validateTrainerClientIntelligenceRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }
  if (!params.authHeader) {
    return { statusCode: 401, body: { error: 'Authentication required.' } };
  }

  const verifyAccess = params.deps?.verifyAccess || verifyTrainerClientRelationship;
  const fetchDoc =
    params.deps?.fetchDoc ||
    ((table: string, id: string) => getTableRowByKey<Record<string, unknown>>(table, id));
  const queryDocs = params.deps?.queryDocs || queryTrainerScopedDocs;
  const executeAi: typeof executeStructuredAiTask = params.deps?.executeAi || executeStructuredAiTask;

  const clientId = reqVal.data.clientId;
  const todayIso = reqVal.data.localDate || todayIsoUtc();

  const access = await verifyAccess({
    trainerId: params.trainerUid,
    clientId,
    authHeader: params.authHeader,
  });

  if (!access.allowed || !access.linkId || !access.sharing) {
    return {
      statusCode: 403,
      body: {
        error: 'Active trainer-client relationship is required for AI client intelligence.',
        reason: access.reason || 'not_linked',
      },
    };
  }

  const linkDecoded = (await fetchDoc('trainerLinks', access.linkId).catch(() => null)) || {};
  const link: TrainerLink = {
    id: access.linkId,
    trainerId: params.trainerUid,
    trainerName: String(linkDecoded.trainerName || 'Trainer'),
    clientId,
    clientName: String(linkDecoded.clientName || 'Client'),
    clientGoal: typeof linkDecoded.clientGoal === 'string' ? linkDecoded.clientGoal : 'General fitness',
    status: 'active',
    shareFood: access.sharing.shareFood,
    shareWorkouts: access.sharing.shareWorkouts,
    shareWeight: access.sharing.shareWeight,
    sharePhotos: access.sharing.sharePhotos,
    dismissedAlerts: Array.isArray(linkDecoded.dismissedAlerts)
      ? (linkDecoded.dismissedAlerts as string[])
      : [],
  };

  // Query ONLY client-shared collections permitted by sharing toggles.
  // PRIVACY INVARIANT: private trainer_notes are NEVER queried or included in AI prompts.
  const [meals, workouts, progressLogs, checkIns, adherence, workoutPlans, dietPlans, chatThreads] =
    await Promise.all([
      link.shareFood
        ? queryDocs<MealLog>({
            collectionId: 'mealLogs',
            filters: [
              queryFieldEq('userId', clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 180,
          })
        : Promise.resolve([]),
      link.shareWorkouts
        ? queryDocs<WorkoutSession>({
            collectionId: 'workoutSessions',
            filters: [
              queryFieldEq('userId', clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 90,
          })
        : Promise.resolve([]),
      link.shareWeight
        ? queryDocs<ProgressLog>({
            collectionId: 'progressLogs',
            filters: [
              queryFieldEq('userId', clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 90,
          })
        : Promise.resolve([]),
      link.shareWeight || link.sharePhotos
        ? queryDocs<WeeklyCheckIn>({
            collectionId: 'weeklyCheckIns',
            filters: [
              queryFieldEq('userId', clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 20,
          })
        : Promise.resolve([]),
      link.shareFood || link.shareWorkouts
        ? queryDocs<DailyAdherence>({
            collectionId: 'dailyAdherence',
            filters: [
              queryFieldEq('userId', clientId),
              queryFieldEq('trainerId', params.trainerUid),
              queryFieldEq('sharedWithTrainer', true),
            ],
            limit: 60,
          })
        : Promise.resolve([]),
      queryDocs<WorkoutPlan>({
        collectionId: 'workoutPlans',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
        limit: 15,
      }),
      queryDocs<DietPlan>({
        collectionId: 'dietPlans',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
        limit: 15,
      }),
      queryDocs<ChatThread>({
        collectionId: 'chatThreads',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
        limit: 2,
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
    todayIso,
  });

  const sharedScopesUsed = [
    link.shareFood && 'food',
    link.shareWorkouts && 'workouts',
    link.shareWeight && 'weight',
    link.sharePhotos && 'photos',
  ].filter(Boolean) as string[];

  const promptInputs = formatTrainerIntelligencePromptInputs(report, chatThreads[0] || null);
  const prompt = buildTrainerClientIntelligencePrompt({
    clientName: report.clientName,
    clientGoal: report.clientGoal,
    todayIso,
    sharedScopes: sharedScopesUsed,
    hiddenScopes: report.hiddenScopes,
    deterministicSummaryBlock: promptInputs.deterministicSummaryBlock,
    comparisonsBlock: promptInputs.comparisonsBlock,
    missingDataNotices: report.missingDataSummary,
    recentChatSnippet: promptInputs.recentChatSnippet,
  });

  const aiResult = await executeAi({
    task: 'trainer_client_intelligence',
    uid: params.trainerUid,
    trainerId: params.trainerUid,
    targetUserId: clientId,
    authHeader: params.authHeader,
    promptVersion: AI_PROMPT_VERSIONS.trainer_client_intelligence,
    enforceWeeklyQuota: false,
    rateLimit: {
      bucketPrefix: 'trainer_client_intel',
      maxRequests: 20,
      windowMs: 60_000,
      limitMessage: (sec) => `Please wait ${sec}s before generating another client brief.`,
    },
    fallbackErrorMessage: 'Could not generate AI Client Intelligence brief right now.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: prompt.text,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.3,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              executiveSummary: { type: Type.STRING },
              keyEvidencePoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedCoachingMoves: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                    periodAndEvidence: { type: Type.STRING },
                  },
                  required: ['title', 'detail', 'periodAndEvidence'],
                },
              },
              suggestedFollowUpMessages: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'headline',
              'executiveSummary',
              'keyEvidencePoints',
              'recommendedCoachingMoves',
              'suggestedFollowUpMessages',
            ],
          },
        },
      }),
    validateAndTransform: (rawParsed) => validateTrainerAiBriefResponse(rawParsed),
  });

  const aiBrief: TrainerAiClientBrief = {
    isAiGenerated: true,
    advisoryOnly: true,
    privateNotesExcluded: true,
    disclaimer:
      'AI coaching suggestions only — generated exclusively from client-shared data (private trainer notes excluded). Trainer makes all final coaching decisions.',
    clientId,
    generatedAt: new Date().toISOString(),
    headline: aiResult.data.headline,
    executiveSummary: aiResult.data.executiveSummary,
    sharedScopesUsed,
    hiddenScopes: report.hiddenScopes,
    missingDataNotices: report.missingDataSummary,
    keyEvidencePoints: aiResult.data.keyEvidencePoints,
    recommendedCoachingMoves: aiResult.data.recommendedCoachingMoves,
    suggestedFollowUpMessages: aiResult.data.suggestedFollowUpMessages,
  };

  return {
    statusCode: 200,
    body: {
      brief: aiBrief,
      report,
      usage: aiResult.usage,
    },
  };
}

