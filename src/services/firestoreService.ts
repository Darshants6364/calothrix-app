import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { trackEvent } from '../lib/analytics.ts';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import { ApiClientError, acceptInviteApi, validateInviteApi } from './api/index.ts';
import {
  AiAssistantDraft,
  AiAssistantDraftStatus,
  AiAssistantMessage,
  AiAssistantTopicFocus,
  AiScanLog,
  AppNotification,
  BLUEPRINT_LIMITS,
  ChatMessage,
  ChatThread,
  CommissionEntry,
  DEFAULT_NOTIFICATION_PREFS,
  DietPlan,
  DPDP_CONSENT_VERSION,
  ExerciseDef,
  FoodItem,
  InviteValidationResult,
  MealLog,
  NotificationCategory,
  PendingInvite,
  ProgressLog,
  Recipe,
  SavedMeal,
  TrainerCodeEntry,
  TrainerCopilotDietDraftPayload,
  TrainerCopilotDraft,
  TrainerCopilotWorkoutDraftPayload,
  TrainerEditPermission,
  TrainerLink,
  TrainerNote,
  UserPrivateInfo,
  UserProfile,
  WaterLog,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../types/calotrix.ts';
import { computeDailyAdherence, dailyAdherenceDocId } from '../utils/adherence.ts';
import { DEFAULT_TIMEZONE, todayDateIso } from '../utils/image.ts';
import { CALCULATION_VERSION } from '../utils/nutritionCalculator.ts';
import { deleteUserStorageMedia, syncStorageCheckInSharing } from './storageService.ts';

const clamp = (val: string | undefined, max: number): string =>
  (val || '').trim().slice(0, max);

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
}

