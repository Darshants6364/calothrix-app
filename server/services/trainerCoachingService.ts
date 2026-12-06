import {
  validateInviteAcceptRequest,
  type InviteValidateRequestContract,
  type ShareScope,
} from '../../src/shared/contracts/index.ts';
import {
  commitFirestoreWritesRest,
  fetchFirestoreDocRest,
  firestoreDocResourceName,
  isSafeDocId,
  parseFirestoreString,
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
