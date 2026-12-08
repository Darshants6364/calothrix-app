import type express from 'express';
import {
  requireAuth as baseRequireAuth,
  type AuthRequest,
} from '../../src/middleware/auth.ts';
import {
  validateUserFitnessProfile,
  type ShareScope,
  type UserFitnessProfileContract,
} from '../../src/shared/contracts/index.ts';
import {
  fetchFirestoreDocRest,
  isSafeDocId,
  parseFirestoreBool,
  parseFirestoreInt,
  parseFirestoreString,
  parseFirestoreTimestampIso,
} from '../config/firebaseRest.ts';
import { evaluateEntitlements } from './billingService.ts';

export { type AuthRequest };
export const requireAuth = baseRequireAuth;

export async function checkAdminDocWithCallerToken(
  uid: string,
  authHeader?: string
): Promise<boolean> {
  if (!uid || !authHeader || !isSafeDocId(uid)) return false;
  try {
    const doc = await fetchFirestoreDocRest('admins', uid, authHeader);
    return doc.exists;
  } catch {
    return false;
  }
}

export async function requireAdmin(
  req: AuthRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const isAdmin = await checkAdminDocWithCallerToken(uid, req.headers.authorization);
  if (!isAdmin) {
    res.status(403).json({ error: 'Admin access denied. Requires an admins/{uid} document.' });
    return;
  }
  next();
}

export async function readCallerSafetyProfile(
  uid: string,
  authHeader?: string
): Promise<UserFitnessProfileContract> {
  const defaults: UserFitnessProfileContract = {
    isPro: false,
    sex: 'other',
    birthYear: null,
    calorieTarget: null,
    timezone: 'Asia/Kolkata',
    trainingDaysPerWeek: null,
    workoutDurationMin: null,
    weightKg: null,
    heightCm: null,
    bodyFatPct: null,
    trainingPlace: '',
    injuries: '',
  };
  if (!authHeader || !uid || !isSafeDocId(uid)) return defaults;

  try {
    const doc = await fetchFirestoreDocRest('users', uid, authHeader);
    if (!doc.exists) return defaults;
    const f = doc.fields;
    const evaluated = evaluateEntitlements({
      profile: {
        uid,
        isPro: parseFirestoreBool(f.isPro) === true,
        proPlan: (parseFirestoreString(f.proPlan) as 'free' | 'monthly' | 'yearly') || 'free',
        proTrialUsed: parseFirestoreBool(f.proTrialUsed) === true,
        proTrialExpiresAt: parseFirestoreTimestampIso(f.proTrialExpiresAt) || undefined,
        proPaymentRef: parseFirestoreString(f.proPaymentRef) || undefined,
        proPlanSource: (parseFirestoreString(f.proPlanSource) as 'trial' | 'razorpay' | 'admin' | 'trainer_perks') || undefined,
        activeTrainerId: parseFirestoreString(f.activeTrainerId) || undefined,
      },
    });
    const validated = validateUserFitnessProfile({
      uid,
      isPro: evaluated.isPro,
      sex: parseFirestoreString(f.sex) || 'other',
      birthYear: parseFirestoreInt(f.birthYear),
      calorieTarget: parseFirestoreInt(f.calorieTarget),
      timezone: parseFirestoreString(f.timezone) || 'Asia/Kolkata',
      goal: parseFirestoreString(f.goal) || undefined,
      progressRate: parseFirestoreString(f.progressRate) || undefined,
      activityLevel: parseFirestoreString(f.activityLevel) || undefined,
      trainingType: parseFirestoreString(f.trainingType) || undefined,
      trainingDaysPerWeek: parseFirestoreInt(f.trainingDaysPerWeek),
      workoutDurationMin: parseFirestoreInt(f.workoutDurationMin),
      weightKg: parseFirestoreInt(f.weightKg),
      heightCm: parseFirestoreInt(f.heightCm),
      bodyFatPct: parseFirestoreInt(f.bodyFatPct),
      trainingPlace: parseFirestoreString(f.trainingPlace),
      injuries: parseFirestoreString(f.injuries),
    });
    return validated.ok ? validated.data : defaults;
  } catch {
    return defaults;
  }
}

export interface TrainerClientAccessCheck {
  allowed: boolean;
  reason?: 'invalid_ids' | 'not_linked' | 'link_inactive' | 'sharing_disabled';
  linkId?: string;
  sharing?: {
    shareFood: boolean;
    shareWorkouts: boolean;
    shareWeight: boolean;
    sharePhotos: boolean;
  };
}

const SHARE_FIELD_BY_SCOPE: Record<
  ShareScope,
  'shareFood' | 'shareWorkouts' | 'shareWeight' | 'sharePhotos'
> = {
  food: 'shareFood',
  workouts: 'shareWorkouts',
  weight: 'shareWeight',
  photos: 'sharePhotos',
};

export async function verifyTrainerClientRelationship(params: {
  trainerId: string;
  clientId: string;
  requiredScope?: ShareScope;
  authHeader?: string;
}): Promise<TrainerClientAccessCheck> {
  const { trainerId, clientId, requiredScope, authHeader } = params;
  if (!isSafeDocId(trainerId) || !isSafeDocId(clientId) || trainerId === clientId) {
    return { allowed: false, reason: 'invalid_ids' };
  }
  const linkId = `${trainerId}_${clientId}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  const doc = await fetchFirestoreDocRest('trainerLinks', linkId, authHeader).catch(() => ({
    exists: false,
    fields: {} as Record<string, Record<string, unknown>>,
  }));

  if (!doc.exists) {
    return { allowed: false, reason: 'not_linked', linkId };
  }

  const status = parseFirestoreString(doc.fields.status);
  if (status !== 'active') {
    return { allowed: false, reason: 'link_inactive', linkId };
  }

  const sharing = {
    shareFood: parseFirestoreBool(doc.fields.shareFood) === true,
    shareWorkouts: parseFirestoreBool(doc.fields.shareWorkouts) === true,
    shareWeight: parseFirestoreBool(doc.fields.shareWeight) === true,
    sharePhotos: parseFirestoreBool(doc.fields.sharePhotos) === true,
  };

  if (requiredScope) {
    const field = SHARE_FIELD_BY_SCOPE[requiredScope];
    if (!sharing[field]) {
      return { allowed: false, reason: 'sharing_disabled', linkId, sharing };
    }
  }

  return { allowed: true, linkId, sharing };
}

export function isOwnerOrAdminCaller(callerUid: string | undefined, targetUid: string, isAdmin: boolean): boolean {
  if (!callerUid || !targetUid) return false;
  return callerUid === targetUid || isAdmin;
}