// --- User Profile & Private PII ---
export async function fetchUserDocuments(
  uid: string
): Promise<{ profile: UserProfile | null; privateInfo: UserPrivateInfo | null }> {
  const userRef = doc(db, 'users', uid);
  const piiRef = doc(db, 'users', uid, 'private', 'pii');
  try {
    const [snap, piiSnap] = await Promise.all([getDoc(userRef), getDoc(piiRef)]);
    return {
      profile: snap.exists() ? (snap.data() as UserProfile) : null,
      privateInfo: piiSnap.exists() ? (piiSnap.data() as UserPrivateInfo) : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function createUserDocumentsWithConsent(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  version?: string;
}): Promise<{ profile: UserProfile; privateInfo: UserPrivateInfo }> {
  const userRef = doc(db, 'users', params.uid);
  const piiRef = doc(db, 'users', params.uid, 'private', 'pii');
  const consentVersion = clamp(params.version || DPDP_CONSENT_VERSION, 32);

  try {
    const [snap, piiSnap] = await Promise.all([getDoc(userRef), getDoc(piiRef)]);
    let profile: UserProfile;
    if (!snap.exists()) {
      const baseCode = clamp(
        params.displayName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'COACH',
        12
      );
      const code = `${baseCode}-${params.uid.slice(0, 4).toUpperCase()}`;
      const newProfile = {
        uid: params.uid,
        displayName: clamp(params.displayName || 'Calotrix User', BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
        photoUrl: clamp(params.photoUrl, 2000),
        role: 'client' as const,
        activeMode: 'client' as const,
        referralCode: code,
        appearance: 'dark' as const,
        units: 'metric' as const,
        onboardingCompleted: false,
        calorieTarget: 2200,
        proteinTarget: 140,
        carbsTarget: 250,
        fatTarget: 70,
        streakDays: 0,
        isPro: false,
        proPlan: 'free' as const,
        coachAlerts: true,
        activeTrainerId: '',
        notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
        timezone: DEFAULT_TIMEZONE,
        dpdpConsentAt: serverTimestamp(),
        dpdpConsentVersion: consentVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, newProfile);
      profile = { ...newProfile, dpdpConsentAt: new Date() };
    } else {
      const existing = snap.data() as UserProfile;
      if (!existing.dpdpConsentAt) {
        await updateDoc(userRef, {
          dpdpConsentAt: serverTimestamp(),
          dpdpConsentVersion: consentVersion,
          updatedAt: serverTimestamp(),
        });
      }
      profile = {
        ...existing,
        dpdpConsentAt: existing.dpdpConsentAt || new Date(),
        dpdpConsentVersion: existing.dpdpConsentVersion || consentVersion,
      };
    }

    let privateInfo: UserPrivateInfo;
    if (!piiSnap.exists()) {
      const newPii = {
        uid: params.uid,
        email: clamp(params.email || 'user@calotrix.app', 200),
        payoutUpi: '',
        phone: '',
        updatedAt: serverTimestamp(),
      };
      await setDoc(piiRef, newPii);
      privateInfo = newPii;
    } else {
      privateInfo = piiSnap.data() as UserPrivateInfo;
    }

    return { profile, privateInfo };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Partial<Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const allowed = [
      'displayName', 'photoUrl', 'role', 'activeMode', 'referralCode', 'referralTrainerId',
      'trainerBio', 'appearance', 'units', 'onboardingCompleted', 'onboardingSource', 'goal',
      'progressRate', 'activityLevel', 'trainingType', 'workoutDurationMin', 'dailyStepsAvg',
      'bodyFatPct', 'birthYear', 'sex', 'weightKg', 'targetWeightKg', 'heightCm', 'dietType',
      'trainingPlace', 'trainingDaysPerWeek', 'injuries', 'bmr', 'tdee', 'calorieTarget',
      'proteinTarget', 'carbsTarget', 'fatTarget', 'fiberTargetG', 'calculationVersion',
      'acceptedInviteId', 'trainerAcceptedAt', 'streakDays', 'isPro', 'proPlan', 'coachAlerts',
      'activeTrainerId', 'mealSlots', 'waterGoalMl', 'restTimerMuted', 'notificationPrefs',
      'timezone', 'dpdpConsentAt', 'dpdpConsentVersion', 'experienceLevel',
      'equipmentProfile', 'preferredWorkoutDays', 'musclePriorities',
      'foodAllergies', 'dislikedFoods', 'availableIngredients', 'budgetPreference',
      'dailyFoodBudgetInr', 'nutritionExperienceLevel', 'mealsPerDayPreference',
    ];
    for (const key of allowed) {
      if (key in updates && (updates as Record<string, unknown>)[key] !== undefined) {
        const val = (updates as Record<string, unknown>)[key];
        if (key === 'referralTrainerId' && val === uid) {
          continue;
        }
        if (key === 'preferredWorkoutDays' && Array.isArray(val)) {
          clean[key] = val.slice(0, 7).map((d) => clamp(String(d), 20)).filter(Boolean);
          continue;
        }
        if (key === 'musclePriorities' && Array.isArray(val)) {
          clean[key] = val.slice(0, 8).map((m) => clamp(String(m), 40)).filter(Boolean);
          continue;
        }
        if (key === 'foodAllergies' && Array.isArray(val)) {
          clean[key] = val.slice(0, 15).map((a) => clamp(String(a), 32)).filter(Boolean);
          continue;
        }
        if (key === 'dislikedFoods' && Array.isArray(val)) {
          clean[key] = val.slice(0, 25).map((d) => clamp(String(d), 40)).filter(Boolean);
          continue;
        }
        if (key === 'availableIngredients' && Array.isArray(val)) {
          clean[key] = val.slice(0, 30).map((s) => clamp(String(s), 40)).filter(Boolean);
          continue;
        }
        if (key === 'dailyFoodBudgetInr') {
          const b = Math.round(Number(val));
          if (Number.isFinite(b) && b >= 50 && b <= 5000) clean[key] = b;
          continue;
        }
        if (key === 'mealsPerDayPreference') {
          const m = Math.round(Number(val));
          if (Number.isFinite(m) && m >= 2 && m <= 7) clean[key] = m;
          continue;
        }
        if (key === 'waterGoalMl') {
          clean[key] = Math.max(500, Math.min(8000, Math.round(Number(val) || 3200)));
          continue;
        }
        if (key === 'bodyFatPct') {
          const bf = Number(val);
          if (Number.isFinite(bf) && bf >= 3 && bf <= 70) {
            clean[key] = Number(bf.toFixed(1));
          }
          continue;
        }
        if (key === 'workoutDurationMin') {
          const dur = Math.round(Number(val));
          if (Number.isFinite(dur) && dur >= 0 && dur <= 360) clean[key] = dur;
          continue;
        }
        if (key === 'dailyStepsAvg') {
          const steps = Math.round(Number(val));
          if (Number.isFinite(steps) && steps >= 0 && steps <= 100000) clean[key] = steps;
          continue;
        }
        if (key === 'trainerAcceptedAt' && val === 'SERVER_TIMESTAMP') {
          clean[key] = serverTimestamp();
          continue;
        }
        clean[key] = val;
      }
    }
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function acceptDpdpConsent(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  version?: string;
}): Promise<{ profile: UserProfile; privateInfo: UserPrivateInfo; wasCreated: boolean }> {
  const userSnap = await getDoc(doc(db, 'users', params.uid));
  const wasCreated = !userSnap.exists();
  const res = await createUserDocumentsWithConsent(params);
  return { ...res, wasCreated };
}

export async function updatePrivateInfo(
  uid: string,
  updates: Partial<Pick<UserPrivateInfo, 'email' | 'payoutUpi' | 'phone'>>
): Promise<void> {
  const path = `users/${uid}/private/pii`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.email !== undefined) clean.email = clamp(updates.email, 200);
    if (updates.payoutUpi !== undefined) clean.payoutUpi = clamp(updates.payoutUpi, 100);
    if (updates.phone !== undefined) clean.phone = clamp(updates.phone, 30);
    await updateDoc(doc(db, 'users', uid, 'private', 'pii'), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Trainer Referral Codes & Linking ---
export async function publishTrainerCode(entry: TrainerCodeEntry): Promise<void> {
  const code = entry.code.trim().toUpperCase().replace(/[^A-Z0-9_\-]/g, '').slice(0, 32);
  if (code.length < 3) {
    throw new Error('Referral code must be at least 3 characters (letters, numbers, hyphen).');
  }
  const path = `trainerCodes/${code}`;
  try {
    const ref = doc(db, 'trainerCodes', code);
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data().trainerUid === entry.trainerUid) {
      await updateDoc(ref, {
        trainerName: clamp(entry.trainerName, 100),
        trainerPhotoUrl: clamp(entry.trainerPhotoUrl, 2000),
        specialty: clamp(entry.specialty, 120),
        updatedAt: serverTimestamp(),
      });
    } else if (!snap.exists()) {
      await setDoc(ref, {
        code,
        trainerUid: entry.trainerUid,
        trainerName: clamp(entry.trainerName, 100),
        trainerPhotoUrl: clamp(entry.trainerPhotoUrl, 2000),
        specialty: clamp(entry.specialty || 'Fat loss & strength coach', 120),
        updatedAt: serverTimestamp(),
      });
    } else {
      throw new Error('This referral code is already registered to another trainer.');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already registered')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function lookupTrainerByCode(code: string): Promise<TrainerCodeEntry | null> {
  const normalized = code.trim().toUpperCase();
  if (!BLUEPRINT_LIMITS.REFERRAL_CODE_REGEX.test(normalized)) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'trainerCodes', normalized));
    return snap.exists() ? (snap.data() as TrainerCodeEntry) : null;
  } catch {
    return null;
  }
}

export function parseInvitationInput(rawInput: string): {
  inviteId: string;
  code: string;
  rawToken: string;
} {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return { inviteId: '', code: '', rawToken: '' };

  let inviteId = '';
  let code = '';

  if (trimmed.includes('invite=') || trimmed.includes('coach=') || trimmed.includes('://') || trimmed.startsWith('/?')) {
    try {
      const normalizedUrl = trimmed.startsWith('http')
        ? trimmed
        : trimmed.startsWith('/')
          ? `https://calotrix.app${trimmed}`
          : `https://calotrix.app/?${trimmed.replace(/^\?/, '')}`;
      const url = new URL(normalizedUrl);
      inviteId = (url.searchParams.get('invite') || '').trim();
      code = (url.searchParams.get('coach') || '').trim().toUpperCase();
    } catch {
      // Fall back to regex extraction
      const invMatch = trimmed.match(/invite=([a-zA-Z0-9_\-]+)/);
      const coachMatch = trimmed.match(/coach=([a-zA-Z0-9_\-]+)/i);
      if (invMatch) inviteId = invMatch[1].trim();
      if (coachMatch) code = coachMatch[1].trim().toUpperCase();
    }
  } else {
    code = trimmed.toUpperCase();
  }

  return {
    inviteId,
    code,
    rawToken: trimmed,
  };
}

export async function validateInvitation(params: {
  rawInput?: string;
  inviteId?: string;
  code?: string;
  currentUid?: string;
}): Promise<InviteValidationResult> {
  const parsed = parseInvitationInput(params.rawInput || '');
  const inviteId = (params.inviteId || parsed.inviteId || '').trim();
  const code = (params.code || parsed.code || '').trim().toUpperCase();
  const rawToken = (parsed.rawToken || params.rawInput || '').trim();

  try {
    const data = await validateInviteApi({ inviteId, code, rawInput: rawToken });
    if (data && typeof data.valid === 'boolean') {
      if (data.valid && params.currentUid && data.trainerUid === params.currentUid) {
        return {
          ...data,
          valid: false,
          errorCode: 'self_referral',
          errorMessage: 'You cannot accept your own trainer invitation code.',
        };
      }
      return data;
    }
  } catch (err) {
    if (
      err instanceof ApiClientError &&
      err.payload &&
      typeof (err.payload as { valid?: unknown }).valid === 'boolean'
    ) {
      return err.payload as InviteValidationResult;
    }
    // Fallback to direct exact-ID Firestore lookup if API unavailable
  }

  // Fallback exact-ID lookup on non-PII invitePreviews or trainerCodes
  const candidatePreviewIds = Array.from(
    new Set([inviteId, rawToken, code].filter((v) => v && /^[a-zA-Z0-9_\-]{3,128}$/.test(v)))
  );
  for (const pid of candidatePreviewIds) {
    try {
      const snap = await getDoc(doc(db, 'invitePreviews', pid));
      if (snap.exists()) {
        const preview = snap.data() as Record<string, unknown>;
        const status = String(preview.status || 'pending');
        const expiresAt = typeof preview.expiresAt === 'string' ? preview.expiresAt : undefined;
        const trainerUid = String(preview.trainerUid || '');
        const base: InviteValidationResult = {
          valid: false,
          type: 'personal_invite',
          inviteId: String(preview.inviteId || pid),
          referralCode: String(preview.referralCode || code),
          trainerUid,
          trainerName: String(preview.trainerName || 'Trainer'),
          trainerPhotoUrl: typeof preview.trainerPhotoUrl === 'string' ? preview.trainerPhotoUrl : undefined,
          specialty: typeof preview.specialty === 'string' ? preview.specialty : undefined,
          expiresAt,
        };
        if (params.currentUid && trainerUid === params.currentUid) {
          return {
            ...base,
            errorCode: 'self_referral',
            errorMessage: 'You cannot accept your own trainer invitation code.',
          };
        }
        if (status === 'accepted') {
          return {
            ...base,
            errorCode: 'already_accepted',
            errorMessage: 'This invitation has already been accepted. Sign in with your account to continue.',
          };
        }
        if (status === 'cancelled') {
          return {
            ...base,
            errorCode: 'cancelled',
            errorMessage: 'This invitation was cancelled by the trainer.',
          };
        }
        if (status === 'expired' || (expiresAt && expiresAt < todayDateIso())) {
          return {
            ...base,
            errorCode: 'expired',
            errorMessage: 'This invitation has expired. Ask your trainer for a new invitation.',
          };
        }
        return { ...base, valid: true };
      }
    } catch {
      // continue
    }
  }

  if (code && BLUEPRINT_LIMITS.REFERRAL_CODE_REGEX.test(code)) {
    const trainerEntry = await lookupTrainerByCode(code);
    if (trainerEntry) {
      if (params.currentUid && trainerEntry.trainerUid === params.currentUid) {
        return {
          valid: false,
          errorCode: 'self_referral',
          errorMessage: 'You cannot accept your own trainer invitation code.',
          type: 'trainer_code',
          referralCode: trainerEntry.code,
          trainerUid: trainerEntry.trainerUid,
          trainerName: trainerEntry.trainerName,
          trainerPhotoUrl: trainerEntry.trainerPhotoUrl,
          specialty: trainerEntry.specialty,
        };
      }
      return {
        valid: true,
        type: 'trainer_code',
        referralCode: trainerEntry.code,
        trainerUid: trainerEntry.trainerUid,
        trainerName: trainerEntry.trainerName,
        trainerPhotoUrl: trainerEntry.trainerPhotoUrl,
        specialty: trainerEntry.specialty,
      };
    }
  }

  return {
    valid: false,
    errorCode: 'invalid',
    errorMessage: 'This invitation code is invalid. Please check with your trainer.',
    referralCode: code,
    trainerUid: '',
    trainerName: '',
  };
}

export async function acceptInvitation(params: {
  idToken?: string;
  clientUid: string;
  clientName: string;
  clientGoal?: string;
  code: string;
  inviteId?: string;
  sharing?: {
    shareFood?: boolean;
    shareWorkouts?: boolean;
    shareWeight?: boolean;
    sharePhotos?: boolean;
  };
}): Promise<TrainerLink> {
  if (params.idToken) {
    try {
      const body = await acceptInviteApi({
        idToken: params.idToken,
        code: params.code,
        inviteId: params.inviteId,
        clientName: params.clientName,
        clientGoal: params.clientGoal,
        sharing: params.sharing,
      });
      if (body.ok && body.trainerLink) {
        const shareFood = params.sharing?.shareFood ?? true;
        const shareWorkouts = params.sharing?.shareWorkouts ?? true;
        const shareWeight = params.sharing?.shareWeight ?? true;
        const sharePhotos = params.sharing?.sharePhotos ?? false;
        await syncClientSharingFlags(
          params.clientUid,
          { shareFood, shareWorkouts, shareWeight, sharePhotos },
          body.trainerLink.trainerId
        ).catch(() => {});
        await ensureChatThread({
          trainerId: body.trainerLink.trainerId,
          clientId: params.clientUid,
          trainerName: body.trainerLink.trainerName,
          clientName: params.clientName,
        }).catch(() => {});
        await createNotification({
          userId: body.trainerLink.trainerId,
          senderId: params.clientUid,
          category: 'invites',
          title: `${params.clientName} joined via invite`,
          body: `Connected using code ${params.code.trim().toUpperCase()}.`,
          targetView: 'trainer_clients',
          relatedId: params.clientUid,
        }).catch(() => {});
        return body.trainerLink;
      }
    } catch (err) {
      if (err instanceof ApiClientError && [400, 403, 404, 409, 410].includes(err.status)) {
        throw new Error(err.message || 'Could not accept invitation.');
      }
      if (
        err instanceof Error &&
        (err.message.includes('expired') ||
          err.message.includes('already') ||
          err.message.includes('cancelled') ||
          err.message.includes('own trainer') ||
          err.message.includes('invalid') ||
          err.message.includes('No trainer'))
      ) {
        throw err;
      }
      // Fall through to client SDK fallback if server REST commit encountered a transient issue
    }
  }

  const link = await connectClientToTrainerCode({
    clientUid: params.clientUid,
    clientName: params.clientName,
    clientGoal: params.clientGoal,
    code: params.code,
    inviteId: params.inviteId,
    sharing: params.sharing,
  });

  await updateUserProfile(params.clientUid, {
    onboardingCompleted: true,
    onboardingSource: 'trainer_assigned',
    ...(params.inviteId ? { acceptedInviteId: params.inviteId } : {}),
    trainerAcceptedAt: 'SERVER_TIMESTAMP',
  }).catch(() => {});

  return link;
}

export async function connectClientToTrainerCode(params: {
  clientUid: string;
  clientName: string;
  clientGoal?: string;
  code: string;
  inviteId?: string;
  sharing?: {
    shareFood?: boolean;
    shareWorkouts?: boolean;
    shareWeight?: boolean;
    sharePhotos?: boolean;
  };
}): Promise<TrainerLink> {
  const normalized = params.code.trim().toUpperCase();
  if (!BLUEPRINT_LIMITS.REFERRAL_CODE_REGEX.test(normalized)) {
    throw new Error('Enter a valid trainer code (letters, numbers, or hyphens).');
  }

  const codeRef = doc(db, 'trainerCodes', normalized);
  let codeData: TrainerCodeEntry | null = null;
  try {
    const snap = await getDoc(codeRef);
    if (snap.exists()) {
      codeData = snap.data() as TrainerCodeEntry;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `trainerCodes/${normalized}`);
  }

  if (!codeData) {
    throw new Error(`No trainer found for code "${normalized}". Ask your coach for their active Calotrix code.`);
  }

  if (codeData.trainerUid === params.clientUid) {
    throw new Error('You cannot accept your own trainer invite code.');
  }

  const shareFood = params.sharing?.shareFood ?? true;
  const shareWorkouts = params.sharing?.shareWorkouts ?? true;
  const shareWeight = params.sharing?.shareWeight ?? true;
  const sharePhotos = params.sharing?.sharePhotos ?? false; // Photos OFF by default

  const linkId = sanitizeId(`${codeData.trainerUid}_${params.clientUid}`);
  const linkPath = `trainerLinks/${linkId}`;
  try {
    // Allow switching trainers cleanly without deleting any client history
    const prevLinksSnap = await getDocs(
      query(collection(db, 'trainerLinks'), where('clientId', '==', params.clientUid))
    );
    for (const prevDoc of prevLinksSnap.docs) {
      const prevData = prevDoc.data() as TrainerLink;
      if (prevDoc.id !== linkId && prevData.status === 'active') {
        await updateDoc(prevDoc.ref, {
          status: 'disconnected',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }

    const linkRef = doc(db, 'trainerLinks', linkId);
    const existing = await getDoc(linkRef);
    const payload = {
      trainerId: codeData.trainerUid,
      clientId: params.clientUid,
      clientName: clamp(params.clientName, 100),
      trainerName: clamp(codeData.trainerName, 100),
      clientGoal: clamp(params.clientGoal || 'General fitness', 100),
      status: 'active' as const,
      shareFood,
      shareWorkouts,
      shareWeight,
      sharePhotos,
      attentionStatus: 'none' as const,
      attentionReason: '',
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(linkRef, {
        status: 'active',
        shareFood,
        shareWorkouts,
        shareWeight,
        sharePhotos,
        clientName: payload.clientName,
        clientGoal: payload.clientGoal,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(linkRef, { ...payload, createdAt: serverTimestamp() });
    }

    const clientUserSnap = await getDoc(doc(db, 'users', params.clientUid));
    const existingReferralTrainerId = clientUserSnap.exists()
      ? String(clientUserSnap.data().referralTrainerId || '')
      : '';
    await updateUserProfile(params.clientUid, {
      activeTrainerId: codeData.trainerUid,
      ...(existingReferralTrainerId ? {} : { referralTrainerId: codeData.trainerUid }),
    });

    if (params.inviteId) {
      await acceptPendingInvite(params.inviteId, params.clientUid).catch(() => {});
    }

    // Re-point existing client logs to new trainer with chosen sharing toggles (history preserved!)
    await syncClientSharingFlags(
      params.clientUid,
      { shareFood, shareWorkouts, shareWeight, sharePhotos },
      codeData.trainerUid
    ).catch(() => {});

    await ensureChatThread({
      trainerId: codeData.trainerUid,
      clientId: params.clientUid,
      trainerName: codeData.trainerName,
      clientName: params.clientName,
    });

    await createNotification({
      userId: codeData.trainerUid,
      senderId: params.clientUid,
      category: 'invites',
      title: `${payload.clientName} connected`,
      body: `Connected using code ${normalized}. Sharing: ${
        [shareFood && 'Food', shareWorkouts && 'Workouts', shareWeight && 'Weight', sharePhotos && 'Photos']
          .filter(Boolean)
          .join(', ') || 'Minimal'
      }.`,
      targetView: 'trainer_clients',
      relatedId: params.clientUid,
    }).catch(() => {});

    return { id: linkId, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, linkPath);
  }
}

export async function updateTrainerLinkSharing(params: {
  linkId: string;
  clientId: string;
  updates: Partial<Pick<TrainerLink, 'shareFood' | 'shareWorkouts' | 'shareWeight' | 'sharePhotos' | 'status'>>;
}): Promise<void> {
  const path = `trainerLinks/${params.linkId}`;
  try {
    await updateDoc(doc(db, 'trainerLinks', params.linkId), {
      ...params.updates,
      updatedAt: serverTimestamp(),
    });
    if (params.updates.status === 'disconnected') {
      await updateUserProfile(params.clientId, { activeTrainerId: '' });
      await syncClientSharingFlags(params.clientId, {
        shareFood: false,
        shareWorkouts: false,
        shareWeight: false,
        sharePhotos: false,
      }).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTrainerLinkAttention(
  linkId: string,
  attentionStatus: 'none' | 'needs_attention' | 'done',
  attentionReason = ''
): Promise<void> {
  try {
    await updateDoc(doc(db, 'trainerLinks', linkId), {
      attentionStatus,
      attentionReason: clamp(attentionReason, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trainerLinks/${linkId}`);
  }
}

export async function dismissTrainerAlert(linkId: string, alertId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'trainerLinks', linkId), {
      dismissedAlerts: arrayUnion(alertId),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trainerLinks/${linkId}`);
  }
}

// --- Daily Adherence (precomputed client-side rollup; no scheduled job required) ---
export async function syncDailyAdherence(userId: string, explicitDate?: string): Promise<void> {
  if (!userId) return;
  try {
    const userSnap = await getDoc(doc(db, 'users', userId));
    const userData = userSnap.exists() ? (userSnap.data() as UserProfile) : null;
    const date = explicitDate || todayDateIso(userData?.timezone || DEFAULT_TIMEZONE);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;

    const [linksSnap, mealsSnap, workoutsSnap, progressSnap] = await Promise.all([
      getDocs(query(collection(db, 'trainerLinks'), where('clientId', '==', userId))),
      getDocs(query(collection(db, 'mealLogs'), where('userId', '==', userId), where('logDate', '==', date))),
      getDocs(query(collection(db, 'workoutSessions'), where('userId', '==', userId), where('sessionDate', '==', date))),
      getDocs(query(collection(db, 'progressLogs'), where('userId', '==', userId), where('logDate', '==', date))),
    ]);
    const activeLink = linksSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<TrainerLink, 'id'>) }))
      .find((l) => l.status === 'active');

    const mealLogs = mealsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MealLog, 'id'>) }));
    const workoutSessions = workoutsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<WorkoutSession, 'id'>),
    }));
    const progressLogs = progressSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProgressLog, 'id'>) }));

    const sharedWithTrainer = Boolean(
      activeLink && (activeLink.shareFood || activeLink.shareWorkouts || activeLink.shareWeight)
    );

    const computed = computeDailyAdherence({
      userId,
      date,
      mealLogs,
      workoutSessions,
      progressLogs,
      calorieTarget: userData?.calorieTarget || 2000,
      proteinTarget: userData?.proteinTarget || 120,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer,
    });

    const docId = dailyAdherenceDocId(userId, date);
    await setDoc(doc(db, 'dailyAdherence', docId), {
      ...computed,
      lastActive: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Adherence sync should never block primary logging UX
  }
}

