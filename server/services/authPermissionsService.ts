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
import type { TrainerLink, UserProfile } from '../../src/types/calotrix.ts';
import { getTableRowByKey, isSafeDocId } from '../config/supabaseStore.ts';
import { evaluateEntitlements } from './billingService.ts';

export { type AuthRequest };
export const requireAuth = baseRequireAuth;

export async function checkAdminDocWithCallerToken(
  uid: string,
  _authHeader?: string
): Promise<boolean> {
  if (!uid || !isSafeDocId(uid)) return false;
  try {
    const row = await getTableRowByKey<{ uid: string }>('admins', uid);
    return Boolean(row);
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
    res.status(403).json({ error: 'Admin access denied. Requires an admins/{uid} record.' });
    return;
  }
  next();
}

export async function readCallerSafetyProfile(
  uid: string,
  _authHeader?: string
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
  if (!uid || !isSafeDocId(uid)) return defaults;

  try {
    const profile = await getTableRowByKey<UserProfile>('users', uid);
    if (!profile) return defaults;
    const evaluated = evaluateEntitlements({
      profile: {
        uid,
        isPro: profile.isPro === true,
        proPlan: profile.proPlan || 'free',
        proTrialUsed: profile.proTrialUsed === true,
        proTrialExpiresAt: profile.proTrialExpiresAt,
        proPaymentRef: profile.proPaymentRef,
        proPlanSource: profile.proPlanSource,
        activeTrainerId: profile.activeTrainerId,
      },
      hasActiveTrainer: Boolean(profile.activeTrainerId),
    });
    const validated = validateUserFitnessProfile({
      uid,
      isPro: evaluated.isPro,
      sex: profile.sex || 'other',
      birthYear: typeof profile.birthYear === 'number' ? profile.birthYear : null,
      calorieTarget: typeof profile.calorieTarget === 'number' ? profile.calorieTarget : null,
      timezone: profile.timezone || 'Asia/Kolkata',
      goal: profile.goal || undefined,
      progressRate: profile.progressRate || undefined,
      activityLevel: profile.activityLevel || undefined,
      trainingType: profile.trainingType || undefined,
      trainingDaysPerWeek:
        typeof profile.trainingDaysPerWeek === 'number' ? profile.trainingDaysPerWeek : null,
      workoutDurationMin:
        typeof profile.workoutDurationMin === 'number' ? profile.workoutDurationMin : null,
      weightKg: typeof profile.weightKg === 'number' ? profile.weightKg : null,
      heightCm: typeof profile.heightCm === 'number' ? profile.heightCm : null,
      bodyFatPct: typeof profile.bodyFatPct === 'number' ? profile.bodyFatPct : null,
      trainingPlace: profile.trainingPlace || '',
      injuries: profile.injuries || '',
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
  const { trainerId, clientId, requiredScope } = params;
  if (!isSafeDocId(trainerId) || !isSafeDocId(clientId) || trainerId === clientId) {
    return { allowed: false, reason: 'invalid_ids' };
  }
  const linkId = `${trainerId}_${clientId}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  const link = await getTableRowByKey<TrainerLink>('trainer_links', linkId).catch(() => null);

  if (!link) {
    return { allowed: false, reason: 'not_linked', linkId };
  }

  if (link.status !== 'active') {
    return { allowed: false, reason: 'link_inactive', linkId };
  }

  const sharing = {
    shareFood: link.shareFood === true,
    shareWorkouts: link.shareWorkouts === true,
    shareWeight: link.shareWeight === true,
    sharePhotos: link.sharePhotos === true,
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
