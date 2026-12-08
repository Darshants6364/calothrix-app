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
  commitFirestoreWritesRest,
  decodeFirestoreFields,
  fetchFirestoreDocRest,
  firestoreDocResourceName,
  isSafeDocId,
  parseFirestoreString,
  runFirestoreQueryRest,
  type FirestoreFields,
} from '../config/firebaseRest.ts';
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
    const preview = await fetchFirestoreDocRest('invitePreviews', candidateId).catch(() => ({
      exists: false,
      fields: {} as Record<string, Record<string, unknown>>,
    }));
    if (preview.exists) {
      const f = preview.fields;
      const status = parseFirestoreString(f.status) || 'pending';
      const expiresAt = parseFirestoreString(f.expiresAt) || undefined;
      const trainerUid = parseFirestoreString(f.trainerUid);
      const trainerName = parseFirestoreString(f.trainerName) || 'Your Trainer';
      const trainerPhotoUrl = parseFirestoreString(f.trainerPhotoUrl) || undefined;
      const specialty = parseFirestoreString(f.specialty) || undefined;
      const referralCode = parseFirestoreString(f.referralCode) || parsed.code;
      const inviteId = parseFirestoreString(f.inviteId) || candidateId;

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
    const codeDoc = await fetchFirestoreDocRest('trainerCodes', parsed.code).catch(() => ({
      exists: false,
      fields: {} as Record<string, Record<string, unknown>>,
    }));
    if (codeDoc.exists) {
      const f = codeDoc.fields;
      return {
        statusCode: 200,
        body: {
          valid: true,
          type: 'trainer_code',
          referralCode: parseFirestoreString(f.code) || parsed.code,
          trainerUid: parseFirestoreString(f.trainerUid),
          trainerName: parseFirestoreString(f.trainerName) || 'Your Trainer',
          trainerPhotoUrl: parseFirestoreString(f.trainerPhotoUrl) || undefined,
          specialty: parseFirestoreString(f.specialty) || undefined,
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

  const { uid, authHeader } = params;
  const input = reqVal.data;
  const inviteId = input.inviteId || '';
  let referralCode = input.code || '';
  let trainerUid = '';
  let trainerName = 'Trainer';
  let inviteToken = '';
  let alreadyAcceptedByMe = false;

  if (inviteId && isSafeDocId(inviteId)) {
    const invDoc = await fetchFirestoreDocRest('pendingInvites', inviteId, authHeader);
    if (invDoc.exists) {
      const f = invDoc.fields;
      trainerUid = parseFirestoreString(f.trainerId);
      trainerName = parseFirestoreString(f.trainerName) || 'Trainer';
      referralCode = parseFirestoreString(f.referralCode) || referralCode;
      inviteToken = parseFirestoreString(f.inviteToken);
      const status = parseFirestoreString(f.status) || 'pending';
      const expiresAt = parseFirestoreString(f.expiresAt);
      const acceptedBy = parseFirestoreString(f.acceptedBy);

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
    const codeDoc = await fetchFirestoreDocRest('trainerCodes', referralCode, authHeader);
    if (codeDoc.exists) {
      trainerUid = parseFirestoreString(codeDoc.fields.trainerUid);
      trainerName = parseFirestoreString(codeDoc.fields.trainerName) || 'Trainer';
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
    fetchFirestoreDocRest('trainerLinks', linkId, authHeader).catch(() => ({
      exists: false,
      fields: {} as Record<string, Record<string, unknown>>,
    })),
    fetchFirestoreDocRest('users', uid, authHeader),
  ]);

  if (!existingUser.exists) {
    return {
      statusCode: 400,
      body: { error: 'User profile must exist before accepting an invitation.' },
    };
  }

  const existingRefTrainer = parseFirestoreString(existingUser.fields.referralTrainerId);
  const writes: Array<Record<string, unknown>> = [];

  if (existingLink.exists) {
    writes.push({
      update: {
        name: firestoreDocResourceName(`trainerLinks/${linkId}`),
        fields: {
          trainerId: { stringValue: trainerUid },
          clientId: { stringValue: uid },
          clientName: { stringValue: clientName },
          trainerName: { stringValue: trainerName },
          clientGoal: { stringValue: clientGoal },
          status: { stringValue: 'active' },
          shareFood: { booleanValue: shareFood },
          shareWorkouts: { booleanValue: shareWorkouts },
          shareWeight: { booleanValue: shareWeight },
          sharePhotos: { booleanValue: sharePhotos },
        },
      },
      updateMask: {
        fieldPaths: [
          'status',
          'shareFood',
          'shareWorkouts',
          'shareWeight',
          'sharePhotos',
          'clientName',
          'clientGoal',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: true },
    });
  } else {
    writes.push({
      update: {
        name: firestoreDocResourceName(`trainerLinks/${linkId}`),
        fields: {
          trainerId: { stringValue: trainerUid },
          clientId: { stringValue: uid },
          clientName: { stringValue: clientName },
          trainerName: { stringValue: trainerName },
          clientGoal: { stringValue: clientGoal },
          status: { stringValue: 'active' },
          shareFood: { booleanValue: shareFood },
          shareWorkouts: { booleanValue: shareWorkouts },
          shareWeight: { booleanValue: shareWeight },
          sharePhotos: { booleanValue: sharePhotos },
          attentionStatus: { stringValue: 'none' },
          attentionReason: { stringValue: '' },
        },
      },
      updateMask: {
        fieldPaths: [
          'trainerId',
          'clientId',
          'clientName',
          'trainerName',
          'clientGoal',
          'status',
          'shareFood',
          'shareWorkouts',
          'shareWeight',
          'sharePhotos',
          'attentionStatus',
          'attentionReason',
        ],
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
      currentDocument: { exists: false },
    });
  }

  const userFields: Record<string, unknown> = {
    activeTrainerId: { stringValue: trainerUid },
    onboardingCompleted: { booleanValue: true },
    onboardingSource: { stringValue: 'trainer_assigned' },
  };
  const userFieldPaths = ['activeTrainerId', 'onboardingCompleted', 'onboardingSource'];
  if (!existingRefTrainer) {
    userFields.referralTrainerId = { stringValue: trainerUid };
    userFieldPaths.push('referralTrainerId');
  }
  if (inviteId) {
    userFields.acceptedInviteId = { stringValue: inviteId };
    userFieldPaths.push('acceptedInviteId');
  }

  writes.push({
    update: {
      name: firestoreDocResourceName(`users/${uid}`),
      fields: userFields,
    },
    updateMask: { fieldPaths: userFieldPaths },
    updateTransforms: [
      { fieldPath: 'trainerAcceptedAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ],
    currentDocument: { exists: true },
  });

  if (inviteId && isSafeDocId(inviteId) && !alreadyAcceptedByMe) {
    writes.push({
      update: {
        name: firestoreDocResourceName(`pendingInvites/${inviteId}`),
        fields: {
          status: { stringValue: 'accepted' },
          acceptedBy: { stringValue: uid },
        },
      },
      updateMask: { fieldPaths: ['status', 'acceptedBy'] },
      updateTransforms: [{ fieldPath: 'acceptedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: true },
    });

    const previewCandidates = [inviteId, inviteToken].filter((v) => v && isSafeDocId(v));
    for (const pid of previewCandidates) {
      const pDoc = await fetchFirestoreDocRest('invitePreviews', pid, authHeader).catch(() => ({
        exists: false,
        fields: {} as Record<string, Record<string, unknown>>,
      }));
      if (pDoc.exists && parseFirestoreString(pDoc.fields.status) === 'pending') {
        writes.push({
          update: {
            name: firestoreDocResourceName(`invitePreviews/${pid}`),
            fields: {
              status: { stringValue: 'accepted' },
            },
          },
          updateMask: { fieldPaths: ['status'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        });
      }
    }
  }

  const commitRes = await commitFirestoreWritesRest(writes, authHeader);
  if (!commitRes.ok) {
    console.error('Firestore commit in /api/invites/accept failed:', commitRes.status, commitRes.errorText);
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

async function queryTrainerScopedDocs<T>(params: {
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
        limit: params.limit || 180,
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
  fetchDoc?: typeof fetchFirestoreDocRest;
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
  const fetchDoc = params.deps?.fetchDoc || fetchFirestoreDocRest;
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

  const linkDoc = await fetchDoc('trainerLinks', access.linkId, params.authHeader).catch(() => ({
    exists: false,
    fields: {} as FirestoreFields,
  }));
  const linkDecoded = linkDoc.exists ? decodeFirestoreFields(linkDoc.fields) : {};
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
  // PRIVACY INVARIANT: private trainerNotes are NEVER queried or included in AI prompts.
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
            authHeader: params.authHeader,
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
            authHeader: params.authHeader,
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
            authHeader: params.authHeader,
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
            authHeader: params.authHeader,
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
            authHeader: params.authHeader,
          })
        : Promise.resolve([]),
      queryDocs<WorkoutPlan>({
        collectionId: 'workoutPlans',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
        limit: 15,
        authHeader: params.authHeader,
      }),
      queryDocs<DietPlan>({
        collectionId: 'dietPlans',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
        limit: 15,
        authHeader: params.authHeader,
      }),
      queryDocs<ChatThread>({
        collectionId: 'chatThreads',
        filters: [queryFieldEq('trainerId', params.trainerUid), queryFieldEq('clientId', clientId)],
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