// --- Meal Logs & Water ---
export async function createMealLog(
  input: Omit<MealLog, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const col = collection(db, 'mealLogs');
  const newRef = doc(col);
  try {
    const payload: Record<string, unknown> = {
      userId: input.userId,
      trainerId: input.trainerId || '',
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      logDate: input.logDate,
      mealSlot: input.mealSlot,
      foodName: clamp(input.foodName, BLUEPRINT_LIMITS.MEAL_FOOD_NAME_MAX),
      servingLabel: clamp(input.servingLabel || '1 serving', 80),
      quantity: Number(input.quantity ?? 1),
      calories: Math.max(0, Math.round(Number(input.calories) || 0)),
      protein: Math.max(0, Math.round(Number(input.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(input.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(input.fat) || 0)),
      source: input.source,
      status: input.status,
      photoUrl: clamp(input.photoUrl, 2000),
      coachNote: clamp(input.coachNote, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.fiber !== undefined && Number.isFinite(Number(input.fiber))) {
      payload.fiber = Number(Math.max(0, Number(input.fiber)).toFixed(1));
    }
    if (input.preparationState) payload.preparationState = input.preparationState;
    if (input.reliabilityLabel) payload.reliabilityLabel = input.reliabilityLabel;
    if (input.slotLabel) payload.slotLabel = clamp(input.slotLabel, 60);
    if (input.mealTime) payload.mealTime = clamp(input.mealTime, 30);
    if (input.isEstimate !== undefined) payload.isEstimate = Boolean(input.isEstimate);
    if (input.matchedFoodId) payload.matchedFoodId = clamp(input.matchedFoodId, 128);
    if (input.replacedPlannedFood) payload.replacedPlannedFood = clamp(input.replacedPlannedFood, 150);

    await setDoc(newRef, payload);
    syncDailyAdherence(input.userId, input.logDate).catch(() => {});
    trackEvent('meal_logged', { source: input.source, calories: Math.round(Number(input.calories) || 0) });
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `mealLogs/${newRef.id}`);
  }
}

export async function updateMealLogStatus(
  logId: string,
  status: MealLog['status'],
  foodOverride?: Partial<
    Pick<
      MealLog,
      | 'foodName'
      | 'servingLabel'
      | 'calories'
      | 'protein'
      | 'carbs'
      | 'fat'
      | 'fiber'
      | 'preparationState'
      | 'reliabilityLabel'
      | 'isEstimate'
      | 'matchedFoodId'
      | 'replacedPlannedFood'
      | 'slotLabel'
      | 'mealTime'
    >
  >
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
    if (foodOverride?.foodName !== undefined) clean.foodName = clamp(foodOverride.foodName, 150);
    if (foodOverride?.servingLabel !== undefined) clean.servingLabel = clamp(foodOverride.servingLabel, 80);
    if (foodOverride?.calories !== undefined) clean.calories = Math.max(0, Math.round(foodOverride.calories));
    if (foodOverride?.protein !== undefined) clean.protein = Math.max(0, Math.round(foodOverride.protein));
    if (foodOverride?.carbs !== undefined) clean.carbs = Math.max(0, Math.round(foodOverride.carbs));
    if (foodOverride?.fat !== undefined) clean.fat = Math.max(0, Math.round(foodOverride.fat));
    if (foodOverride?.fiber !== undefined) clean.fiber = Number(Math.max(0, foodOverride.fiber).toFixed(1));
    if (foodOverride?.preparationState !== undefined) clean.preparationState = foodOverride.preparationState;
    if (foodOverride?.reliabilityLabel !== undefined) clean.reliabilityLabel = foodOverride.reliabilityLabel;
    if (foodOverride?.isEstimate !== undefined) clean.isEstimate = Boolean(foodOverride.isEstimate);
    if (foodOverride?.matchedFoodId !== undefined) clean.matchedFoodId = clamp(foodOverride.matchedFoodId, 128);
    if (foodOverride?.replacedPlannedFood !== undefined) {
      clean.replacedPlannedFood = clamp(foodOverride.replacedPlannedFood, 150);
    }
    if (foodOverride?.slotLabel !== undefined) clean.slotLabel = clamp(foodOverride.slotLabel, 60);
    if (foodOverride?.mealTime !== undefined) clean.mealTime = clamp(foodOverride.mealTime, 30);
    const ref = doc(db, 'mealLogs', logId);
    await updateDoc(ref, clean);
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      const d = snap.data() as MealLog;
      syncDailyAdherence(d.userId, d.logDate).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `mealLogs/${logId}`);
  }
}

export async function deleteMealLog(logId: string): Promise<void> {
  try {
    const ref = doc(db, 'mealLogs', logId);
    const snap = await getDoc(ref).catch(() => null);
    const existingData = snap?.exists() ? (snap.data() as MealLog) : null;
    await deleteDoc(ref);
    if (existingData) {
      syncDailyAdherence(existingData.userId, existingData.logDate).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `mealLogs/${logId}`);
  }
}

// --- Saved Meals ---
export async function createSavedMeal(
  input: Omit<SavedMeal, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const newRef = doc(collection(db, 'savedMeals'));
  try {
    const items = input.items.slice(0, 25).map((it) => ({
      ...(it.foodId ? { foodId: clamp(it.foodId, 128) } : {}),
      foodName: clamp(it.foodName, 150),
      servingLabel: clamp(it.servingLabel || '1 serving', 80),
      ...(it.grams !== undefined ? { grams: Math.max(1, Math.round(it.grams)) } : {}),
      quantity: Math.max(0.25, Number(it.quantity) || 1),
      calories: Math.max(0, Math.round(Number(it.calories) || 0)),
      protein: Math.max(0, Math.round(Number(it.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(it.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(it.fat) || 0)),
      ...(it.fiber !== undefined ? { fiber: Number(Math.max(0, Number(it.fiber) || 0).toFixed(1)) } : {}),
      ...(it.preparationState ? { preparationState: it.preparationState } : {}),
    }));
    await setDoc(newRef, {
      userId: input.userId,
      name: clamp(input.name, 120),
      defaultSlot: input.defaultSlot || 'lunch',
      items,
      totalCalories: Math.max(0, Math.round(Number(input.totalCalories) || 0)),
      totalProtein: Math.max(0, Math.round(Number(input.totalProtein) || 0)),
      totalCarbs: Math.max(0, Math.round(Number(input.totalCarbs) || 0)),
      totalFat: Math.max(0, Math.round(Number(input.totalFat) || 0)),
      ...(input.totalFiber !== undefined
        ? { totalFiber: Number(Math.max(0, Number(input.totalFiber) || 0).toFixed(1)) }
        : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `savedMeals/${newRef.id}`);
  }
}

export async function updateSavedMeal(
  mealId: string,
  updates: Pick<
    SavedMeal,
    'name' | 'defaultSlot' | 'items' | 'totalCalories' | 'totalProtein' | 'totalCarbs' | 'totalFat' | 'totalFiber'
  >
): Promise<void> {
  try {
    const items = updates.items.slice(0, 25).map((it) => ({
      ...(it.foodId ? { foodId: clamp(it.foodId, 128) } : {}),
      foodName: clamp(it.foodName, 150),
      servingLabel: clamp(it.servingLabel || '1 serving', 80),
      ...(it.grams !== undefined ? { grams: Math.max(1, Math.round(it.grams)) } : {}),
      quantity: Math.max(0.25, Number(it.quantity) || 1),
      calories: Math.max(0, Math.round(Number(it.calories) || 0)),
      protein: Math.max(0, Math.round(Number(it.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(it.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(it.fat) || 0)),
      ...(it.fiber !== undefined ? { fiber: Number(Math.max(0, Number(it.fiber) || 0).toFixed(1)) } : {}),
      ...(it.preparationState ? { preparationState: it.preparationState } : {}),
    }));
    await updateDoc(doc(db, 'savedMeals', mealId), {
      name: clamp(updates.name, 120),
      defaultSlot: updates.defaultSlot || 'lunch',
      items,
      totalCalories: Math.max(0, Math.round(Number(updates.totalCalories) || 0)),
      totalProtein: Math.max(0, Math.round(Number(updates.totalProtein) || 0)),
      totalCarbs: Math.max(0, Math.round(Number(updates.totalCarbs) || 0)),
      totalFat: Math.max(0, Math.round(Number(updates.totalFat) || 0)),
      ...(updates.totalFiber !== undefined
        ? { totalFiber: Number(Math.max(0, Number(updates.totalFiber) || 0).toFixed(1)) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `savedMeals/${mealId}`);
  }
}

export async function deleteSavedMeal(mealId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'savedMeals', mealId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `savedMeals/${mealId}`);
  }
}

export const DEFAULT_WATER_GOAL_ML = 3200;

export function getWaterLogStats(log?: WaterLog | null, profileWaterGoalMl?: number): {
  consumedMl: number;
  goalMl: number;
  pct: number;
  lastAddedMl: number;
  glasses: number;
} {
  const goalMl = Math.max(
    500,
    Math.min(8000, Math.round(log?.goalMl ?? profileWaterGoalMl ?? DEFAULT_WATER_GOAL_ML))
  );
  const consumedMl = Math.max(
    0,
    Math.min(10000, Math.round(log?.amountMl ?? (log?.glasses ?? 0) * 250))
  );
  const pct = Math.min(100, Math.round((consumedMl / Math.max(1, goalMl)) * 100));
  const lastAddedMl = Math.max(0, Math.min(5000, Math.round(log?.lastAddedMl ?? 0)));
  const glasses = log?.glasses ?? Math.max(0, Math.min(20, Math.round(consumedMl / 250)));
  return { consumedMl, goalMl, pct, lastAddedMl, glasses };
}

export async function setWaterMlLog(params: {
  userId: string;
  logDate: string;
  amountMl: number;
  goalMl?: number;
  lastAddedMl?: number;
}): Promise<void> {
  const id = sanitizeId(`${params.userId}_${params.logDate}`);
  const ref = doc(db, 'waterLogs', id);
  const safeAmount = Math.max(0, Math.min(10000, Math.round(params.amountMl)));
  const safeGlasses = Math.max(0, Math.min(20, Math.round(safeAmount / 250)));
  const safeGoal =
    params.goalMl !== undefined
      ? Math.max(500, Math.min(8000, Math.round(params.goalMl)))
      : undefined;
  const safeLastAdded =
    params.lastAddedMl !== undefined
      ? Math.max(0, Math.min(5000, Math.round(params.lastAddedMl)))
      : undefined;

  try {
    const payload: Record<string, unknown> = {
      userId: params.userId,
      logDate: params.logDate,
      glasses: safeGlasses,
      amountMl: safeAmount,
      updatedAt: serverTimestamp(),
    };
    if (safeGoal !== undefined) payload.goalMl = safeGoal;
    if (safeLastAdded !== undefined) payload.lastAddedMl = safeLastAdded;

    await setDoc(ref, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `waterLogs/${id}`);
  }
}

export async function setWaterLog(userId: string, logDate: string, glasses: number): Promise<void> {
  const clamped = Math.max(0, Math.min(20, Math.round(glasses)));
  await setWaterMlLog({
    userId,
    logDate,
    amountMl: clamped * 250,
    lastAddedMl: 250,
  });
}

// --- Custom Foods ---
export async function createCustomFood(input: Omit<FoodItem, 'id'>): Promise<string> {
  const newRef = doc(collection(db, 'foods'));
  try {
    const servingGrams = Math.max(1, Number(input.servingGrams || 100));
    const calories = Math.max(0, Math.round(Number(input.calories) || 0));
    const protein = Math.max(0, Math.round(Number(input.protein) || 0));
    const carbs = Math.max(0, Math.round(Number(input.carbs) || 0));
    const fat = Math.max(0, Math.round(Number(input.fat) || 0));
    const factor = 100 / servingGrams;
    const per100g = input.per100g || {
      calories: Math.round(calories * factor),
      protein: Number((protein * factor).toFixed(1)),
      carbs: Number((carbs * factor).toFixed(1)),
      fat: Number((fat * factor).toFixed(1)),
    };
    const payload: Record<string, unknown> = {
      ownerId: input.ownerId,
      name: clamp(input.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX),
      brand: clamp(input.brand || 'Custom', 100),
      servingLabel: clamp(input.servingLabel || '100 g', 60),
      servingGrams,
      calories,
      protein,
      carbs,
      fat,
      per100g,
      // Custom foods and AI estimates can never self-assert verified: true
      verified: false,
      reliabilityLabel:
        input.reliabilityLabel === 'deterministic_estimate' ? 'deterministic_estimate' : 'ai_estimate',
      category: clamp(input.category || 'Custom', 60),
      barcode: clamp(input.barcode, 64),
      isFavorite: Boolean(input.isFavorite),
      createdAt: serverTimestamp(),
    };
    if (input.fiber !== undefined && Number.isFinite(Number(input.fiber))) {
      payload.fiber = Number(Math.max(0, Number(input.fiber)).toFixed(1));
    }
    if (input.preparationState) {
      payload.preparationState = input.preparationState;
    }
    if (input.householdMeasures?.length) {
      payload.householdMeasures = input.householdMeasures.slice(0, 8);
    }
    await setDoc(newRef, payload);
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `foods/${newRef.id}`);
  }
}

export async function toggleFoodFavorite(foodId: string, isFavorite: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'foods', foodId), { isFavorite });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `foods/${foodId}`);
  }
}

// --- Recipes & Bookmarks ---
export async function saveRecipe(
  input: Omit<Recipe, 'id'>,
  existingId?: string
): Promise<string> {
  const ref = existingId ? doc(db, 'recipes', existingId) : doc(collection(db, 'recipes'));
  try {
    const base: Record<string, unknown> = {
      ownerId: input.ownerId,
      title: clamp(input.title, BLUEPRINT_LIMITS.RECIPE_TITLE_MAX),
      photoUrl: clamp(input.photoUrl, 2000),
      servings: Math.max(1, Number(input.servings) || 1),
      prepMin: Math.max(0, Number(input.prepMin) || 0),
      cookMin: Math.max(0, Number(input.cookMin) || 0),
      mode: input.mode === 'calculated' ? 'calculated' : 'manual',
      calories: Math.max(0, Math.round(Number(input.calories) || 0)),
      protein: Math.max(0, Math.round(Number(input.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(input.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(input.fat) || 0)),
      ingredients: input.ingredients.slice(0, 40).map((s) => s.slice(0, 200)),
      steps: input.steps.slice(0, 30).map((s) => s.slice(0, 400)),
      youtubeUrl: clamp(input.youtubeUrl, 500),
      tags: (input.tags || []).slice(0, 10).map((t) => t.slice(0, 40)),
      isPublic: Boolean(input.isPublic),
      updatedAt: serverTimestamp(),
    };
    if (input.ingredientItems?.length) {
      base.ingredientItems = input.ingredientItems.slice(0, 40);
    }
    if (existingId) {
      await updateDoc(ref, base);
    } else {
      await setDoc(ref, { ...base, createdAt: serverTimestamp() });
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `recipes/${ref.id}`);
  }
}

export async function deleteRecipe(recipeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'recipes', recipeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `recipes/${recipeId}`);
  }
}

export async function toggleRecipeBookmark(userId: string, recipeId: string, bookmarked: boolean): Promise<void> {
  const id = sanitizeId(`${userId}_${recipeId}`);
  const ref = doc(db, 'recipeBookmarks', id);
  try {
    if (bookmarked) {
      await setDoc(ref, { userId, recipeId, createdAt: serverTimestamp() });
    } else {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `recipeBookmarks/${id}`);
  }
}

// --- Workout Plans & Diet Plans ---
export async function saveWorkoutPlan(
  input: Omit<WorkoutPlan, 'id'>,
  existingId?: string
): Promise<string> {
  const ref = existingId ? doc(db, 'workoutPlans', existingId) : doc(collection(db, 'workoutPlans'));
  try {
    const stripUndefined = (obj: unknown): unknown => {
      if (Array.isArray(obj)) {
        return obj.map(stripUndefined).filter((item) => item !== undefined);
      }
      if (obj && typeof obj === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (v !== undefined) {
            out[k] = stripUndefined(v);
          }
        }
        return out;
      }
      return obj;
    };

    const payload: Record<string, unknown> = {
      ownerId: input.ownerId,
      trainerId: input.trainerId || '',
      clientId: input.clientId || '',
      title: clamp(input.title, 140),
      goalTag: clamp(input.goalTag || 'Strength', 60),
      level: clamp(input.level || 'Intermediate', 40),
      weeksCount: Math.max(1, Number(input.weeksCount) || 4),
      folder: clamp(input.folder || 'General', 60),
      isTemplate: Boolean(input.isTemplate),
      days: stripUndefined(input.days.slice(0, 14)) as unknown[],
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
      payload.startDate = input.startDate;
    }
    if (input.versionMeta) {
      payload.versionMeta = stripUndefined(input.versionMeta);
    }
    if (input.intelligenceMeta) {
      const im = input.intelligenceMeta;
      const cleanMeta: Record<string, unknown> = {
        experienceMode: im.experienceMode,
        equipmentProfile: im.equipmentProfile,
      };
      if (im.preferredStyle) cleanMeta.preferredStyle = clamp(im.preferredStyle, 60);
      if (im.periodizationModel) cleanMeta.periodizationModel = clamp(im.periodizationModel, 140);
      if (im.coachSummary) cleanMeta.coachSummary = clamp(im.coachSummary, 500);
      if (im.adaptationNote) cleanMeta.adaptationNote = clamp(im.adaptationNote, 400);
      if (im.recoveryGuidance) cleanMeta.recoveryGuidance = clamp(im.recoveryGuidance, 300);
      if (typeof im.deloadRecommended === 'boolean') cleanMeta.deloadRecommended = im.deloadRecommended;
      if (im.deloadNote) cleanMeta.deloadNote = clamp(im.deloadNote, 260);
      if (im.naturalLanguagePrompt) cleanMeta.naturalLanguagePrompt = clamp(im.naturalLanguagePrompt, 400);
      if (Array.isArray(im.availableDays)) cleanMeta.availableDays = im.availableDays.slice(0, 7);
      if (Array.isArray(im.musclePriorities)) cleanMeta.musclePriorities = im.musclePriorities.slice(0, 8);
      if (im.qualityReport) cleanMeta.qualityReport = stripUndefined(im.qualityReport);
      payload.intelligenceMeta = cleanMeta;
    }
    if (existingId) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
      if (!input.isTemplate && input.clientId && input.trainerId && input.clientId !== input.trainerId) {
        createNotification({
          userId: input.clientId,
          senderId: input.trainerId,
          category: 'plans',
          title: `New workout plan: ${clamp(input.title, 60)}`,
          body: input.startDate
            ? `Starts ${input.startDate}. Open Workouts to review your schedule.`
            : 'Your trainer assigned a new workout plan.',
          targetView: 'client_workout',
          relatedId: ref.id,
        }).catch(() => {});
      }
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workoutPlans/${ref.id}`);
  }
}

export async function bulkAssignWorkoutPlan(params: {
  plan: Omit<WorkoutPlan, 'id' | 'clientId' | 'isTemplate'>;
  clientIds: string[];
  startDate?: string;
}): Promise<string[]> {
  const uniqueIds = Array.from(new Set(params.clientIds.filter(Boolean)));
  const createdIds: string[] = [];
  for (const clientId of uniqueIds) {
    const id = await saveWorkoutPlan({
      ...params.plan,
      clientId,
      isTemplate: false,
      status: 'active',
      startDate: params.startDate || params.plan.startDate,
    });
    createdIds.push(id);
  }
  return createdIds;
}

export async function copyWorkoutPlanToClient(params: {
  sourcePlan: WorkoutPlan;
  targetClientId: string;
  trainerId: string;
  startDate?: string;
}): Promise<string> {
  return saveWorkoutPlan({
    ownerId: params.trainerId,
    trainerId: params.trainerId,
    clientId: params.targetClientId,
    title: params.sourcePlan.title,
    goalTag: params.sourcePlan.goalTag,
    level: params.sourcePlan.level,
    weeksCount: params.sourcePlan.weeksCount,
    folder: params.sourcePlan.folder,
    startDate: params.startDate || params.sourcePlan.startDate,
    isTemplate: false,
    status: 'active',
    days: params.sourcePlan.days,
  });
}

export async function deleteWorkoutPlan(planId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workoutPlans', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `workoutPlans/${planId}`);
  }
}

export async function saveDietPlan(
  input: Omit<DietPlan, 'id'>,
  existingId?: string
): Promise<string> {
  const ref = existingId ? doc(db, 'dietPlans', existingId) : doc(collection(db, 'dietPlans'));
  try {
    const stripUndefined = (obj: unknown): unknown => {
      if (Array.isArray(obj)) {
        return obj.map(stripUndefined).filter((item) => item !== undefined);
      }
      if (obj && typeof obj === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (v !== undefined) {
            out[k] = stripUndefined(v);
          }
        }
        return out;
      }
      return obj;
    };

    const payload: Record<string, unknown> = {
      ownerId: input.ownerId,
      trainerId: input.trainerId || '',
      clientId: input.clientId || '',
      title: clamp(input.title, 140),
      targetKcal: Math.round(Number(input.targetKcal) || 2000),
      targetProtein: Math.round(Number(input.targetProtein) || 140),
      targetCarbs: Math.round(Number(input.targetCarbs) || 220),
      targetFat: Math.round(Number(input.targetFat) || 65),
      isVegetarian: Boolean(input.isVegetarian),
      folder: clamp(input.folder || 'General', 60),
      isTemplate: Boolean(input.isTemplate),
      days: stripUndefined(input.days.slice(0, 14)) as unknown[],
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (input.targetFiberG !== undefined && Number.isFinite(Number(input.targetFiberG))) {
      payload.targetFiberG = Math.round(Number(input.targetFiberG));
    }
    if (input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
      payload.startDate = input.startDate;
    }
    if (input.versionMeta) {
      payload.versionMeta = stripUndefined(input.versionMeta);
    }
    if (input.trainerPermissions?.clientCanEdit) {
      payload.trainerPermissions = { clientCanEdit: input.trainerPermissions.clientCanEdit };
    }
    if (input.intelligenceMeta) {
      const im = input.intelligenceMeta;
      const cleanMeta: Record<string, unknown> = {
        customizationLevel: im.customizationLevel === 'advanced' ? 'advanced' : 'beginner',
        dietType: clamp(im.dietType || 'mixed', 40),
        goal: clamp(im.goal || 'maintain', 40),
        targetFiberG: Math.round(Number(im.targetFiberG) || 28),
      };
      if (im.budgetPreference) cleanMeta.budgetPreference = im.budgetPreference;
      if (im.dailyFoodBudgetInr !== undefined) cleanMeta.dailyFoodBudgetInr = Math.round(Number(im.dailyFoodBudgetInr));
      if (Array.isArray(im.foodAllergies)) cleanMeta.foodAllergies = im.foodAllergies.slice(0, 12);
      if (Array.isArray(im.availableIngredients)) cleanMeta.availableIngredients = im.availableIngredients.slice(0, 25);
      if (im.coachSummary) cleanMeta.coachSummary = clamp(im.coachSummary, 500);
      if (im.rawVsCookedNote) cleanMeta.rawVsCookedNote = clamp(im.rawVsCookedNote, 300);
      if (Array.isArray(im.qualityWarnings)) cleanMeta.qualityWarnings = im.qualityWarnings.slice(0, 10);
      if (im.verifiedItemRatioPct !== undefined) cleanMeta.verifiedItemRatioPct = Math.round(Number(im.verifiedItemRatioPct));
      payload.intelligenceMeta = cleanMeta;
    }
    if (existingId) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
      if (!input.isTemplate && input.clientId && input.trainerId && input.clientId !== input.trainerId) {
        createNotification({
          userId: input.clientId,
          senderId: input.trainerId,
          category: 'plans',
          title: `New diet plan: ${clamp(input.title, 60)}`,
          body: input.startDate
            ? `Starts ${input.startDate} (${Math.round(Number(input.targetKcal) || 2000)} kcal/day).`
            : 'Your trainer assigned a new nutrition plan.',
          targetView: 'client_coach_meals',
          relatedId: ref.id,
        }).catch(() => {});
      }
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `dietPlans/${ref.id}`);
  }
}

export async function bulkAssignDietPlan(params: {
  plan: Omit<DietPlan, 'id' | 'clientId' | 'isTemplate'>;
  clientIds: string[];
  startDate?: string;
}): Promise<string[]> {
  const uniqueIds = Array.from(new Set(params.clientIds.filter(Boolean)));
  const createdIds: string[] = [];
  for (const clientId of uniqueIds) {
    const id = await saveDietPlan({
      ...params.plan,
      clientId,
      isTemplate: false,
      status: 'active',
      startDate: params.startDate || params.plan.startDate,
    });
    createdIds.push(id);
  }
  return createdIds;
}

export async function copyDietPlanToClient(params: {
  sourcePlan: DietPlan;
  targetClientId: string;
  trainerId: string;
  startDate?: string;
}): Promise<string> {
  return saveDietPlan({
    ownerId: params.trainerId,
    trainerId: params.trainerId,
    clientId: params.targetClientId,
    title: params.sourcePlan.title,
    targetKcal: params.sourcePlan.targetKcal,
    targetProtein: params.sourcePlan.targetProtein,
    targetCarbs: params.sourcePlan.targetCarbs,
    targetFat: params.sourcePlan.targetFat,
    targetFiberG: params.sourcePlan.targetFiberG,
    isVegetarian: params.sourcePlan.isVegetarian,
    folder: params.sourcePlan.folder,
    startDate: params.startDate || params.sourcePlan.startDate,
    isTemplate: false,
    status: 'active',
    days: params.sourcePlan.days,
    versionMeta: {
      version: 1,
      source: 'trainer',
      approvalStatus: 'approved',
      approvedBy: params.trainerId,
    },
    trainerPermissions: params.sourcePlan.trainerPermissions || { clientCanEdit: 'swaps_only' },
  });
}

export async function deleteDietPlan(planId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'dietPlans', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `dietPlans/${planId}`);
  }
}

// --- Workout Sessions ---
export async function saveWorkoutSession(input: Omit<WorkoutSession, 'id' | 'createdAt'>): Promise<string> {
  const newRef = doc(collection(db, 'workoutSessions'));
  try {
    await setDoc(newRef, {
      userId: input.userId,
      trainerId: input.trainerId || '',
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      planId: input.planId || '',
      title: clamp(input.title, 140),
      sessionDate: input.sessionDate,
      durationSec: Math.round(input.durationSec),
      totalVolumeKg: Math.round(input.totalVolumeKg),
      prsCount: Math.round(input.prsCount || 0),
      exercises: input.exercises.slice(0, 30),
      notes: clamp(input.notes, 1000),
      createdAt: serverTimestamp(),
    });
    syncDailyAdherence(input.userId, input.sessionDate).catch(() => {});
    trackEvent('workout_completed', {
      volumeKg: Math.round(input.totalVolumeKg),
      prsCount: Math.round(input.prsCount || 0),
    });
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workoutSessions/${newRef.id}`);
  }
}

// --- Progress Logs & Check-Ins ---
export async function createProgressLog(input: Omit<ProgressLog, 'id' | 'createdAt'>): Promise<string> {
  const newRef = doc(collection(db, 'progressLogs'));
  try {
    const payload: Record<string, unknown> = {
      userId: input.userId,
      trainerId: input.trainerId || '',
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      logDate: input.logDate,
      weightKg: Number(input.weightKg),
      createdAt: serverTimestamp(),
    };
    if (input.waistCm !== undefined) payload.waistCm = Number(input.waistCm);
    if (input.chestCm !== undefined) payload.chestCm = Number(input.chestCm);
    if (input.armsCm !== undefined) payload.armsCm = Number(input.armsCm);
    await setDoc(newRef, payload);
    syncDailyAdherence(input.userId, input.logDate).catch(() => {});
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `progressLogs/${newRef.id}`);
  }
}

export async function uploadMediaAsset(params: {
  ownerId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  category: 'meal' | 'recipe' | 'checkin_front' | 'checkin_side' | 'checkin_back' | 'chat';
  mimeType: string;
  dataUrl: string;
}): Promise<string> {
  const newRef = doc(collection(db, 'media'));
  try {
    await setDoc(newRef, {
      ownerId: params.ownerId,
      trainerId: params.trainerId || '',
      sharedWithTrainer: Boolean(params.sharedWithTrainer),
      category: params.category,
      mimeType: clamp(params.mimeType, 50),
      dataUrl: params.dataUrl.slice(0, BLUEPRINT_LIMITS.MEDIA_DATA_URL_MAX),
      createdAt: serverTimestamp(),
    });
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `media/${newRef.id}`);
  }
}

export async function fetchMediaDataUrl(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  try {
    const snap = await getDoc(doc(db, 'media', mediaId));
    return snap.exists() ? String(snap.data().dataUrl || '') : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `media/${mediaId}`);
  }
}

export async function createWeeklyCheckIn(
  input: Omit<WeeklyCheckIn, 'id' | 'reviewedByTrainer' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const newRef = doc(collection(db, 'weeklyCheckIns'));
  try {
    const payload: Record<string, unknown> = {
      userId: input.userId,
      trainerId: input.trainerId || '',
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      weekNumber: Math.max(1, Math.round(input.weekNumber)),
      weightKg: Number(input.weightKg),
      energyLevel: Math.max(1, Math.min(10, Math.round(input.energyLevel))),
      mood: clamp(input.mood, 40),
      frontPhotoId: input.frontPhotoId || '',
      sidePhotoId: input.sidePhotoId || '',
      backPhotoId: input.backPhotoId || '',
      note: clamp(input.note, 1000),
      reviewedByTrainer: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.waistCm !== undefined) payload.waistCm = Number(input.waistCm);
    await setDoc(newRef, payload);
    if (input.trainerId && input.sharedWithTrainer) {
      createNotification({
        userId: input.trainerId,
        senderId: input.userId,
        category: 'checkins',
        title: `Week ${Math.max(1, Math.round(input.weekNumber))} check-in submitted`,
        body: `${Number(input.weightKg)} kg · Energy ${Math.max(1, Math.min(10, Math.round(input.energyLevel)))}/10 · ${clamp(input.mood, 40)}`,
        targetView: 'trainer_client_detail',
        relatedId: newRef.id,
      }).catch(() => {});
    }
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `weeklyCheckIns/${newRef.id}`);
  }
}

export async function markCheckInReviewed(checkInId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'weeklyCheckIns', checkInId), {
      reviewedByTrainer: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `weeklyCheckIns/${checkInId}`);
  }
}

export async function commentOnClientLog(params: {
  collection: 'mealLogs' | 'workoutSessions' | 'weeklyCheckIns';
  docId: string;
  trainerId: string;
  clientId: string;
  comment: string;
}): Promise<void> {
  const clean = clamp(params.comment, 500);
  if (!clean) return;
  const path = `${params.collection}/${params.docId}`;
  try {
    const updates: Record<string, unknown> = {
      trainerComment: clean,
      trainerCommentAt: serverTimestamp(),
      trainerCommentBy: params.trainerId,
    };
    if (params.collection === 'mealLogs' || params.collection === 'weeklyCheckIns') {
      updates.updatedAt = serverTimestamp();
    }
    if (params.collection === 'weeklyCheckIns') {
      updates.reviewedByTrainer = true;
    }
    await updateDoc(doc(db, params.collection, params.docId), updates);

    const targetView =
      params.collection === 'mealLogs'
        ? 'client_nutrition'
        : params.collection === 'workoutSessions'
        ? 'client_workout'
        : 'client_progress';
    const label =
      params.collection === 'mealLogs'
        ? 'meal log'
        : params.collection === 'workoutSessions'
        ? 'workout session'
        : 'weekly check-in';

    createNotification({
      userId: params.clientId,
      senderId: params.trainerId,
      category: 'comments',
      title: `Coach commented on your ${label}`,
      body: clean,
      targetView,
      relatedId: params.docId,
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Real-Time Chat ---
export async function ensureChatThread(params: {
  trainerId: string;
  clientId: string;
  trainerName: string;
  clientName: string;
}): Promise<string> {
  const threadId = sanitizeId(`${params.trainerId}_${params.clientId}`);
  const ref = doc(db, 'chatThreads', threadId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        trainerId: params.trainerId,
        clientId: params.clientId,
        trainerName: clamp(params.trainerName, 100),
        clientName: clamp(params.clientName, 100),
        lastMessage: 'Connected on Calotrix',
        lastMessageAt: serverTimestamp(),
        unreadForClient: 0,
        unreadForTrainer: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return threadId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `chatThreads/${threadId}`);
  }
}

export async function sendChatMessage(params: {
  threadId: string;
  trainerId: string;
  clientId: string;
  senderId: string;
  content: string;
  attachmentType?: 'none' | 'meal' | 'workout' | 'photo';
  attachmentLabel?: string;
  attachmentMeta?: string;
}): Promise<void> {
  const msgRef = doc(collection(db, 'chatThreads', params.threadId, 'messages'));
  const threadRef = doc(db, 'chatThreads', params.threadId);
  try {
    await setDoc(msgRef, {
      threadId: params.threadId,
      trainerId: params.trainerId,
      clientId: params.clientId,
      senderId: params.senderId,
      content: clamp(params.content, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX),
      attachmentType: params.attachmentType || 'none',
      attachmentLabel: clamp(params.attachmentLabel, 200),
      attachmentMeta: clamp(params.attachmentMeta, 200),
      createdAt: serverTimestamp(),
    });
    const isFromTrainer = params.senderId === params.trainerId;
    await updateDoc(threadRef, {
      lastMessage: clamp(params.content, 500),
      lastMessageAt: serverTimestamp(),
      unreadForClient: isFromTrainer ? 1 : 0,
      unreadForTrainer: isFromTrainer ? 0 : 1,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `chatThreads/${params.threadId}/messages/${msgRef.id}`);
  }
}

export function subscribeChatMessages(
  threadId: string,
  callback: (msgs: ChatMessage[]) => void
): Unsubscribe {
  const q = query(collection(db, 'chatThreads', threadId, 'messages'));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }));
      list.sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return ta - tb;
      });
      callback(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `chatThreads/${threadId}/messages`);
    }
  );
}

export async function markThreadRead(threadId: string, role: 'client' | 'trainer'): Promise<void> {
  try {
    await updateDoc(doc(db, 'chatThreads', threadId), {
      ...(role === 'client' ? { unreadForClient: 0 } : { unreadForTrainer: 0 }),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical read receipt update
  }
}

export async function syncClientSharingFlags(
  clientId: string,
  flags: { shareFood?: boolean; shareWorkouts?: boolean; shareWeight?: boolean; sharePhotos?: boolean },
  newTrainerId?: string
): Promise<void> {
  const tasks: Array<{ col: string; value: boolean | undefined }> = [
    { col: 'mealLogs', value: flags.shareFood },
    { col: 'workoutSessions', value: flags.shareWorkouts },
    { col: 'progressLogs', value: flags.shareWeight },
    { col: 'weeklyCheckIns', value: flags.sharePhotos },
  ];
  for (const t of tasks) {
    if (t.value === undefined) continue;
    const snap = await getDocs(query(collection(db, t.col), where('userId', '==', clientId)));
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => {
        batch.update(d.ref, {
          ...(newTrainerId !== undefined ? { trainerId: newTrainerId } : {}),
          sharedWithTrainer: t.value,
          ...(t.col === 'mealLogs' || t.col === 'weeklyCheckIns' ? { updatedAt: serverTimestamp() } : {}),
        });
      });
      await batch.commit();
    }
  }
  const anyAdherenceShared = Boolean(flags.shareFood || flags.shareWorkouts || flags.shareWeight);
  const adherenceSnap = await getDocs(query(collection(db, 'dailyAdherence'), where('userId', '==', clientId)));
  if (!adherenceSnap.empty) {
    const batch = writeBatch(db);
    adherenceSnap.docs.forEach((d) => {
      batch.update(d.ref, {
        ...(newTrainerId !== undefined ? { trainerId: newTrainerId } : {}),
        sharedWithTrainer: anyAdherenceShared,
        lastActive: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit().catch(() => {});
  }
  if (flags.sharePhotos !== undefined) {
    const mediaSnap = await getDocs(query(collection(db, 'media'), where('ownerId', '==', clientId)));
    if (!mediaSnap.empty) {
      const batch = writeBatch(db);
      mediaSnap.docs.forEach((d) => {
        batch.update(d.ref, {
          ...(newTrainerId !== undefined ? { trainerId: newTrainerId } : {}),
          sharedWithTrainer: flags.sharePhotos,
        });
      });
      await batch.commit().catch(() => {});
    }
    await syncStorageCheckInSharing(clientId, flags.sharePhotos).catch(() => {});
  }
}

// --- In-App Notifications (No FCM push registration/sending yet) ---
export async function createNotification(input: {
  userId: string;
  senderId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  targetView?: string;
  relatedId?: string;
}): Promise<string> {
  if (!input.userId || !input.senderId) return '';
  const cleanTitle = clamp(input.title, 120);
  const cleanBody = clamp(input.body, 400);
  if (!cleanTitle || !cleanBody) return '';

  const ref = doc(collection(db, 'notifications'));
  const rateRef = doc(db, 'notificationRateLimits', input.senderId);
  try {
    // Respect recipient preferences directly when self-notifying
    if (input.userId === input.senderId && input.category !== 'system') {
      const userSnap = await getDoc(doc(db, 'users', input.userId)).catch(() => null);
      const prefs = userSnap?.exists() ? (userSnap.data() as UserProfile).notificationPrefs : undefined;
      if (prefs && prefs[input.category as keyof typeof prefs] === false) {
        return '';
      }
    }

    const rateSnap = await getDoc(rateRef).catch(() => null);
    let nextCount = 1;
    let resetWindow = true;
    let existingWindowStart: unknown = null;
    if (rateSnap?.exists()) {
      const data = rateSnap.data() as {
        windowStart?: { toMillis?: () => number; seconds?: number };
        count?: number;
      };
      const wsMs =
        data.windowStart?.toMillis?.() ??
        (typeof data.windowStart?.seconds === 'number' ? data.windowStart.seconds * 1000 : 0);
      if (wsMs > 0 && Date.now() - wsMs < 55_000) {
        resetWindow = false;
        existingWindowStart = data.windowStart;
        nextCount = Number(data.count || 0) + 1;
      }
    }
    if (nextCount > 15) {
      return '';
    }

    const payload: Record<string, unknown> = {
      userId: input.userId,
      senderId: input.senderId,
      category: input.category,
      title: cleanTitle,
      body: cleanBody,
      read: false,
      createdAt: serverTimestamp(),
    };
    if (input.targetView) payload.targetView = clamp(input.targetView, 60);
    if (input.relatedId) payload.relatedId = clamp(input.relatedId, 128);

    const batch = writeBatch(db);
    batch.set(ref, payload);
    batch.set(rateRef, {
      senderId: input.senderId,
      lastSentAt: serverTimestamp(),
      windowStart: resetWindow ? serverTimestamp() : existingWindowStart,
      count: nextCount,
    });
    await batch.commit();
    // TODO(fcm-push): Trigger Cloud Function / FCM push dispatch here once Firebase Blaze & IAM are provisioned.
    return ref.id;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return '';
    }
    handleFirestoreError(error, OperationType.CREATE, `notifications/${ref.id}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch {
    // non-critical
  }
}

export async function markAllNotificationsRead(userId: string, notificationIds: string[]): Promise<void> {
  if (!userId || notificationIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    notificationIds.slice(0, 100).forEach((nid) => {
      batch.update(doc(db, 'notifications', nid), { read: true });
    });
    await batch.commit();
  } catch {
    // non-critical
  }
}

// --- Trainer Notes, Invites, Earnings ---
export async function saveTrainerNote(params: {
  trainerId: string;
  clientId: string;
  content: string;
}): Promise<string> {
  const ref = doc(collection(db, 'trainerNotes'));
  try {
    await setDoc(ref, {
      trainerId: params.trainerId,
      clientId: params.clientId,
      content: clamp(params.content, BLUEPRINT_LIMITS.NOTE_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `trainerNotes/${ref.id}`);
  }
}

export async function deleteTrainerNote(noteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'trainerNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `trainerNotes/${noteId}`);
  }
}

export async function createPendingInvite(
  input: Omit<PendingInvite, 'id' | 'createdAt'> & { trainerPhotoUrl?: string; specialty?: string }
): Promise<string> {
  const ref = doc(collection(db, 'pendingInvites'));
  try {
    const token =
      input.inviteToken ||
      `${ref.id.slice(0, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const cleanCode = clamp(input.referralCode, 32).toUpperCase();
    const cleanToken = clamp(token, 64).toUpperCase();
    const validExpiresAt =
      input.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(input.expiresAt) ? input.expiresAt : undefined;

    const payload: Record<string, unknown> = {
      trainerId: input.trainerId,
      trainerName: clamp(input.trainerName || '', 100),
      clientName: clamp(input.clientName, 100),
      contact: clamp(input.contact, 150),
      referralCode: cleanCode,
      inviteToken: cleanToken,
      status: 'pending',
      createdAt: serverTimestamp(),
    };
    if (validExpiresAt) {
      payload.expiresAt = validExpiresAt;
    }

    const buildPreview = (previewId: string) => ({
      previewId,
      inviteId: ref.id,
      trainerUid: input.trainerId,
      trainerName: clamp(input.trainerName || 'Trainer', 100),
      ...(input.trainerPhotoUrl ? { trainerPhotoUrl: clamp(input.trainerPhotoUrl, 2000) } : {}),
      ...(input.specialty ? { specialty: clamp(input.specialty, 120) } : {}),
      referralCode: cleanCode,
      forRole: 'client' as const,
      ...(validExpiresAt ? { expiresAt: validExpiresAt } : {}),
      status: 'pending' as const,
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    batch.set(ref, payload);
    batch.set(doc(db, 'invitePreviews', ref.id), buildPreview(ref.id));
    if (cleanToken && /^[a-zA-Z0-9_\-]+$/.test(cleanToken) && cleanToken !== ref.id) {
      batch.set(doc(db, 'invitePreviews', cleanToken), buildPreview(cleanToken));
    }
    await batch.commit();
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `pendingInvites/${ref.id}`);
  }
}

export async function fetchPendingInvite(inviteId: string): Promise<PendingInvite | null> {
  if (!inviteId) return null;
  try {
    const snap = await getDoc(doc(db, 'pendingInvites', inviteId));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<PendingInvite, 'id'>;
    return { id: snap.id, ...data };
  } catch {
    return null;
  }
}

export async function acceptPendingInvite(inviteId: string, clientUid: string): Promise<void> {
  if (!inviteId || !clientUid) return;
  const ref = doc(db, 'pendingInvites', inviteId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const inv = snap.data() as Omit<PendingInvite, 'id'>;
    if (inv.trainerId === clientUid) {
      throw new Error('You cannot accept your own trainer invite.');
    }
    if (inv.expiresAt && inv.expiresAt < todayDateIso()) {
      throw new Error('This invite has expired. Ask your trainer for a fresh invite link.');
    }
    if (inv.status !== 'pending') {
      return;
    }
    await updateDoc(ref, {
      status: 'accepted',
      acceptedBy: clientUid,
      acceptedAt: serverTimestamp(),
    });
    const previewIds = [inviteId, inv.inviteToken].filter(
      (id): id is string => Boolean(id && /^[a-zA-Z0-9_\-]+$/.test(id))
    );
    await Promise.all(
      previewIds.map((pid) =>
        updateDoc(doc(db, 'invitePreviews', pid), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        }).catch(() => {})
      )
    );
  } catch (error) {
    if (error instanceof Error && (error.message.includes('expired') || error.message.includes('own trainer'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `pendingInvites/${inviteId}`);
  }
}

export async function updatePendingInviteStatus(
  inviteId: string,
  status: 'pending' | 'expired' | 'cancelled',
  expiresAt?: string
): Promise<void> {
  try {
    const ref = doc(db, 'pendingInvites', inviteId);
    const snap = await getDoc(ref).catch(() => null);
    const token = snap && snap.exists() ? (snap.data() as PendingInvite).inviteToken : undefined;

    const updates: Record<string, unknown> = { status };
    if (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
      updates.expiresAt = expiresAt;
    }
    await updateDoc(ref, updates);

    const previewIds = [inviteId, token].filter(
      (id): id is string => Boolean(id && /^[a-zA-Z0-9_\-]+$/.test(id))
    );
    await Promise.all(
      previewIds.map((pid) =>
        updateDoc(doc(db, 'invitePreviews', pid), {
          ...updates,
          updatedAt: serverTimestamp(),
        }).catch(() => {})
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pendingInvites/${inviteId}`);
  }
}

export async function createCommissionEntry(input: Omit<CommissionEntry, 'id'>): Promise<string> {
  const ref = doc(collection(db, 'commissionLedger'));
  try {
    await setDoc(ref, {
      trainerId: input.trainerId,
      clientName: clamp(input.clientName, 100),
      joinedLabel: clamp(input.joinedLabel, 30),
      planName: clamp(input.planName, 60),
      amountInr: Math.round(input.amountInr),
      commissionInr: Math.round(input.commissionInr),
      status: input.status,
      monthLabel: clamp(input.monthLabel, 20),
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `commissionLedger/${ref.id}`);
  }
}

// --- AI Scan Audit Logs ---
export async function recordAiScanLog(
  input: Omit<AiScanLog, 'id' | 'createdAt'>
): Promise<string> {
  const ref = doc(collection(db, 'ai_scans'));
  try {
    const payload: Record<string, unknown> = {
      userId: input.userId,
      scanType: input.scanType,
      model: clamp(input.model, 80),
      itemCount: Math.max(0, Math.min(100, Math.round(input.itemCount))),
      promptTokens: Math.max(0, Math.round(input.promptTokens || 0)),
      outputTokens: Math.max(0, Math.round(input.outputTokens || 0)),
      estimatedCostUsd: Number(input.estimatedCostUsd) || 0,
      estimatedCostInr: Number(input.estimatedCostInr) || 0,
      createdAt: serverTimestamp(),
    };
    if (input.trainerId) {
      payload.trainerId = clamp(input.trainerId, 128);
    }
    if (typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)) {
      payload.latencyMs = Math.max(0, Math.round(input.latencyMs));
    }
    if (input.status === 'success' || input.status === 'failure') {
      payload.status = input.status;
    }
    if (typeof input.quotaConsumed === 'boolean') {
      payload.quotaConsumed = input.quotaConsumed;
    }
    if (typeof input.errorCode === 'number' && Number.isFinite(input.errorCode)) {
      payload.errorCode = Math.round(input.errorCode);
    }
    if (input.unmatchedFoods && input.unmatchedFoods.length > 0) {
      payload.unmatchedFoods = input.unmatchedFoods
        .slice(0, 20)
        .map((s) => clamp(s, 100))
        .filter(Boolean);
    }
    await setDoc(ref, payload);
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ai_scans/${ref.id}`);
  }
}

// --- Narrow Admin RBAC Queries & Catalog Mutations ---
// Note: Admins are strictly barred by rules & client queries from reading progress photos (media),
// check-ins (weeklyCheckIns), chat threads/messages, or users/*/private/pii.
export async function checkIsAdmin(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchAdminDashboardData(): Promise<{
  users: UserProfile[];
  trainerLinks: TrainerLink[];
  foods: FoodItem[];
  exercises: ExerciseDef[];
  aiScans: AiScanLog[];
}> {
  const [usersSnap, linksSnap, foodsSnap, exercisesSnap, scansSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'trainerLinks')),
    getDocs(collection(db, 'foods')),
    getDocs(collection(db, 'exercises')),
    getDocs(collection(db, 'ai_scans')),
  ]);

  return {
    users: usersSnap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id })),
    trainerLinks: linksSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainerLink, 'id'>) })),
    foods: foodsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodItem, 'id'>) })),
    exercises: exercisesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExerciseDef, 'id'>) })),
    aiScans: scansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiScanLog, 'id'>) })),
  };
}

export async function adminSaveFood(food: FoodItem): Promise<void> {
  const ref = doc(db, 'foods', food.id);
  const snap = await getDoc(ref);
  const servingGrams = Math.max(1, Number(food.servingGrams) || 100);
  const calories = Math.max(0, Math.round(Number(food.calories) || 0));
  const protein = Math.max(0, Number(Number(food.protein || 0).toFixed(1)));
  const carbs = Math.max(0, Number(Number(food.carbs || 0).toFixed(1)));
  const fat = Math.max(0, Number(Number(food.fat || 0).toFixed(1)));
  const factor = 100 / servingGrams;
  const payload: Record<string, unknown> = {
    ownerId: food.ownerId || 'system',
    name: clamp(food.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX),
    brand: clamp(food.brand || 'Calotrix', 100),
    servingLabel: clamp(food.servingLabel || '100 g', 60),
    servingGrams,
    calories,
    protein,
    carbs,
    fat,
    per100g: food.per100g || {
      calories: Math.round(calories * factor),
      protein: Number((protein * factor).toFixed(1)),
      carbs: Number((carbs * factor).toFixed(1)),
      fat: Number((fat * factor).toFixed(1)),
    },
    verified: Boolean(food.verified),
    category: clamp(food.category || 'Indian Staples', 60),
    barcode: clamp(food.barcode, 64),
  };
  if (food.householdMeasures?.length) {
    payload.householdMeasures = food.householdMeasures.slice(0, 10);
  }
  if (snap.exists()) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
  }
}

export async function adminBulkVerifyFoods(foods: FoodItem[], verified: boolean): Promise<number> {
  let updated = 0;
  for (let i = 0; i < foods.length; i += 200) {
    const slice = foods.slice(i, i + 200);
    const batch = writeBatch(db);
    for (const food of slice) {
      const ref = doc(db, 'foods', food.id);
      batch.set(
        ref,
        {
          ownerId: food.ownerId || 'system',
          name: clamp(food.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX),
          brand: clamp(food.brand || 'Calotrix', 100),
          servingLabel: clamp(food.servingLabel || '100 g', 60),
          servingGrams: Math.max(1, Number(food.servingGrams) || 100),
          calories: Math.max(0, Math.round(Number(food.calories) || 0)),
          protein: Math.max(0, Number(food.protein) || 0),
          carbs: Math.max(0, Number(food.carbs) || 0),
          fat: Math.max(0, Number(food.fat) || 0),
          ...(food.per100g ? { per100g: food.per100g } : {}),
          ...(food.householdMeasures ? { householdMeasures: food.householdMeasures.slice(0, 10) } : {}),
          ...(food.category ? { category: clamp(food.category, 60) } : {}),
          ...(food.barcode ? { barcode: clamp(food.barcode, 64) } : {}),
          verified,
          createdAt: food.createdAt || serverTimestamp(),
        },
        { merge: true }
      );
      updated += 1;
    }
    await batch.commit();
  }
  return updated;
}

export async function adminSaveExercise(ex: ExerciseDef): Promise<void> {
  const ref = doc(db, 'exercises', ex.id);
  const snap = await getDoc(ref);
  const anatomyVerified = Boolean(ex.anatomyAccurateVerified);
  const movementVerified = Boolean(ex.movementAccurateVerified);
  const verificationStatus =
    ex.verificationStatus === 'verified' && (!anatomyVerified || !movementVerified)
      ? 'pending_review'
      : ex.verificationStatus || 'pending_review';

  const payload: Record<string, unknown> = {
    ownerId: 'system',
    name: clamp(ex.name, 140),
    aliases: (ex.aliases || []).slice(0, 12).map((a) => clamp(a, 100)).filter(Boolean),
    muscleGroup: clamp(ex.muscleGroup || 'Full Body', 40),
    ...(ex.category ? { category: ex.category } : {}),
    ...(ex.primaryMuscle ? { primaryMuscle: clamp(ex.primaryMuscle, 60) } : {}),
    targetMuscles: (ex.targetMuscles || []).slice(0, 10).map((m) => clamp(m, 50)).filter(Boolean),
    difficulty: ex.difficulty || 'Intermediate',
    secondaryMuscles: clamp(ex.secondaryMuscles, 120),
    ...(ex.secondaryMuscleList?.length
      ? {
          secondaryMuscleList: ex.secondaryMuscleList
            .slice(0, 10)
            .map((m) => clamp(m, 50))
            .filter(Boolean),
        }
      : {}),
    equipment: clamp(ex.equipment || 'Bodyweight', 80),
    ...(ex.movementPattern ? { movementPattern: ex.movementPattern } : {}),
    ...(ex.startingPosition ? { startingPosition: clamp(ex.startingPosition, 350) } : {}),
    instructions: (ex.instructions || []).slice(0, 20).map((s) => clamp(s, 300)).filter(Boolean),
    ...(ex.breathingGuidance ? { breathingGuidance: clamp(ex.breathingGuidance, 240) } : {}),
    commonMistakes: (ex.commonMistakes || []).slice(0, 15).map((s) => clamp(s, 200)).filter(Boolean),
    ...(ex.safetyGuidance ? { safetyGuidance: clamp(ex.safetyGuidance, 350) } : {}),
    ...(ex.alternatives?.length
      ? { alternatives: ex.alternatives.slice(0, 10).map((id) => clamp(id, 80)).filter(Boolean) }
      : {}),
    clipId: clamp(ex.clipId, 80),
    ...(ex.maleVideoRef ? { maleVideoRef: clamp(ex.maleVideoRef, 500) } : {}),
    ...(ex.femaleVideoRef ? { femaleVideoRef: clamp(ex.femaleVideoRef, 500) } : {}),
    ...(ex.frontViewRef ? { frontViewRef: clamp(ex.frontViewRef, 500) } : {}),
    ...(ex.sideViewRef ? { sideViewRef: clamp(ex.sideViewRef, 500) } : {}),
    ...(ex.trainerVideoUrl ? { trainerVideoUrl: clamp(ex.trainerVideoUrl, 500) } : {}),
    verificationStatus,
    anatomyAccurateVerified: anatomyVerified,
    movementAccurateVerified: movementVerified,
    ...(ex.reviewedBy ? { reviewedBy: clamp(ex.reviewedBy, 128) } : {}),
    ...(ex.reviewedAt ? { reviewedAt: clamp(ex.reviewedAt, 64) } : {}),
    updatedAt: serverTimestamp(),
  };
  if (!snap.exists()) {
    payload.createdAt = serverTimestamp();
  }
  await setDoc(ref, payload, { merge: true });
}

// --- Account Export & Cascade Deletion ---
async function commitDeleteDocsInChunks(refs: Array<ReturnType<typeof doc>>): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}

export async function exportAllUserAccountData(uid: string): Promise<Record<string, unknown>> {
  const safeQueryDocs = async (colName: string, field: string) => {
    try {
      const snap = await getDocs(query(collection(db, colName), where(field, '==', uid)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      return [];
    }
  };

  const [
    profileSnap,
    privateSnap,
    mealLogs,
    savedMeals,
    waterLogs,
    customFoods,
    recipes,
    recipeBookmarks,
    workoutPlans,
    dietPlans,
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
    weeklySummaries,
    planRevisions,
    dailyAdherence,
    notifications,
    aiScans,
    clientLinks,
    trainerLinks,
    aiThreadsSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'users', uid)).catch(() => null),
    getDoc(doc(db, 'users', uid, 'private', 'pii')).catch(() => null),
    safeQueryDocs('mealLogs', 'userId'),
    safeQueryDocs('savedMeals', 'userId'),
    safeQueryDocs('waterLogs', 'userId'),
    safeQueryDocs('foods', 'ownerId'),
    safeQueryDocs('recipes', 'ownerId'),
    safeQueryDocs('recipeBookmarks', 'userId'),
    safeQueryDocs('workoutPlans', 'ownerId'),
    safeQueryDocs('dietPlans', 'ownerId'),
    safeQueryDocs('workoutSessions', 'userId'),
    safeQueryDocs('progressLogs', 'userId'),
    safeQueryDocs('weeklyCheckIns', 'userId'),
    safeQueryDocs('weeklySummaries', 'userId'),
    safeQueryDocs('planRevisions', 'userId'),
    safeQueryDocs('dailyAdherence', 'userId'),
    safeQueryDocs('notifications', 'userId'),
    safeQueryDocs('ai_scans', 'userId'),
    safeQueryDocs('trainerLinks', 'clientId'),
    safeQueryDocs('trainerLinks', 'trainerId'),
    getDocs(query(collection(db, 'aiAssistantThreads'), where('userId', '==', uid))).catch(() => null),
  ]);

  const aiAssistantThreads: Array<Record<string, unknown>> = [];
  if (aiThreadsSnap && !aiThreadsSnap.empty) {
    for (const threadDoc of aiThreadsSnap.docs) {
      const msgsSnap = await getDocs(
        query(collection(db, 'aiAssistantThreads', threadDoc.id, 'messages'), where('userId', '==', uid))
      ).catch(() => null);
      aiAssistantThreads.push({
        id: threadDoc.id,
        ...threadDoc.data(),
        messages: msgsSnap ? msgsSnap.docs.map((m) => ({ id: m.id, ...m.data() })) : [],
      });
    }
  }

  return {
    exportedAt: new Date().toISOString(),
    exportFormatVersion: '2026.12-dpdp-full',
    uid,
    profile: profileSnap?.exists() ? profileSnap.data() : null,
    privateInfo: privateSnap?.exists() ? privateSnap.data() : null,
    counts: {
      mealLogs: mealLogs.length,
      workoutSessions: workoutSessions.length,
      progressLogs: progressLogs.length,
      weeklyCheckIns: weeklyCheckIns.length,
      weeklySummaries: weeklySummaries.length,
      aiAssistantThreads: aiAssistantThreads.length,
    },
    mealLogs,
    savedMeals,
    waterLogs,
    customFoods,
    recipes,
    recipeBookmarks,
    workoutPlans,
    dietPlans,
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
    weeklySummaries,
    planRevisions,
    dailyAdherence,
    notifications,
    aiScans,
    trainerLinks: [...clientLinks, ...trainerLinks],
    aiAssistantThreads,
  };
}

export async function deleteAllUserAccountData(uid: string): Promise<void> {
  const ownedCollections: Array<{ name: string; field: string }> = [
    { name: 'mealLogs', field: 'userId' },
    { name: 'savedMeals', field: 'userId' },
    { name: 'waterLogs', field: 'userId' },
    { name: 'foods', field: 'ownerId' },
    { name: 'recipes', field: 'ownerId' },
    { name: 'recipeBookmarks', field: 'userId' },
    { name: 'workoutPlans', field: 'ownerId' },
    { name: 'dietPlans', field: 'ownerId' },
    { name: 'workoutSessions', field: 'userId' },
    { name: 'progressLogs', field: 'userId' },
    { name: 'weeklyCheckIns', field: 'userId' },
    { name: 'trainerNotes', field: 'trainerId' },
    { name: 'pendingInvites', field: 'trainerId' },
    { name: 'commissionLedger', field: 'trainerId' },
    { name: 'media', field: 'ownerId' },
    { name: 'ai_scans', field: 'userId' },
    { name: 'dailyAdherence', field: 'userId' },
    { name: 'weeklySummaries', field: 'userId' },
    { name: 'planRevisions', field: 'userId' },
    { name: 'weeklyAdaptationJobs', field: 'userId' },
    { name: 'notifications', field: 'userId' },
    { name: 'trainerLinks', field: 'clientId' },
    { name: 'trainerLinks', field: 'trainerId' },
    { name: 'trainerCodes', field: 'trainerUid' },
    { name: 'invitePreviews', field: 'trainerUid' },
  ];

  try {
    for (const colInfo of ownedCollections) {
      const snap = await getDocs(query(collection(db, colInfo.name), where(colInfo.field, '==', uid)));
      if (!snap.empty) {
        await commitDeleteDocsInChunks(snap.docs.map((d) => d.ref));
      }
    }

    // Delete chatThreads & nested messages where user is client or trainer
    const threadSnaps = await Promise.all([
      getDocs(query(collection(db, 'chatThreads'), where('clientId', '==', uid))),
      getDocs(query(collection(db, 'chatThreads'), where('trainerId', '==', uid))),
    ]);
    const threadIds = new Set<string>();
    threadSnaps.forEach((s) => s.docs.forEach((d) => threadIds.add(d.id)));
    for (const tid of threadIds) {
      const msgsSnap = await getDocs(collection(db, 'chatThreads', tid, 'messages'));
      if (!msgsSnap.empty) {
        await commitDeleteDocsInChunks(msgsSnap.docs.map((d) => d.ref));
      }
      await deleteDoc(doc(db, 'chatThreads', tid)).catch(() => {});
    }

    // Delete personal AI assistant threads & nested messages
    const aiThreadsSnap = await getDocs(query(collection(db, 'aiAssistantThreads'), where('userId', '==', uid)));
    for (const aiThreadDoc of aiThreadsSnap.docs) {
      const aiMsgsSnap = await getDocs(collection(db, 'aiAssistantThreads', aiThreadDoc.id, 'messages'));
      if (!aiMsgsSnap.empty) {
        await commitDeleteDocsInChunks(aiMsgsSnap.docs.map((d) => d.ref));
      }
      await deleteDoc(doc(db, 'aiAssistantThreads', aiThreadDoc.id)).catch(() => {});
    }

    await deleteDoc(doc(db, 'notificationRateLimits', uid)).catch(() => {});
    await deleteUserStorageMedia(uid).catch(() => {});
    await deleteDoc(doc(db, 'users', uid, 'private', 'pii')).catch(() => {});
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// --- Personal AI Fitness Assistant Threads, Messages & Confirmed Draft Activation ---
function normalizeDraftForFirestore(draft: AiAssistantDraft, statusOverride?: AiAssistantDraftStatus): Record<string, unknown> {
  return {
    id: clamp(draft.id, 128) || `draft_${Date.now()}`,
    draftType: draft.draftType,
    title: clamp(draft.title, 140) || 'AI Coach Draft',
    summary: clamp(draft.summary, 400) || 'Review and confirm before applying.',
    rationale: clamp(draft.rationale, 500) || 'Personalized from your CALOTHRIX data.',
    requiresConfirmation: true,
    status: statusOverride || draft.status,
    payload: draft.payload,
  };
}

export async function createAiAssistantThread(params: {
  userId: string;
  title: string;
  topicFocus: AiAssistantTopicFocus;
  lastMessage?: string;
}): Promise<string> {
  const ref = doc(collection(db, 'aiAssistantThreads'));
  try {
    await setDoc(ref, {
      userId: params.userId,
      title: clamp(params.title, 120) || 'AI Coach Chat',
      topicFocus: params.topicFocus,
      lastMessage: clamp(params.lastMessage || '', 500),
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `aiAssistantThreads/${ref.id}`);
  }
}

export async function updateAiAssistantThreadSummary(params: {
  threadId: string;
  title?: string;
  topicFocus: AiAssistantTopicFocus;
  lastMessage: string;
  messageCount: number;
}): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      topicFocus: params.topicFocus,
      lastMessage: clamp(params.lastMessage, 500),
      messageCount: Math.max(0, Math.min(500, Math.round(params.messageCount))),
      updatedAt: serverTimestamp(),
    };
    if (params.title && params.title.trim()) {
      patch.title = clamp(params.title, 120);
    }
    await updateDoc(doc(db, 'aiAssistantThreads', params.threadId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `aiAssistantThreads/${params.threadId}`);
  }
}

export async function saveAiAssistantMessage(params: {
  threadId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  topicFocus?: AiAssistantTopicFocus;
  knownFactsUsed?: string[];
  estimatesNote?: string;
  missingInfoQuestions?: string[];
  suggestedFollowUps?: string[];
  draft?: AiAssistantDraft | null;
  draftStatus?: AiAssistantDraftStatus;
}): Promise<string> {
  const ref = doc(collection(db, 'aiAssistantThreads', params.threadId, 'messages'));
  try {
    const payload: Record<string, unknown> = {
      threadId: params.threadId,
      userId: params.userId,
      role: params.role,
      content: clamp(params.content, 6000) || ' ',
      createdAt: serverTimestamp(),
    };
    if (params.topicFocus) payload.topicFocus = params.topicFocus;
    if (Array.isArray(params.knownFactsUsed)) {
      payload.knownFactsUsed = params.knownFactsUsed.slice(0, 12).map((s) => clamp(s, 220)).filter(Boolean);
    }
    if (params.estimatesNote && params.estimatesNote.trim()) {
      payload.estimatesNote = clamp(params.estimatesNote, 800);
    }
    if (Array.isArray(params.missingInfoQuestions)) {
      payload.missingInfoQuestions = params.missingInfoQuestions.slice(0, 6).map((s) => clamp(s, 200)).filter(Boolean);
    }
    if (Array.isArray(params.suggestedFollowUps)) {
      payload.suggestedFollowUps = params.suggestedFollowUps.slice(0, 6).map((s) => clamp(s, 140)).filter(Boolean);
    }
    if (params.draft) {
      payload.draft = normalizeDraftForFirestore(params.draft, params.draftStatus);
      payload.draftStatus = params.draftStatus || params.draft.status;
    } else if (params.draftStatus) {
      payload.draftStatus = params.draftStatus;
    }

    await setDoc(ref, payload);
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `aiAssistantThreads/${params.threadId}/messages/${ref.id}`);
  }
}

export async function updateAiAssistantMessageDraft(params: {
  threadId: string;
  messageId: string;
  draft: AiAssistantDraft;
  draftStatus: AiAssistantDraftStatus;
}): Promise<void> {
  const ref = doc(db, 'aiAssistantThreads', params.threadId, 'messages', params.messageId);
  try {
    await updateDoc(ref, {
      draft: normalizeDraftForFirestore(params.draft, params.draftStatus),
      draftStatus: params.draftStatus,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `aiAssistantThreads/${params.threadId}/messages/${params.messageId}`);
  }
}

export function subscribeAiAssistantMessages(
  threadId: string,
  userId: string,
  callback: (messages: AiAssistantMessage[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'aiAssistantThreads', threadId, 'messages'),
    where('userId', '==', userId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AiAssistantMessage, 'id'>) }))
        .sort((a, b) => {
          const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? Date.now() / 1000;
          const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? Date.now() / 1000;
          return ta - tb;
        });
      callback(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `aiAssistantThreads/${threadId}/messages`)
  );
}

export async function deleteAiAssistantThread(threadId: string, userId: string): Promise<void> {
  try {
    const msgsSnap = await getDocs(
      query(collection(db, 'aiAssistantThreads', threadId, 'messages'), where('userId', '==', userId))
    );
    if (!msgsSnap.empty) {
      await commitDeleteDocsInChunks(msgsSnap.docs.map((d) => d.ref));
    }
    await deleteDoc(doc(db, 'aiAssistantThreads', threadId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `aiAssistantThreads/${threadId}`);
  }
}

export async function applyConfirmedAssistantDraft(params: {
  uid: string;
  draft: AiAssistantDraft;
  activeLink?: TrainerLink | null;
  activeWorkoutPlan?: WorkoutPlan | null;
  existingWorkoutPlans: WorkoutPlan[];
  existingDietPlans: DietPlan[];
  selectedDate: string;
  timezone?: string;
  profile?: UserProfile | null;
}): Promise<string> {
  const { uid, draft } = params;
  const todayIso = params.selectedDate || todayDateIso(params.timezone || DEFAULT_TIMEZONE);

  if (draft.draftType === 'meal_suggestion') {
    const p = draft.payload;
    await createMealLog({
      userId: uid,
      trainerId: params.activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(params.activeLink?.shareFood),
      logDate: todayIso,
      mealSlot: p.slot || 'snack',
      slotLabel: p.slotLabel || 'Meal',
      foodName: p.foodName,
      servingLabel: p.servingLabel || '1 serving',
      quantity: 1,
      calories: Math.round(p.calories),
      protein: Number(p.protein),
      carbs: Number(p.carbs),
      fat: Number(p.fat),
      source: 'manual',
      status: 'eaten',
      isEstimate: p.isEstimate,
    });
    return `Logged "${p.foodName}" (${Math.round(p.calories)} kcal) to ${todayIso}.`;
  }

  if (draft.draftType === 'diet_plan') {
    const p = draft.payload;
    const hasTrainerActiveDiet = params.existingDietPlans.some(
      (d) =>
        !d.isTemplate &&
        d.status === 'active' &&
        (d.versionMeta?.source === 'trainer' || (Boolean(d.trainerId) && d.trainerId !== d.ownerId))
    );
    if (!hasTrainerActiveDiet) {
      await Promise.all(
        params.existingDietPlans
          .filter((d) => !d.isTemplate && d.ownerId === uid && d.status === 'active')
          .map((d) => saveDietPlan({ ...d, status: 'draft' }, d.id))
      );
    }
    await saveDietPlan({
      ownerId: uid,
      title: p.title,
      targetKcal: p.targetKcal,
      targetProtein: p.targetProtein,
      targetCarbs: p.targetCarbs,
      targetFat: p.targetFat,
      isVegetarian: p.isVegetarian,
      folder: 'AI Coach Plans',
      startDate: todayDateIso(params.timezone || DEFAULT_TIMEZONE),
      isTemplate: false,
      status: hasTrainerActiveDiet ? 'draft' : 'active',
      days: p.days,
      versionMeta: {
        version: 1,
        source: 'ai_coach',
        approvalStatus: hasTrainerActiveDiet ? 'pending' : 'auto_applied',
      },
    });
    if (hasTrainerActiveDiet) {
      return `Saved AI diet plan "${p.title}" as a draft because your trainer-assigned plan remains active.`;
    }
    await updateUserProfile(uid, {
      calorieTarget: Math.round(p.targetKcal),
      proteinTarget: Math.round(p.targetProtein),
      carbsTarget: Math.round(p.targetCarbs),
      fatTarget: Math.round(p.targetFat),
    });
    return `Activated diet plan "${p.title}" and updated daily macro targets.`;
  }

  if (draft.draftType === 'workout_plan') {
    const p = draft.payload;
    await Promise.all(
      params.existingWorkoutPlans
        .filter((w) => !w.isTemplate && w.ownerId === uid && w.status === 'active')
        .map((w) => saveWorkoutPlan({ ...w, status: 'draft' }, w.id))
    );
    await saveWorkoutPlan({
      ownerId: uid,
      title: p.title,
      goalTag: p.goalTag,
      level: p.level,
      weeksCount: p.weeksCount,
      startDate: todayDateIso(params.timezone || DEFAULT_TIMEZONE),
      folder: 'AI Coach Plans',
      isTemplate: false,
      status: 'active',
      days: p.days,
    });
    return `Activated workout plan "${p.title}".`;
  }

  if (draft.draftType === 'exercise_substitution') {
    const p = draft.payload;
    const chosenIdx = Math.max(
      0,
      Math.min(p.alternatives.length - 1, p.selectedAlternativeIndex ?? 0)
    );
    const replacement = p.alternatives[chosenIdx] || p.alternatives[0];
    if (!replacement) {
      throw new Error('No replacement exercise selected.');
    }

    const activePlan = params.activeWorkoutPlan;
    if (!activePlan || !activePlan.days?.length) {
      await saveWorkoutPlan({
        ownerId: uid,
        title: `Custom Plan · ${replacement.name}`,
        goalTag: 'Custom',
        level: 'Intermediate',
        weeksCount: 4,
        startDate: todayDateIso(params.timezone || DEFAULT_TIMEZONE),
        folder: 'AI Coach Plans',
        isTemplate: false,
        status: 'active',
        days: [
          {
            dayIndex: 0,
            label: 'Day 1',
            focus: replacement.muscleGroup || 'Strength',
            durationMin: 45,
            exercises: [replacement],
          },
        ],
      });
      return `Created a new active plan featuring ${replacement.name}.`;
    }

    const targetLower = p.targetExerciseName.trim().toLowerCase();
    let replaced = false;
    const updatedDays = activePlan.days.map((day, idx) => {
      const shouldCheckDay = idx === p.dayIndex || p.dayIndex < 0 || p.dayIndex >= activePlan.days.length;
      if (!shouldCheckDay) return day;
      const nextExercises = day.exercises.map((ex) => {
        if (!replaced && ex.name.toLowerCase() === targetLower) {
          replaced = true;
          return {
            ...replacement,
            sets: replacement.sets || ex.sets,
            reps: replacement.reps || ex.reps,
            restSec: replacement.restSec || ex.restSec,
          };
        }
        return ex;
      });
      return { ...day, exercises: nextExercises };
    });

    if (!replaced) {
      const fallbackDays = activePlan.days.map((day) => ({
        ...day,
        exercises: day.exercises.map((ex) => {
          if (!replaced && (ex.name.toLowerCase().includes(targetLower) || targetLower.includes(ex.name.toLowerCase()))) {
            replaced = true;
            return replacement;
          }
          return ex;
        }),
      }));
      if (!replaced) {
        const dayTarget = Math.max(0, Math.min(activePlan.days.length - 1, p.dayIndex || 0));
        fallbackDays[dayTarget] = {
          ...fallbackDays[dayTarget],
          exercises: [...fallbackDays[dayTarget].exercises, replacement],
        };
      }
      if (activePlan.ownerId === uid) {
        await saveWorkoutPlan({ ...activePlan, days: fallbackDays }, activePlan.id);
      } else {
        await Promise.all(
          params.existingWorkoutPlans
            .filter((w) => !w.isTemplate && w.ownerId === uid && w.status === 'active')
            .map((w) => saveWorkoutPlan({ ...w, status: 'draft' }, w.id))
        );
        await saveWorkoutPlan({
          ownerId: uid,
          title: `${activePlan.title} (AI Swap)`,
          goalTag: activePlan.goalTag,
          level: activePlan.level,
          weeksCount: activePlan.weeksCount,
          startDate: activePlan.startDate,
          folder: 'AI Coach Plans',
          isTemplate: false,
          status: 'active',
          days: fallbackDays,
        });
      }
      return `Swapped to ${replacement.name} in your active workout plan.`;
    }

    if (activePlan.ownerId === uid) {
      await saveWorkoutPlan({ ...activePlan, days: updatedDays }, activePlan.id);
    } else {
      await Promise.all(
        params.existingWorkoutPlans
          .filter((w) => !w.isTemplate && w.ownerId === uid && w.status === 'active')
          .map((w) => saveWorkoutPlan({ ...w, status: 'draft' }, w.id))
      );
      await saveWorkoutPlan({
        ownerId: uid,
        title: `${activePlan.title} (AI Swap)`,
        goalTag: activePlan.goalTag,
        level: activePlan.level,
        weeksCount: activePlan.weeksCount,
        startDate: activePlan.startDate,
        folder: 'AI Coach Plans',
        isTemplate: false,
        status: 'active',
        days: updatedDays,
      });
    }
    return `Replaced "${p.targetExerciseName}" with "${replacement.name}".`;
  }

  if (draft.draftType === 'goal_adjustment') {
    const p = draft.payload;
    await updateUserProfile(uid, {
      goal: p.recommendedGoal,
      progressRate: p.recommendedRate,
      ...(typeof p.proposedWeightTargetKg === 'number'
        ? { targetWeightKg: p.proposedWeightTargetKg }
        : {}),
      bmr: p.bmr,
      tdee: p.tdee,
      calorieTarget: p.calorieTarget,
      proteinTarget: p.proteinTarget,
      carbsTarget: p.carbsTarget,
      fatTarget: p.fatTarget,
      fiberTargetG: p.fiberTargetG,
      calculationVersion: CALCULATION_VERSION,
    });
    return `Updated your goal targets to ${p.calorieTarget} kcal (${p.proteinTarget}g protein).`;
  }

  // weekly_action_plan
  const wap = draft.payload;
  await updateUserProfile(uid, {
    calorieTarget: Math.round(wap.calorieTarget),
    proteinTarget: Math.round(wap.proteinTargetG),
    trainingDaysPerWeek: Math.max(1, Math.min(7, Math.round(wap.targetSessions))),
  });
  return `Confirmed "${wap.weekLabel}" and synced your weekly targets.`;
}

// --- Phase 6: Explicit Human Approval & Publish Flow for Trainer Copilot Drafts ---

export async function approveAndPublishTrainerDietDraft(params: {
  trainerId: string;
  draft: Extract<TrainerCopilotDraft, { draftType: 'diet_plan' }>;
  clientIds: string[];
  startDate?: string;
  clientPermission?: TrainerEditPermission;
  verifiedActiveClientIds?: string[];
}): Promise<{ planIds: string[]; approvedAtIso: string }> {
  if (params.draft.status === 'rejected') {
    throw new Error('Rejected drafts cannot be assigned to clients.');
  }
  const uniqueIds = Array.from(new Set(params.clientIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one active client to assign this diet plan.');
  }
  if (params.verifiedActiveClientIds) {
    const allowed = new Set(params.verifiedActiveClientIds);
    const unlinked = uniqueIds.filter((id) => !allowed.has(id));
    if (unlinked.length > 0) {
      throw new Error('Forbidden: target client does not have an active trainer link.');
    }
  }

  const approvedAtIso = new Date().toISOString();
  const payload: TrainerCopilotDietDraftPayload = params.draft.payload;
  const planIds = await bulkAssignDietPlan({
    plan: {
      ownerId: params.trainerId,
      trainerId: params.trainerId,
      title: payload.title,
      targetKcal: payload.targetKcal,
      targetProtein: payload.targetProtein,
      targetCarbs: payload.targetCarbs,
      targetFat: payload.targetFat,
      targetFiberG: payload.targetFiberG,
      isVegetarian: payload.isVegetarian,
      folder: payload.goal || 'AI Copilot',
      status: 'active',
      startDate: params.startDate,
      days: payload.days,
      trainerPermissions: {
        clientCanEdit: params.clientPermission || 'swaps_only',
      },
      versionMeta: {
        version: 1,
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: params.trainerId,
        approvedAt: approvedAtIso,
      },
    },
    clientIds: uniqueIds,
    startDate: params.startDate,
  });

  return { planIds, approvedAtIso };
}

export async function approveAndPublishTrainerWorkoutDraft(params: {
  trainerId: string;
  draft: Extract<TrainerCopilotDraft, { draftType: 'workout_plan' }>;
  clientIds: string[];
  startDate?: string;
  verifiedActiveClientIds?: string[];
}): Promise<{ planIds: string[]; approvedAtIso: string }> {
  if (params.draft.status === 'rejected') {
    throw new Error('Rejected drafts cannot be assigned to clients.');
  }
  const uniqueIds = Array.from(new Set(params.clientIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one active client to assign this workout plan.');
  }
  if (params.verifiedActiveClientIds) {
    const allowed = new Set(params.verifiedActiveClientIds);
    const unlinked = uniqueIds.filter((id) => !allowed.has(id));
    if (unlinked.length > 0) {
      throw new Error('Forbidden: target client does not have an active trainer link.');
    }
  }

  const approvedAtIso = new Date().toISOString();
  const payload: TrainerCopilotWorkoutDraftPayload = params.draft.payload;
  const planIds = await bulkAssignWorkoutPlan({
    plan: {
      ownerId: params.trainerId,
      trainerId: params.trainerId,
      title: payload.title,
      goalTag: payload.goalTag || 'Strength',
      level: payload.level || 'Intermediate',
      weeksCount: Math.max(1, payload.weeksCount || 4),
      folder: payload.goalTag || 'AI Copilot',
      status: 'active',
      startDate: params.startDate,
      days: payload.days,
      versionMeta: {
        version: 1,
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: params.trainerId,
        approvedAt: approvedAtIso,
      },
    },
    clientIds: uniqueIds,
    startDate: params.startDate,
  });

  return { planIds, approvedAtIso };
}

export async function saveTrainerCopilotDraftAsTemplate(params: {
  trainerId: string;
  draft: TrainerCopilotDraft;
  startDate?: string;
}): Promise<string> {
  if (params.draft.status === 'rejected') {
    throw new Error('Rejected drafts cannot be saved as templates.');
  }
  const approvedAtIso = new Date().toISOString();
  if (params.draft.draftType === 'diet_plan') {
    const p = params.draft.payload;
    return saveDietPlan({
      ownerId: params.trainerId,
      trainerId: params.trainerId,
      clientId: '',
      title: p.title,
      targetKcal: p.targetKcal,
      targetProtein: p.targetProtein,
      targetCarbs: p.targetCarbs,
      targetFat: p.targetFat,
      targetFiberG: p.targetFiberG,
      isVegetarian: p.isVegetarian,
      folder: p.goal || 'AI Copilot',
      startDate: params.startDate,
      isTemplate: true,
      status: 'active',
      days: p.days,
      versionMeta: {
        version: 1,
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: params.trainerId,
        approvedAt: approvedAtIso,
      },
    });
  }
  if (params.draft.draftType === 'workout_plan') {
    const p = params.draft.payload;
    return saveWorkoutPlan({
      ownerId: params.trainerId,
      trainerId: params.trainerId,
      clientId: '',
      title: p.title,
      goalTag: p.goalTag || 'Strength',
      level: p.level || 'Intermediate',
      weeksCount: Math.max(1, p.weeksCount || 4),
      folder: p.goalTag || 'AI Copilot',
      startDate: params.startDate,
      isTemplate: true,
      status: 'active',
      days: p.days,
      versionMeta: {
        version: 1,
        source: 'trainer',
        approvalStatus: 'approved',
        approvedBy: params.trainerId,
        approvedAt: approvedAtIso,
      },
    });
  }
  throw new Error('Only diet or workout drafts can be saved as templates.');
}

export async function sendApprovedCopilotMessageDraft(params: {
  trainerId: string;
  trainerName: string;
  clientId: string;
  clientName: string;
  messageText: string;
}): Promise<string> {
  const clean = clamp(params.messageText, 2000);
  if (!clean) {
    throw new Error('Message text cannot be empty.');
  }
  const threadId = await ensureChatThread({
    trainerId: params.trainerId,
    clientId: params.clientId,
    trainerName: params.trainerName,
    clientName: params.clientName,
  });
  await sendChatMessage({
    threadId,
    trainerId: params.trainerId,
    clientId: params.clientId,
    senderId: params.trainerId,
    content: clean,
  });
  return threadId;
}

