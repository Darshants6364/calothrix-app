import { trackEvent } from '../lib/analytics.ts';
import { emitTableChange, handleDatabaseError, OperationType, subscribeTableChange, supabase } from '../lib/supabase.ts';
import { domainToRow, rowToDomain, serverNowMarker, toAppTimestamp } from '../shared/supabaseMappers.ts';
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
  EquipmentProfile,
  ExerciseDef,
  FoodFavoriteRecord,
  FoodItem,
  FoodRecentRecord,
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
import {
  enqueueOfflineMealLog,
  enqueueOfflineWaterLog,
  isLikelyNetworkOffline,
  makeClientRequestId,
} from './offlineFoodQueue.ts';

export type Unsubscribe = () => void;

const clamp = (val: string | undefined, max: number): string =>
  (val || '').trim().slice(0, max);

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
}

function generateId(prefix = ''): string {
  const core =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${core}` : core;
}

function stripUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj.map((item) => stripUndefined(item)).filter((item) => item !== undefined) as unknown as T;
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return obj;
}

function sanitizeMealSlot(raw: string | undefined): string {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || 'meal';
}

const VALID_MEAL_SOURCES = new Set<string>([
  'manual',
  'ai_photo',
  'coach_plan',
  'recipe',
  'saved_meal',
  'barcode',
]);

function normalizeMealSource(raw: string | undefined): 'manual' | 'ai_photo' | 'coach_plan' | 'recipe' | 'saved_meal' | 'barcode' {
  if (raw === 'food_search') return 'manual';
  if (raw && VALID_MEAL_SOURCES.has(raw)) {
    return raw as 'manual' | 'ai_photo' | 'coach_plan' | 'recipe' | 'saved_meal' | 'barcode';
  }
  return 'manual';
}

const VALID_MEAL_STATUSES = new Set<string>(['logged', 'planned', 'eaten', 'swapped']);

function normalizeMealStatus(raw: string | undefined): 'logged' | 'planned' | 'eaten' | 'swapped' {
  if (raw === 'skipped') return 'logged';
  if (raw && VALID_MEAL_STATUSES.has(raw)) {
    return raw as 'logged' | 'planned' | 'eaten' | 'swapped';
  }
  return 'logged';
}

function safeFiniteInt(val: unknown, fallback = 0, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeFiniteNumber(val: unknown, fallback = 0, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeIsoDate(raw: string | undefined, timezone = DEFAULT_TIMEZONE): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return todayDateIso(timezone);
}

// --- User Profile & Private PII ---
export async function fetchUserDocuments(
  uid: string
): Promise<{ profile: UserProfile | null; privateInfo: UserPrivateInfo | null }> {
  try {
    const [{ data: userRow, error: userErr }, { data: piiRow, error: piiErr }] = await Promise.all([
      supabase.from('users').select('*').eq('uid', uid).maybeSingle(),
      supabase.from('user_private_info').select('*').eq('uid', uid).maybeSingle(),
    ]);
    if (userErr) handleDatabaseError(userErr, OperationType.GET, `users/${uid}`);
    if (piiErr) handleDatabaseError(piiErr, OperationType.GET, `user_private_info/${uid}`);
    return {
      profile: userRow ? rowToDomain<UserProfile>('users', userRow) : null,
      privateInfo: piiRow ? rowToDomain<UserPrivateInfo>('user_private_info', piiRow) : null,
    };
  } catch (error) {
    handleDatabaseError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function createUserDocumentsWithConsent(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  version?: string;
}): Promise<{ profile: UserProfile; privateInfo: UserPrivateInfo }> {
  const consentVersion = clamp(params.version || DPDP_CONSENT_VERSION, 32);

  try {
    const [{ data: existingUser }, { data: existingPii }] = await Promise.all([
      supabase.from('users').select('*').eq('uid', params.uid).maybeSingle(),
      supabase.from('user_private_info').select('*').eq('uid', params.uid).maybeSingle(),
    ]);

    let profile: UserProfile;
    if (!existingUser) {
      const baseCode = clamp(
        params.displayName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'COACH',
        12
      );
      const code = `${baseCode}-${params.uid.slice(0, 4).toUpperCase()}`;
      const newProfileDomain: UserProfile = {
        uid: params.uid,
        displayName: clamp(params.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX) || 'Calotrix User',
        photoUrl: clamp(params.photoUrl, 2000),
        role: 'client',
        activeMode: 'client',
        referralCode: code,
        appearance: 'dark',
        units: 'metric',
        onboardingCompleted: false,
        calorieTarget: 2200,
        proteinTarget: 140,
        carbsTarget: 250,
        fatTarget: 70,
        streakDays: 0,
        isPro: false,
        proPlan: 'free',
        coachAlerts: true,
        activeTrainerId: '',
        notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
        timezone: DEFAULT_TIMEZONE,
        dpdpConsentAt: new Date().toISOString(),
        dpdpConsentVersion: consentVersion,
      };
      const row = domainToRow('users', {
        ...newProfileDomain,
        dpdpConsentAt: serverNowMarker(),
        createdAt: serverNowMarker(),
        updatedAt: serverNowMarker(),
      });
      const { data: inserted, error } = await supabase
        .from('users')
        .upsert(row, { onConflict: 'uid' })
        .select('*')
        .single();
      if (error) throw error;
      emitTableChange('users');
      profile = rowToDomain<UserProfile>('users', inserted);
    } else {
      const existing = rowToDomain<UserProfile>('users', existingUser);
      if (!existing.dpdpConsentAt) {
        const { data: updated, error } = await supabase
          .from('users')
          .update(
            domainToRow('users', {
              dpdpConsentAt: serverNowMarker(),
              dpdpConsentVersion: consentVersion,
              updatedAt: serverNowMarker(),
            })
          )
          .eq('uid', params.uid)
          .select('*')
          .single();
        if (error) throw error;
        emitTableChange('users');
        profile = rowToDomain<UserProfile>('users', updated);
      } else {
        profile = {
          ...existing,
          dpdpConsentVersion: existing.dpdpConsentVersion || consentVersion,
        };
      }
    }

    let privateInfo: UserPrivateInfo;
    if (!existingPii) {
      const clampedEmail = clamp(params.email, 200);
      const newPii: UserPrivateInfo = {
        uid: params.uid,
        email: clampedEmail.length >= 3 ? clampedEmail : 'user@calotrix.app',
        payoutUpi: '',
        phone: '',
      };
      const { data: insertedPii, error: piiErr } = await supabase
        .from('user_private_info')
        .upsert(
          domainToRow('user_private_info', { ...newPii, updatedAt: serverNowMarker() }),
          { onConflict: 'uid' }
        )
        .select('*')
        .single();
      if (piiErr) throw piiErr;
      emitTableChange('user_private_info');
      privateInfo = rowToDomain<UserPrivateInfo>('user_private_info', insertedPii);
    } else {
      privateInfo = rowToDomain<UserPrivateInfo>('user_private_info', existingPii);
    }

    return { profile, privateInfo };
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Partial<Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverNowMarker() };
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
        if (key === 'referralTrainerId' && val === uid) continue;
        if (key === 'displayName') {
          const cleanName = clamp(String(val), BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
          if (cleanName) clean[key] = cleanName;
          continue;
        }
        if (key === 'role') {
          clean[key] = val === 'trainer' || val === 'both' ? 'trainer' : 'client';
          continue;
        }
        if (key === 'activeMode') {
          clean[key] = val === 'trainer' ? 'trainer' : 'client';
          continue;
        }
        if (key === 'birthYear') {
          if (val === null) {
            clean[key] = null;
          } else {
            const yr = Math.round(Number(val));
            if (Number.isFinite(yr) && yr >= 1920 && yr <= 2020) clean[key] = yr;
          }
          continue;
        }
        if (
          key === 'weightKg' ||
          key === 'targetWeightKg' ||
          key === 'heightCm' ||
          key === 'bmr' ||
          key === 'tdee' ||
          key === 'calorieTarget' ||
          key === 'proteinTarget' ||
          key === 'carbsTarget' ||
          key === 'fatTarget' ||
          key === 'fiberTargetG' ||
          key === 'trainingDaysPerWeek' ||
          key === 'streakDays'
        ) {
          const n = Number(val);
          if (Number.isFinite(n)) clean[key] = n;
          continue;
        }
        if (key === 'mealSlots' && Array.isArray(val)) {
          clean[key] = val.slice(0, 10).map((s) => {
            const slot = s as { id?: string; label?: string; timeLabel?: string };
            return {
              id: sanitizeMealSlot(slot?.id || slot?.label),
              label: clamp(slot?.label, 40) || 'Meal',
              timeLabel: clamp(slot?.timeLabel, 20) || '12:00 pm',
            };
          });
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
          clean[key] = serverNowMarker();
          continue;
        }
        clean[key] = val;
      }
    }
    const { error } = await supabase
      .from('users')
      .update(domainToRow('users', clean))
      .eq('uid', uid);
    if (error) throw error;
    emitTableChange('users');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, path);
  }
}

export async function acceptDpdpConsent(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  version?: string;
}): Promise<{ profile: UserProfile; privateInfo: UserPrivateInfo; wasCreated: boolean }> {
  const { data: userSnap } = await supabase.from('users').select('uid').eq('uid', params.uid).maybeSingle();
  const wasCreated = !userSnap;
  const res = await createUserDocumentsWithConsent(params);
  return { ...res, wasCreated };
}

export async function updatePrivateInfo(
  uid: string,
  updates: Partial<Pick<UserPrivateInfo, 'email' | 'payoutUpi' | 'phone'>>
): Promise<void> {
  const path = `user_private_info/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverNowMarker() };
    if (updates.email !== undefined) {
      const cleanEmail = clamp(updates.email, 200);
      if (cleanEmail.length >= 3) clean.email = cleanEmail;
    }
    if (updates.payoutUpi !== undefined) clean.payoutUpi = clamp(updates.payoutUpi, 100);
    if (updates.phone !== undefined) clean.phone = clamp(updates.phone, 30);
    const { error } = await supabase
      .from('user_private_info')
      .upsert(domainToRow('user_private_info', clean, { idField: 'uid', idValue: uid }), {
        onConflict: 'uid',
      });
    if (error) throw error;
    emitTableChange('user_private_info');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, path);
  }
}

// --- Trainer Referral Codes & Linking ---
export async function publishTrainerCode(entry: TrainerCodeEntry): Promise<void> {
  const code = entry.code.trim().toUpperCase().replace(/[^A-Z0-9_\-]/g, '').slice(0, 32);
  if (code.length < 3) {
    throw new Error('Referral code must be at least 3 characters (letters, numbers, hyphen).');
  }
  const path = `trainer_codes/${code}`;
  try {
    const { data: existing, error: getErr } = await supabase
      .from('trainer_codes')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (getErr) throw getErr;

    if (existing && existing.trainer_uid === entry.trainerUid) {
      const { error } = await supabase
        .from('trainer_codes')
        .update(
          domainToRow('trainer_codes', {
            trainerName: clamp(entry.trainerName, 100) || 'Coach',
            trainerPhotoUrl: clamp(entry.trainerPhotoUrl, 2000),
            specialty: clamp(entry.specialty, 120),
            updatedAt: serverNowMarker(),
          })
        )
        .eq('code', code);
      if (error) throw error;
    } else if (!existing) {
      const { error } = await supabase.from('trainer_codes').insert(
        domainToRow('trainer_codes', {
          code,
          trainerUid: entry.trainerUid,
          trainerName: clamp(entry.trainerName, 100) || 'Coach',
          trainerPhotoUrl: clamp(entry.trainerPhotoUrl, 2000),
          specialty: clamp(entry.specialty || 'Fat loss & strength coach', 120),
          updatedAt: serverNowMarker(),
        })
      );
      if (error) throw error;
    } else {
      throw new Error('This referral code is already registered to another trainer.');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already registered')) {
      throw error;
    }
    handleDatabaseError(error, OperationType.WRITE, path);
  }
}

export async function lookupTrainerByCode(code: string): Promise<TrainerCodeEntry | null> {
  const normalized = code.trim().toUpperCase();
  if (!BLUEPRINT_LIMITS.REFERRAL_CODE_REGEX.test(normalized)) {
    return null;
  }
  try {
    const { data } = await supabase
      .from('trainer_codes')
      .select('*')
      .eq('code', normalized)
      .maybeSingle();
    return data ? rowToDomain<TrainerCodeEntry>('trainer_codes', data) : null;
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
      const invMatch = trimmed.match(/invite=([a-zA-Z0-9_\-]+)/);
      const coachMatch = trimmed.match(/coach=([a-zA-Z0-9_\-]+)/i);
      if (invMatch) inviteId = invMatch[1].trim();
      if (coachMatch) code = coachMatch[1].trim().toUpperCase();
    }
  } else {
    code = trimmed.toUpperCase();
  }

  return { inviteId, code, rawToken: trimmed };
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
        emitTableChange('trainer_links');
        emitTableChange('users');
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

  let codeData: TrainerCodeEntry | null = null;
  try {
    codeData = await lookupTrainerByCode(normalized);
  } catch (error) {
    handleDatabaseError(error, OperationType.GET, `trainer_codes/${normalized}`);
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
  const sharePhotos = params.sharing?.sharePhotos ?? false;

  const linkId = sanitizeId(`${codeData.trainerUid}_${params.clientUid}`);
  const linkPath = `trainer_links/${linkId}`;
  try {
    const { data: prevLinks } = await supabase
      .from('trainer_links')
      .select('id, status')
      .eq('client_id', params.clientUid);
    for (const prev of prevLinks || []) {
      if (prev.id !== linkId && prev.status === 'active') {
        await supabase
          .from('trainer_links')
          .update({ status: 'disconnected', updated_at: new Date().toISOString() })
          .eq('id', prev.id);
      }
    }

    const payload = {
      id: linkId,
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
    };

    const { error: upsertErr } = await supabase
      .from('trainer_links')
      .upsert(domainToRow('trainer_links', { ...payload, updatedAt: serverNowMarker() }), {
        onConflict: 'id',
      });
    if (upsertErr) throw upsertErr;
    emitTableChange('trainer_links');

    const { data: clientUser } = await supabase
      .from('users')
      .select('referral_trainer_id')
      .eq('uid', params.clientUid)
      .maybeSingle();
    const existingReferralTrainerId = clientUser ? String(clientUser.referral_trainer_id || '') : '';
    await updateUserProfile(params.clientUid, {
      activeTrainerId: codeData.trainerUid,
      ...(existingReferralTrainerId ? {} : { referralTrainerId: codeData.trainerUid }),
    });

    if (params.inviteId) {
      await acceptPendingInvite(params.inviteId, params.clientUid).catch(() => {});
    }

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

    return payload;
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, linkPath);
  }
}

export async function updateTrainerLinkSharing(params: {
  linkId: string;
  clientId: string;
  updates: Partial<Pick<TrainerLink, 'shareFood' | 'shareWorkouts' | 'shareWeight' | 'sharePhotos' | 'status'>>;
}): Promise<void> {
  const path = `trainer_links/${params.linkId}`;
  try {
    const { error } = await supabase
      .from('trainer_links')
      .update(domainToRow('trainer_links', { ...params.updates, updatedAt: serverNowMarker() }))
      .eq('id', params.linkId);
    if (error) throw error;
    emitTableChange('trainer_links');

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
    handleDatabaseError(error, OperationType.UPDATE, path);
  }
}

export async function updateTrainerLinkAttention(
  linkId: string,
  attentionStatus: 'none' | 'needs_attention' | 'done',
  attentionReason = ''
): Promise<void> {
  try {
    const { error } = await supabase
      .from('trainer_links')
      .update(
        domainToRow('trainer_links', {
          attentionStatus,
          attentionReason: clamp(attentionReason, 200),
          updatedAt: serverNowMarker(),
        })
      )
      .eq('id', linkId);
    if (error) throw error;
    emitTableChange('trainer_links');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `trainer_links/${linkId}`);
  }
}

export async function dismissTrainerAlert(linkId: string, alertId: string): Promise<void> {
  try {
    const { data, error: getErr } = await supabase
      .from('trainer_links')
      .select('dismissed_alerts')
      .eq('id', linkId)
      .maybeSingle();
    if (getErr) throw getErr;
    const current = Array.isArray(data?.dismissed_alerts) ? (data.dismissed_alerts as string[]) : [];
    const next = Array.from(new Set([...current, alertId]));
    const { error } = await supabase
      .from('trainer_links')
      .update({ dismissed_alerts: next, updated_at: new Date().toISOString() })
      .eq('id', linkId);
    if (error) throw error;
    emitTableChange('trainer_links');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `trainer_links/${linkId}`);
  }
}

// --- Daily Adherence ---
export async function syncDailyAdherence(userId: string, explicitDate?: string): Promise<void> {
  if (!userId) return;
  try {
    const { data: userRow } = await supabase.from('users').select('*').eq('uid', userId).maybeSingle();
    const userData = userRow ? rowToDomain<UserProfile>('users', userRow) : null;
    const date = explicitDate || todayDateIso(userData?.timezone || DEFAULT_TIMEZONE);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;

    const [{ data: linkRows }, { data: mealRows }, { data: workoutRows }, { data: progressRows }] =
      await Promise.all([
        supabase.from('trainer_links').select('*').eq('client_id', userId),
        supabase.from('meal_logs').select('*').eq('user_id', userId).eq('log_date', date),
        supabase.from('workout_sessions').select('*').eq('user_id', userId).eq('session_date', date),
        supabase.from('progress_logs').select('*').eq('user_id', userId).eq('log_date', date),
      ]);

    const activeLink = (linkRows || [])
      .map((r) => rowToDomain<TrainerLink>('trainer_links', r))
      .find((l) => l.status === 'active');

    const mealLogs = (mealRows || []).map((r) => rowToDomain<MealLog>('meal_logs', r));
    const workoutSessions = (workoutRows || []).map((r) => rowToDomain<WorkoutSession>('workout_sessions', r));
    const progressLogs = (progressRows || []).map((r) => rowToDomain<ProgressLog>('progress_logs', r));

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
    await supabase
      .from('daily_adherence')
      .upsert(
        domainToRow(
          'daily_adherence',
          {
            ...computed,
            lastActive: serverNowMarker(),
            updatedAt: serverNowMarker(),
          },
          { idField: 'id', idValue: docId }
        ),
        { onConflict: 'id' }
      );
    emitTableChange('daily_adherence');
  } catch {
    // Adherence sync should never block primary logging UX
  }
}

// --- Meal Logs & Water ---
export async function createMealLog(
  input: Omit<MealLog, 'id' | 'createdAt' | 'updatedAt'> & { skipOfflineQueue?: boolean }
): Promise<string> {
  const id = generateId('meal');
  const clientRequestId = clamp(input.clientRequestId, 128) || makeClientRequestId('meal');
  const logDate = safeIsoDate(input.logDate);
  const mealSlot = sanitizeMealSlot(input.mealSlot);
  const source = normalizeMealSource(input.source);
  const status = normalizeMealStatus(input.status);
  const calories = safeFiniteInt(input.calories, 0, 0, 20000);
  const protein = safeFiniteInt(input.protein, 0, 0, 2000);
  const carbs = safeFiniteInt(input.carbs, 0, 0, 3000);
  const fat = safeFiniteInt(input.fat, 0, 0, 1500);
  const quantity = safeFiniteNumber(input.quantity ?? 1, 1, 0.1, 100);

  if (!input.skipOfflineQueue && typeof navigator !== 'undefined' && navigator.onLine === false) {
    enqueueOfflineMealLog({ ...input, logDate, clientRequestId });
    emitTableChange('meal_logs');
    return `offline_${clientRequestId}`;
  }

  try {
    const payload: Record<string, unknown> = {
      id,
      userId: input.userId,
      trainerId: clamp(input.trainerId, 128),
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      logDate,
      mealSlot,
      foodName: clamp(input.foodName, BLUEPRINT_LIMITS.MEAL_FOOD_NAME_MAX) || 'Meal item',
      servingLabel: clamp(input.servingLabel || '1 serving', 80) || '1 serving',
      quantity,
      calories,
      protein,
      carbs,
      fat,
      source,
      status,
      photoUrl: clamp(input.photoUrl, 2000),
      coachNote: clamp(input.coachNote, 500),
      clientRequestId,
      createdAt: serverNowMarker(),
      updatedAt: serverNowMarker(),
    };
    if (input.grams !== undefined && Number.isFinite(Number(input.grams))) {
      payload.grams = Math.max(1, Math.round(Number(input.grams)));
    }
    if (input.fiber !== undefined && Number.isFinite(Number(input.fiber))) {
      payload.fiber = Number(Math.max(0, Number(input.fiber)).toFixed(1));
    }
    if (
      input.preparationState === 'raw' ||
      input.preparationState === 'cooked' ||
      input.preparationState === 'dry' ||
      input.preparationState === 'ready'
    ) {
      payload.preparationState = input.preparationState;
    }
    if (
      input.reliabilityLabel === 'verified_catalog' ||
      input.reliabilityLabel === 'deterministic_estimate' ||
      input.reliabilityLabel === 'ai_estimate'
    ) {
      payload.reliabilityLabel = input.reliabilityLabel;
    }
    if (input.slotLabel && clamp(input.slotLabel, 50)) payload.slotLabel = clamp(input.slotLabel, 50);
    if (input.mealTime && clamp(input.mealTime, 20)) payload.mealTime = clamp(input.mealTime, 20);
    if (input.isEstimate !== undefined) payload.isEstimate = Boolean(input.isEstimate);
    if (input.matchedFoodId && clamp(input.matchedFoodId, 128)) payload.matchedFoodId = clamp(input.matchedFoodId, 128);
    if (input.replacedPlannedFood && clamp(input.replacedPlannedFood, 150)) {
      payload.replacedPlannedFood = clamp(input.replacedPlannedFood, 150);
    }

    const { error } = await supabase.from('meal_logs').insert(domainToRow('meal_logs', payload));
    if (error) {
      // Idempotent client_request_id deduplication conflict -> fetch existing record ID
      if ((error as { code?: string }).code === '23505') {
        const { data: existing } = await supabase
          .from('meal_logs')
          .select('id')
          .eq('user_id', input.userId)
          .eq('client_request_id', clientRequestId)
          .maybeSingle();
        if (existing?.id) return String(existing.id);
      }
      throw error;
    }
    emitTableChange('meal_logs');
    syncDailyAdherence(input.userId, logDate).catch(() => {});
    trackEvent('meal_logged', { source, calories });
    return id;
  } catch (error) {
    if (!input.skipOfflineQueue && isLikelyNetworkOffline(error)) {
      enqueueOfflineMealLog({ ...input, logDate, clientRequestId });
      emitTableChange('meal_logs');
      return `offline_${clientRequestId}`;
    }
    handleDatabaseError(error, OperationType.CREATE, `meal_logs/${id}`);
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
    const clean: Record<string, unknown> = {
      status: normalizeMealStatus(status),
      updatedAt: serverNowMarker(),
    };
    if (foodOverride?.foodName !== undefined) {
      const cleanFood = clamp(foodOverride.foodName, 150);
      if (cleanFood) clean.foodName = cleanFood;
    }
    if (foodOverride?.servingLabel !== undefined) clean.servingLabel = clamp(foodOverride.servingLabel, 80);
    if (foodOverride?.calories !== undefined && Number.isFinite(Number(foodOverride.calories))) {
      clean.calories = Math.max(0, Math.round(Number(foodOverride.calories)));
    }
    if (foodOverride?.protein !== undefined && Number.isFinite(Number(foodOverride.protein))) {
      clean.protein = Math.max(0, Math.round(Number(foodOverride.protein)));
    }
    if (foodOverride?.carbs !== undefined && Number.isFinite(Number(foodOverride.carbs))) {
      clean.carbs = Math.max(0, Math.round(Number(foodOverride.carbs)));
    }
    if (foodOverride?.fat !== undefined && Number.isFinite(Number(foodOverride.fat))) {
      clean.fat = Math.max(0, Math.round(Number(foodOverride.fat)));
    }
    if (foodOverride?.fiber !== undefined && Number.isFinite(Number(foodOverride.fiber))) {
      clean.fiber = Number(Math.max(0, Number(foodOverride.fiber)).toFixed(1));
    }
    if (
      foodOverride?.preparationState === 'raw' ||
      foodOverride?.preparationState === 'cooked' ||
      foodOverride?.preparationState === 'dry' ||
      foodOverride?.preparationState === 'ready'
    ) {
      clean.preparationState = foodOverride.preparationState;
    }
    if (
      foodOverride?.reliabilityLabel === 'verified_catalog' ||
      foodOverride?.reliabilityLabel === 'deterministic_estimate' ||
      foodOverride?.reliabilityLabel === 'ai_estimate'
    ) {
      clean.reliabilityLabel = foodOverride.reliabilityLabel;
    }
    if (foodOverride?.isEstimate !== undefined) clean.isEstimate = Boolean(foodOverride.isEstimate);
    if (foodOverride?.matchedFoodId !== undefined) clean.matchedFoodId = clamp(foodOverride.matchedFoodId, 128);
    if (foodOverride?.replacedPlannedFood !== undefined) {
      clean.replacedPlannedFood = clamp(foodOverride.replacedPlannedFood, 150);
    }
    if (foodOverride?.slotLabel !== undefined) clean.slotLabel = clamp(foodOverride.slotLabel, 50);
    if (foodOverride?.mealTime !== undefined) clean.mealTime = clamp(foodOverride.mealTime, 20);

    const { data, error } = await supabase
      .from('meal_logs')
      .update(domainToRow('meal_logs', clean))
      .eq('id', logId)
      .select('user_id, log_date')
      .maybeSingle();
    if (error) throw error;
    emitTableChange('meal_logs');
    if (data?.user_id && data?.log_date) {
      syncDailyAdherence(data.user_id, data.log_date).catch(() => {});
    }
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `meal_logs/${logId}`);
  }
}

export async function deleteMealLog(logId: string): Promise<void> {
  try {
    const { data } = await supabase
      .from('meal_logs')
      .select('user_id, log_date')
      .eq('id', logId)
      .maybeSingle();
    const { error } = await supabase.from('meal_logs').delete().eq('id', logId);
    if (error) throw error;
    emitTableChange('meal_logs');
    if (data?.user_id && data?.log_date) {
      syncDailyAdherence(data.user_id, data.log_date).catch(() => {});
    }
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `meal_logs/${logId}`);
  }
}

// --- Saved Meals ---
export async function createSavedMeal(
  input: Omit<SavedMeal, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = generateId('sm');
  try {
    const items = input.items.slice(0, 25).map((it) =>
      stripUndefined({
        ...(it.foodId ? { foodId: clamp(it.foodId, 128) } : {}),
        foodName: clamp(it.foodName, 150) || 'Meal item',
        servingLabel: clamp(it.servingLabel || '1 serving', 80) || '1 serving',
        ...(it.grams !== undefined && Number.isFinite(Number(it.grams))
          ? { grams: Math.max(1, Math.round(Number(it.grams))) }
          : {}),
        quantity: safeFiniteNumber(it.quantity ?? 1, 1, 0.25, 100),
        calories: safeFiniteInt(it.calories, 0, 0, 20000),
        protein: safeFiniteInt(it.protein, 0, 0, 2000),
        carbs: safeFiniteInt(it.carbs, 0, 0, 3000),
        fat: safeFiniteInt(it.fat, 0, 0, 1500),
        ...(it.fiber !== undefined && Number.isFinite(Number(it.fiber))
          ? { fiber: Number(Math.max(0, Number(it.fiber)).toFixed(1)) }
          : {}),
        ...(it.preparationState ? { preparationState: it.preparationState } : {}),
      })
    );
    const { error } = await supabase.from('saved_meals').insert(
      domainToRow('saved_meals', {
        id,
        userId: input.userId,
        name: clamp(input.name, 120) || 'Saved Meal',
        defaultSlot: sanitizeMealSlot(input.defaultSlot || 'lunch'),
        items,
        totalCalories: safeFiniteInt(input.totalCalories, 0, 0, 20000),
        totalProtein: safeFiniteInt(input.totalProtein, 0, 0, 2000),
        totalCarbs: safeFiniteInt(input.totalCarbs, 0, 0, 3000),
        totalFat: safeFiniteInt(input.totalFat, 0, 0, 1500),
        ...(input.totalFiber !== undefined && Number.isFinite(Number(input.totalFiber))
          ? { totalFiber: Number(Math.max(0, Number(input.totalFiber)).toFixed(1)) }
          : {}),
        createdAt: serverNowMarker(),
        updatedAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    emitTableChange('saved_meals');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `saved_meals/${id}`);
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
    const items = updates.items.slice(0, 25).map((it) =>
      stripUndefined({
        ...(it.foodId ? { foodId: clamp(it.foodId, 128) } : {}),
        foodName: clamp(it.foodName, 150) || 'Meal item',
        servingLabel: clamp(it.servingLabel || '1 serving', 80) || '1 serving',
        ...(it.grams !== undefined && Number.isFinite(Number(it.grams))
          ? { grams: Math.max(1, Math.round(Number(it.grams))) }
          : {}),
        quantity: safeFiniteNumber(it.quantity ?? 1, 1, 0.25, 100),
        calories: safeFiniteInt(it.calories, 0, 0, 20000),
        protein: safeFiniteInt(it.protein, 0, 0, 2000),
        carbs: safeFiniteInt(it.carbs, 0, 0, 3000),
        fat: safeFiniteInt(it.fat, 0, 0, 1500),
        ...(it.fiber !== undefined && Number.isFinite(Number(it.fiber))
          ? { fiber: Number(Math.max(0, Number(it.fiber)).toFixed(1)) }
          : {}),
        ...(it.preparationState ? { preparationState: it.preparationState } : {}),
      })
    );
    const { error } = await supabase
      .from('saved_meals')
      .update(
        domainToRow('saved_meals', {
          name: clamp(updates.name, 120) || 'Saved Meal',
          defaultSlot: sanitizeMealSlot(updates.defaultSlot || 'lunch'),
          items,
          totalCalories: safeFiniteInt(updates.totalCalories, 0, 0, 20000),
          totalProtein: safeFiniteInt(updates.totalProtein, 0, 0, 2000),
          totalCarbs: safeFiniteInt(updates.totalCarbs, 0, 0, 3000),
          totalFat: safeFiniteInt(updates.totalFat, 0, 0, 1500),
          ...(updates.totalFiber !== undefined && Number.isFinite(Number(updates.totalFiber))
            ? { totalFiber: Number(Math.max(0, Number(updates.totalFiber)).toFixed(1)) }
            : {}),
          updatedAt: serverNowMarker(),
        })
      )
      .eq('id', mealId);
    if (error) throw error;
    emitTableChange('saved_meals');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `saved_meals/${mealId}`);
  }
}

export async function deleteSavedMeal(mealId: string): Promise<void> {
  try {
    const { error } = await supabase.from('saved_meals').delete().eq('id', mealId);
    if (error) throw error;
    emitTableChange('saved_meals');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `saved_meals/${mealId}`);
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
  skipOfflineQueue?: boolean;
}): Promise<void> {
  const id = sanitizeId(`${params.userId}_${params.logDate}`);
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

  if (!params.skipOfflineQueue && typeof navigator !== 'undefined' && navigator.onLine === false) {
    enqueueOfflineWaterLog({
      userId: params.userId,
      logDate: params.logDate,
      amountMl: safeAmount,
      goalMl: safeGoal,
      lastAddedMl: safeLastAdded,
    });
    emitTableChange('water_logs');
    return;
  }

  try {
    const payload: Record<string, unknown> = {
      id,
      userId: params.userId,
      logDate: params.logDate,
      glasses: safeGlasses,
      amountMl: safeAmount,
      updatedAt: serverNowMarker(),
    };
    if (safeGoal !== undefined) payload.goalMl = safeGoal;
    if (safeLastAdded !== undefined) payload.lastAddedMl = safeLastAdded;

    const { error } = await supabase
      .from('water_logs')
      .upsert(domainToRow('water_logs', payload), { onConflict: 'id' });
    if (error) throw error;
    emitTableChange('water_logs');
  } catch (error) {
    if (!params.skipOfflineQueue && isLikelyNetworkOffline(error)) {
      enqueueOfflineWaterLog({
        userId: params.userId,
        logDate: params.logDate,
        amountMl: safeAmount,
        goalMl: safeGoal,
        lastAddedMl: safeLastAdded,
      });
      emitTableChange('water_logs');
      return;
    }
    handleDatabaseError(error, OperationType.WRITE, `water_logs/${id}`);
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

// --- Custom Foods, Canonical Favorites & Recents ---
export async function createCustomFood(input: Omit<FoodItem, 'id'>): Promise<string> {
  const id = generateId('food');
  try {
    const servingGrams = safeFiniteNumber(input.servingGrams || 100, 100, 1, 10000);
    const calories = safeFiniteInt(input.calories, 0, 0, 20000);
    const protein = safeFiniteNumber(input.protein, 0, 0, 2000);
    const carbs = safeFiniteNumber(input.carbs, 0, 0, 3000);
    const fat = safeFiniteNumber(input.fat, 0, 0, 1500);
    const fiber =
      input.fiber !== undefined && Number.isFinite(Number(input.fiber))
        ? Number(Math.max(0, Number(input.fiber)).toFixed(1))
        : undefined;
    const factor = 100 / servingGrams;
    const per100g = stripUndefined(
      input.per100g || {
        calories: Math.round(calories * factor),
        protein: Number((protein * factor).toFixed(1)),
        carbs: Number((carbs * factor).toFixed(1)),
        fat: Number((fat * factor).toFixed(1)),
        ...(fiber !== undefined ? { fiber: Number((fiber * factor).toFixed(1)) } : {}),
      }
    );
    const payload: Record<string, unknown> = {
      id,
      ownerId: input.ownerId,
      name: clamp(input.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX) || 'Custom Food',
      description: clamp(input.description, 300) || undefined,
      brand: clamp(input.brand || 'Custom', 100),
      source: clamp(input.source || 'user_custom', 60),
      qualityStatus: input.qualityStatus || 'user_generated',
      defaultUnit: clamp(input.defaultUnit || 'g', 20),
      servingLabel: clamp(input.servingLabel || '100 g', 60) || '100 g',
      servingGrams,
      calories,
      protein: Math.round(protein),
      carbs: Math.round(carbs),
      fat: Math.round(fat),
      per100g,
      verified: false,
      reliabilityLabel:
        input.reliabilityLabel === 'deterministic_estimate' ? 'deterministic_estimate' : 'ai_estimate',
      category: clamp(input.category || 'Custom', 60),
      barcode: clamp(input.barcode, 64),
      isFavorite: Boolean(input.isFavorite),
      createdAt: serverNowMarker(),
      updatedAt: serverNowMarker(),
    };
    if (fiber !== undefined) payload.fiber = fiber;
    if (input.preparationState) payload.preparationState = input.preparationState;
    if (input.micronutrients && Object.keys(input.micronutrients).length > 0) {
      payload.micronutrients = stripUndefined(input.micronutrients);
    }
    if (input.householdMeasures?.length) {
      payload.householdMeasures = stripUndefined(input.householdMeasures.slice(0, 8));
    }
    const { error } = await supabase.from('foods').insert(domainToRow('foods', stripUndefined(payload)));
    if (error) throw error;
    emitTableChange('foods');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `foods/${id}`);
  }
}

export async function updateCustomFood(
  foodId: string,
  ownerId: string,
  updates: Partial<Omit<FoodItem, 'id' | 'ownerId'>>
): Promise<void> {
  try {
    const clean: Record<string, unknown> = {
      updatedAt: serverNowMarker(),
    };
    if (updates.name !== undefined) {
      clean.name = clamp(updates.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX) || 'Custom Food';
    }
    if (updates.description !== undefined) clean.description = clamp(updates.description, 300);
    if (updates.brand !== undefined) clean.brand = clamp(updates.brand, 100);
    if (updates.category !== undefined) clean.category = clamp(updates.category, 60);
    if (updates.servingLabel !== undefined) clean.servingLabel = clamp(updates.servingLabel, 60);
    if (updates.servingGrams !== undefined) {
      clean.servingGrams = safeFiniteNumber(updates.servingGrams, 100, 1, 10000);
    }
    if (updates.calories !== undefined) clean.calories = safeFiniteInt(updates.calories, 0, 0, 20000);
    if (updates.protein !== undefined) clean.protein = safeFiniteInt(updates.protein, 0, 0, 2000);
    if (updates.carbs !== undefined) clean.carbs = safeFiniteInt(updates.carbs, 0, 0, 3000);
    if (updates.fat !== undefined) clean.fat = safeFiniteInt(updates.fat, 0, 0, 1500);
    if (updates.fiber !== undefined && Number.isFinite(Number(updates.fiber))) {
      clean.fiber = Number(Math.max(0, Number(updates.fiber)).toFixed(1));
    }
    if (updates.per100g) clean.per100g = stripUndefined(updates.per100g);
    if (updates.householdMeasures) {
      clean.householdMeasures = stripUndefined(updates.householdMeasures.slice(0, 8));
    }
    if (updates.preparationState) clean.preparationState = updates.preparationState;
    if (updates.qualityStatus) clean.qualityStatus = updates.qualityStatus;
    if (updates.barcode !== undefined) clean.barcode = clamp(updates.barcode, 64);

    const { error } = await supabase
      .from('foods')
      .update(domainToRow('foods', stripUndefined(clean)))
      .eq('id', foodId)
      .eq('owner_id', ownerId);
    if (error) throw error;
    emitTableChange('foods');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `foods/${foodId}`);
  }
}

export async function softDeleteCustomFood(foodId: string, ownerId: string): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    const { error } = await supabase
      .from('foods')
      .update({ deleted_at: nowIso, updated_at: nowIso })
      .eq('id', foodId)
      .eq('owner_id', ownerId);
    if (error) throw error;
    emitTableChange('foods');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `foods/${foodId}`);
  }
}

export async function toggleFoodFavorite(foodId: string, isFavorite: boolean): Promise<void> {
  try {
    const { error } = await supabase
      .from('foods')
      .update({ is_favorite: isFavorite, updated_at: new Date().toISOString() })
      .eq('id', foodId);
    if (error) throw error;
    emitTableChange('foods');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `foods/${foodId}`);
  }
}

export async function toggleFoodFavoriteRecord(params: {
  userId: string;
  foodId: string;
  isFavorite: boolean;
  preferredPortionLabel?: string;
  preferredGrams?: number;
  isCustomOwned?: boolean;
}): Promise<void> {
  const id = sanitizeId(`${params.userId}_${params.foodId}`);
  try {
    if (params.isFavorite) {
      const payload: Record<string, unknown> = {
        id,
        userId: params.userId,
        foodId: params.foodId,
        updatedAt: serverNowMarker(),
      };
      if (params.preferredPortionLabel) {
        payload.preferredPortionLabel = clamp(params.preferredPortionLabel, 60);
      }
      if (params.preferredGrams && Number.isFinite(params.preferredGrams)) {
        payload.preferredGrams = Math.max(1, Math.round(params.preferredGrams));
      }
      const { error } = await supabase
        .from('food_favorites')
        .upsert(domainToRow('food_favorites', payload), { onConflict: 'id' });
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from('food_favorites')
        .delete()
        .eq('user_id', params.userId)
        .eq('food_id', params.foodId);
      if (error) throw error;
    }
    if (params.isCustomOwned) {
      await supabase
        .from('foods')
        .update({ is_favorite: params.isFavorite, updated_at: new Date().toISOString() })
        .eq('id', params.foodId)
        .eq('owner_id', params.userId);
      emitTableChange('foods');
    }
    emitTableChange('food_favorites');
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `food_favorites/${id}`);
  }
}

export async function recordFoodRecentUsage(params: {
  userId: string;
  foodId: string;
  lastPortionLabel?: string;
  lastGrams?: number;
}): Promise<void> {
  const id = sanitizeId(`${params.userId}_${params.foodId}`);
  try {
    const { data: existing } = await supabase
      .from('food_recents')
      .select('use_count')
      .eq('id', id)
      .maybeSingle();
    const nextCount = Number((existing as { use_count?: number } | null)?.use_count || 0) + 1;
    const payload: Record<string, unknown> = {
      id,
      userId: params.userId,
      foodId: params.foodId,
      lastPortionLabel: clamp(params.lastPortionLabel, 60) || undefined,
      lastGrams:
        params.lastGrams && Number.isFinite(params.lastGrams)
          ? Math.max(1, Math.round(params.lastGrams))
          : undefined,
      useCount: nextCount,
      lastUsedAt: new Date().toISOString(),
    };
    const { error } = await supabase
      .from('food_recents')
      .upsert(domainToRow('food_recents', stripUndefined(payload)), { onConflict: 'id' });
    if (error) throw error;
    emitTableChange('food_recents');
  } catch {
    // Non-blocking recent usage tracking
  }
}

export type FoodFavoriteItem = FoodFavoriteRecord;
export type FoodRecentItem = FoodRecentRecord;

// --- Recipes & Bookmarks ---
export async function saveRecipe(
  input: Omit<Recipe, 'id'>,
  existingId?: string
): Promise<string> {
  const id = existingId || generateId('rcp');
  try {
    const base: Record<string, unknown> = {
      id,
      ownerId: input.ownerId,
      title: clamp(input.title, BLUEPRINT_LIMITS.RECIPE_TITLE_MAX) || 'Untitled Recipe',
      photoUrl: clamp(input.photoUrl, 2000),
      servings: safeFiniteInt(input.servings, 1, 1, 100),
      prepMin: safeFiniteInt(input.prepMin, 0, 0, 1440),
      cookMin: safeFiniteInt(input.cookMin, 0, 0, 1440),
      mode: input.mode === 'calculated' ? 'calculated' : 'manual',
      calories: safeFiniteInt(input.calories, 0, 0, 20000),
      protein: safeFiniteInt(input.protein, 0, 0, 2000),
      carbs: safeFiniteInt(input.carbs, 0, 0, 3000),
      fat: safeFiniteInt(input.fat, 0, 0, 1500),
      ingredients: (input.ingredients || []).slice(0, 40).map((s) => String(s).slice(0, 200)),
      steps: (input.steps || []).slice(0, 30).map((s) => String(s).slice(0, 400)),
      youtubeUrl: clamp(input.youtubeUrl, 500),
      tags: (input.tags || []).slice(0, 10).map((t) => String(t).slice(0, 40)),
      isPublic: Boolean(input.isPublic),
      updatedAt: serverNowMarker(),
    };
    if (input.yieldFactor !== undefined && Number.isFinite(Number(input.yieldFactor))) {
      base.yieldFactor = safeFiniteNumber(input.yieldFactor, 1, 0.2, 5);
    }
    if (input.retentionMode) {
      base.retentionMode = input.retentionMode;
    }
    if (input.cookedTotalGrams !== undefined && Number.isFinite(Number(input.cookedTotalGrams))) {
      base.cookedTotalGrams = Math.max(1, Math.round(Number(input.cookedTotalGrams)));
    }
    if (input.fiber !== undefined && Number.isFinite(Number(input.fiber))) {
      base.fiber = Number(Math.max(0, Number(input.fiber)).toFixed(1));
    }
    if (input.isEstimatedNutrition !== undefined) {
      base.isEstimatedNutrition = Boolean(input.isEstimatedNutrition);
    }
    if (input.ingredientItems?.length) {
      base.ingredientItems = stripUndefined(input.ingredientItems.slice(0, 40));
    }
    if (!existingId) base.createdAt = serverNowMarker();

    const { error } = existingId
      ? await supabase.from('recipes').update(domainToRow('recipes', base)).eq('id', existingId)
      : await supabase.from('recipes').insert(domainToRow('recipes', base));
    if (error) throw error;
    emitTableChange('recipes');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `recipes/${id}`);
  }
}

export async function deleteRecipe(recipeId: string): Promise<void> {
  try {
    const { error } = await supabase.from('recipes').delete().eq('id', recipeId);
    if (error) throw error;
    emitTableChange('recipes');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `recipes/${recipeId}`);
  }
}

export async function toggleRecipeBookmark(userId: string, recipeId: string, bookmarked: boolean): Promise<void> {
  const id = sanitizeId(`${userId}_${recipeId}`);
  try {
    if (bookmarked) {
      const { error } = await supabase
        .from('recipe_bookmarks')
        .upsert({ id, user_id: userId, recipe_id: recipeId }, { onConflict: 'id' });
      if (error) throw error;
    } else {
      const { error } = await supabase.from('recipe_bookmarks').delete().eq('id', id);
      if (error) throw error;
    }
    emitTableChange('recipe_bookmarks');
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `recipe_bookmarks/${id}`);
  }
}

// --- Workout Plans & Diet Plans ---
export async function saveWorkoutPlan(
  input: Omit<WorkoutPlan, 'id'>,
  existingId?: string
): Promise<string> {
  const id = existingId || generateId('wp');
  try {
    const payload: Record<string, unknown> = {
      id,
      ownerId: input.ownerId,
      trainerId: clamp(input.trainerId, 128),
      clientId: clamp(input.clientId, 128),
      title: clamp(input.title, 140) || 'Workout Plan',
      goalTag: clamp(input.goalTag || 'Strength', 60),
      level: clamp(input.level || 'Intermediate', 40),
      weeksCount: safeFiniteInt(input.weeksCount, 4, 1, 52),
      folder: clamp(input.folder || 'General', 60),
      isTemplate: Boolean(input.isTemplate),
      days: stripUndefined((input.days || []).slice(0, 14)) as unknown[],
      status: input.status,
      updatedAt: serverNowMarker(),
    };
    if (input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
      payload.startDate = input.startDate;
    }
    if (input.versionMeta) payload.versionMeta = stripUndefined(input.versionMeta);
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
      const { data: currentAuth } = await supabase.auth.getUser();
      const actingUid = currentAuth?.user?.id || '';
      const { data: existingRow } = await supabase
        .from('workout_plans')
        .select('owner_id, trainer_id, client_id')
        .eq('id', existingId)
        .maybeSingle();
      if (existingRow) {
        const rowTrainerId = String(existingRow.trainer_id || '');
        const rowOwnerId = String(existingRow.owner_id || '');
        if (rowTrainerId && actingUid && rowTrainerId !== actingUid) {
          throw new Error('Only your coach can modify a trainer-assigned workout plan.');
        }
        if (!rowTrainerId && actingUid && rowOwnerId && rowOwnerId !== actingUid) {
          throw new Error('You do not have permission to modify this workout plan.');
        }
      }
      const { error } = await supabase
        .from('workout_plans')
        .update(domainToRow('workout_plans', payload))
        .eq('id', existingId);
      if (error) throw error;
      if (!input.isTemplate && input.clientId && input.trainerId && input.clientId !== input.trainerId) {
        createNotification({
          userId: input.clientId,
          senderId: input.trainerId,
          category: 'plans',
          title: `Updated workout plan: ${clamp(input.title, 60)}`,
          body: 'Your coach updated your workout plan. Your completed workout history is preserved.',
          targetView: 'client_workout',
          relatedId: id,
        }).catch(() => {});
      }
    } else {
      payload.createdAt = serverNowMarker();
      const { error } = await supabase.from('workout_plans').insert(domainToRow('workout_plans', payload));
      if (error) throw error;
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
          relatedId: id,
        }).catch(() => {});
      }
    }
    emitTableChange('workout_plans');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `workout_plans/${id}`);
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
    const { data: currentAuth } = await supabase.auth.getUser();
    const actingUid = currentAuth?.user?.id || '';
    const { data: existingRow } = await supabase
      .from('workout_plans')
      .select('owner_id, trainer_id')
      .eq('id', planId)
      .maybeSingle();
    if (existingRow) {
      const rowTrainerId = String(existingRow.trainer_id || '');
      if (rowTrainerId && actingUid && rowTrainerId !== actingUid) {
        throw new Error('Clients cannot delete a coach-assigned workout plan.');
      }
    }
    const { error } = await supabase.from('workout_plans').delete().eq('id', planId);
    if (error) throw error;
    emitTableChange('workout_plans');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `workout_plans/${planId}`);
  }
}

export async function saveDietPlan(
  input: Omit<DietPlan, 'id'>,
  existingId?: string
): Promise<string> {
  const id = existingId || generateId('dp');
  try {
    const payload: Record<string, unknown> = {
      id,
      ownerId: input.ownerId,
      trainerId: clamp(input.trainerId, 128),
      clientId: clamp(input.clientId, 128),
      title: clamp(input.title, 140) || 'Diet Plan',
      targetKcal: safeFiniteInt(input.targetKcal, 2000, 500, 15000),
      targetProtein: safeFiniteInt(input.targetProtein, 140, 0, 1000),
      targetCarbs: safeFiniteInt(input.targetCarbs, 220, 0, 2000),
      targetFat: safeFiniteInt(input.targetFat, 65, 0, 1000),
      isVegetarian: Boolean(input.isVegetarian),
      folder: clamp(input.folder || 'General', 60),
      isTemplate: Boolean(input.isTemplate),
      days: stripUndefined((input.days || []).slice(0, 14)) as unknown[],
      status: input.status,
      updatedAt: serverNowMarker(),
    };
    if (input.targetFiberG !== undefined && Number.isFinite(Number(input.targetFiberG))) {
      payload.targetFiberG = Math.round(Number(input.targetFiberG));
    }
    if (input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
      payload.startDate = input.startDate;
    }
    if (input.versionMeta) payload.versionMeta = stripUndefined(input.versionMeta);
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
      const { error } = await supabase
        .from('diet_plans')
        .update(domainToRow('diet_plans', payload))
        .eq('id', existingId);
      if (error) throw error;
    } else {
      payload.createdAt = serverNowMarker();
      const { error } = await supabase.from('diet_plans').insert(domainToRow('diet_plans', payload));
      if (error) throw error;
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
          relatedId: id,
        }).catch(() => {});
      }
    }
    emitTableChange('diet_plans');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `diet_plans/${id}`);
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
    const { error } = await supabase.from('diet_plans').delete().eq('id', planId);
    if (error) throw error;
    emitTableChange('diet_plans');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `diet_plans/${planId}`);
  }
}

// --- Workout Sessions ---
export async function saveWorkoutSession(input: Omit<WorkoutSession, 'id' | 'createdAt'>): Promise<string> {
  const id = generateId('ws');
  try {
    const sessionDate = safeIsoDate(input.sessionDate);
    const durationSec = safeFiniteInt(input.durationSec, 0, 0, 86400);
    const totalVolumeKg = safeFiniteInt(input.totalVolumeKg, 0, 0, 500000);
    const prsCount = safeFiniteInt(input.prsCount ?? 0, 0, 0, 500);
    const { error } = await supabase.from('workout_sessions').insert(
      domainToRow('workout_sessions', {
        id,
        userId: input.userId,
        trainerId: clamp(input.trainerId, 128),
        sharedWithTrainer: Boolean(input.sharedWithTrainer),
        planId: clamp(input.planId, 128),
        title: clamp(input.title, 140) || 'Workout Session',
        sessionDate,
        durationSec,
        totalVolumeKg,
        prsCount,
        exercises: stripUndefined((input.exercises || []).slice(0, 30)),
        notes: clamp(input.notes, 1000),
        createdAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    emitTableChange('workout_sessions');
    syncDailyAdherence(input.userId, sessionDate).catch(() => {});
    trackEvent('workout_completed', { volumeKg: totalVolumeKg, prsCount });
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `workout_sessions/${id}`);
  }
}

// --- Progress Logs & Check-Ins ---
async function syncLatestProfileWeightFromLogs(userId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('progress_logs')
      .select('weight_kg, log_date')
      .eq('user_id', userId)
      .order('log_date', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    const latestKg = Number((data[0] as { weight_kg?: unknown }).weight_kg);
    if (!Number.isFinite(latestKg) || latestKg < 20 || latestKg > 400) return null;
    const rounded = Math.round(latestKg * 10) / 10;
    await supabase
      .from('users')
      .update(domainToRow('users', { weightKg: rounded, updatedAt: serverNowMarker() }))
      .eq('uid', userId);
    emitTableChange('users');
    return rounded;
  } catch {
    return null;
  }
}

export async function upsertDailyWeightLog(input: {
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  logDate?: string;
  weightKg: number;
  unit?: 'kg' | 'lbs';
  waistCm?: number;
  chestCm?: number;
  armsCm?: number;
  notes?: string;
}): Promise<{ id: string; isUpdate: boolean; previousWeightKg: number | null; logDate: string }> {
  const logDate = safeIsoDate(input.logDate);
  const weightKg = Math.round(safeFiniteNumber(input.weightKg, 70, 20, 400) * 10) / 10;
  const unit: 'kg' | 'lbs' = input.unit === 'lbs' ? 'lbs' : 'kg';
  const deterministicId = sanitizeId(`wt_${input.userId}_${logDate}`);

  try {
    const { data: existingRows, error: fetchErr } = await supabase
      .from('progress_logs')
      .select('*')
      .eq('user_id', input.userId)
      .eq('log_date', logDate)
      .order('created_at', { ascending: false });
    if (fetchErr) throw fetchErr;

    const existingList = (existingRows || []).map((r) =>
      rowToDomain<ProgressLog>('progress_logs', r as Record<string, unknown>)
    );

    if (existingList.length > 0) {
      const primary = existingList[0];
      const mergedWaist =
        input.waistCm !== undefined && Number.isFinite(Number(input.waistCm))
          ? Number(input.waistCm)
          : existingList.find((x) => x.waistCm !== undefined)?.waistCm;
      const mergedChest =
        input.chestCm !== undefined && Number.isFinite(Number(input.chestCm))
          ? Number(input.chestCm)
          : existingList.find((x) => x.chestCm !== undefined)?.chestCm;
      const mergedArms =
        input.armsCm !== undefined && Number.isFinite(Number(input.armsCm))
          ? Number(input.armsCm)
          : existingList.find((x) => x.armsCm !== undefined)?.armsCm;
      const mergedNotes =
        input.notes !== undefined
          ? clamp(input.notes, 500)
          : existingList.find((x) => x.notes)?.notes;

      const updatePayload: Record<string, unknown> = {
        trainerId: clamp(input.trainerId ?? primary.trainerId, 128),
        sharedWithTrainer:
          input.sharedWithTrainer !== undefined
            ? Boolean(input.sharedWithTrainer)
            : Boolean(primary.sharedWithTrainer),
        logDate,
        weightKg,
        unit,
        updatedAt: serverNowMarker(),
      };
      if (mergedWaist !== undefined) updatePayload.waistCm = mergedWaist;
      if (mergedChest !== undefined) updatePayload.chestCm = mergedChest;
      if (mergedArms !== undefined) updatePayload.armsCm = mergedArms;
      if (mergedNotes) updatePayload.notes = mergedNotes;

      const { error: updErr } = await supabase
        .from('progress_logs')
        .update(domainToRow('progress_logs', updatePayload))
        .eq('id', primary.id)
        .eq('user_id', input.userId);
      if (updErr) throw updErr;

      // Remove any legacy duplicate entries for the same date after merging measurements
      if (existingList.length > 1) {
        const dupIds = existingList.slice(1).map((d) => d.id);
        await supabase.from('progress_logs').delete().in('id', dupIds).eq('user_id', input.userId);
      }

      emitTableChange('progress_logs');
      await syncLatestProfileWeightFromLogs(input.userId);
      syncDailyAdherence(input.userId, logDate).catch(() => {});
      return {
        id: primary.id,
        isUpdate: true,
        previousWeightKg: primary.weightKg ?? null,
        logDate,
      };
    }

    const insertPayload: Record<string, unknown> = {
      id: deterministicId,
      userId: input.userId,
      trainerId: clamp(input.trainerId, 128),
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      logDate,
      weightKg,
      unit,
      createdAt: serverNowMarker(),
      updatedAt: serverNowMarker(),
    };
    if (input.waistCm !== undefined && Number.isFinite(Number(input.waistCm))) {
      insertPayload.waistCm = Number(input.waistCm);
    }
    if (input.chestCm !== undefined && Number.isFinite(Number(input.chestCm))) {
      insertPayload.chestCm = Number(input.chestCm);
    }
    if (input.armsCm !== undefined && Number.isFinite(Number(input.armsCm))) {
      insertPayload.armsCm = Number(input.armsCm);
    }
    if (input.notes) {
      insertPayload.notes = clamp(input.notes, 500);
    }

    const { error: upsertErr } = await supabase
      .from('progress_logs')
      .upsert(domainToRow('progress_logs', insertPayload), { onConflict: 'id' });
    if (upsertErr) throw upsertErr;

    emitTableChange('progress_logs');
    await syncLatestProfileWeightFromLogs(input.userId);
    syncDailyAdherence(input.userId, logDate).catch(() => {});
    trackEvent('weight_logged', { unit, logDate });
    return {
      id: deterministicId,
      isUpdate: false,
      previousWeightKg: null,
      logDate,
    };
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `progress_logs/${deterministicId}`);
  }
}

export async function createProgressLog(input: Omit<ProgressLog, 'id' | 'createdAt'>): Promise<string> {
  const res = await upsertDailyWeightLog({
    userId: input.userId,
    trainerId: input.trainerId,
    sharedWithTrainer: input.sharedWithTrainer,
    logDate: input.logDate,
    weightKg: input.weightKg,
    unit: input.unit,
    waistCm: input.waistCm,
    chestCm: input.chestCm,
    armsCm: input.armsCm,
    notes: input.notes,
  });
  return res.id;
}

export async function updateProgressLogEntry(input: {
  id: string;
  userId: string;
  logDate: string;
  previousLogDate?: string;
  weightKg: number;
  unit?: 'kg' | 'lbs';
  trainerId?: string;
  sharedWithTrainer?: boolean;
}): Promise<string> {
  const targetDate = safeIsoDate(input.logDate);
  const weightKg = Math.round(safeFiniteNumber(input.weightKg, 70, 20, 400) * 10) / 10;
  const unit: 'kg' | 'lbs' = input.unit === 'lbs' ? 'lbs' : 'kg';

  try {
    // If moving to a different date, ensure no duplicate row collides on targetDate
    const { data: sameDateRows, error: sameDateErr } = await supabase
      .from('progress_logs')
      .select('*')
      .eq('user_id', input.userId)
      .eq('log_date', targetDate);
    if (sameDateErr) throw sameDateErr;

    const collision = (sameDateRows || []).find((r) => (r as { id?: string }).id !== input.id);
    if (collision) {
      const collisionId = String((collision as { id: string }).id);
      const { error: mergeErr } = await supabase
        .from('progress_logs')
        .update(
          domainToRow('progress_logs', {
            weightKg,
            unit,
            updatedAt: serverNowMarker(),
          })
        )
        .eq('id', collisionId)
        .eq('user_id', input.userId);
      if (mergeErr) throw mergeErr;
      await supabase.from('progress_logs').delete().eq('id', input.id).eq('user_id', input.userId);
      emitTableChange('progress_logs');
      await syncLatestProfileWeightFromLogs(input.userId);
      syncDailyAdherence(input.userId, targetDate).catch(() => {});
      if (input.previousLogDate && input.previousLogDate !== targetDate) {
        syncDailyAdherence(input.userId, input.previousLogDate).catch(() => {});
      }
      return collisionId;
    }

    const { error: updErr } = await supabase
      .from('progress_logs')
      .update(
        domainToRow('progress_logs', {
          logDate: targetDate,
          weightKg,
          unit,
          ...(input.trainerId !== undefined ? { trainerId: clamp(input.trainerId, 128) } : {}),
          ...(input.sharedWithTrainer !== undefined
            ? { sharedWithTrainer: Boolean(input.sharedWithTrainer) }
            : {}),
          updatedAt: serverNowMarker(),
        })
      )
      .eq('id', input.id)
      .eq('user_id', input.userId);
    if (updErr) throw updErr;

    emitTableChange('progress_logs');
    await syncLatestProfileWeightFromLogs(input.userId);
    syncDailyAdherence(input.userId, targetDate).catch(() => {});
    if (input.previousLogDate && input.previousLogDate !== targetDate) {
      syncDailyAdherence(input.userId, input.previousLogDate).catch(() => {});
    }
    return input.id;
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `progress_logs/${input.id}`);
  }
}

export async function deleteProgressLogEntry(params: {
  id: string;
  userId: string;
  logDate?: string;
}): Promise<void> {
  try {
    const { error } = await supabase
      .from('progress_logs')
      .delete()
      .eq('id', params.id)
      .eq('user_id', params.userId);
    if (error) throw error;
    emitTableChange('progress_logs');
    await syncLatestProfileWeightFromLogs(params.userId);
    if (params.logDate) {
      syncDailyAdherence(params.userId, params.logDate).catch(() => {});
    }
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `progress_logs/${params.id}`);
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
  const id = generateId('med');
  try {
    const { error } = await supabase.from('media').insert(
      domainToRow('media', {
        id,
        ownerId: params.ownerId,
        trainerId: params.trainerId || '',
        sharedWithTrainer: Boolean(params.sharedWithTrainer),
        category: params.category,
        mimeType: clamp(params.mimeType, 50),
        dataUrl: params.dataUrl.slice(0, BLUEPRINT_LIMITS.MEDIA_DATA_URL_MAX),
        createdAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `media/${id}`);
  }
}

export async function fetchMediaDataUrl(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  try {
    const { data, error } = await supabase
      .from('media')
      .select('data_url')
      .eq('id', mediaId)
      .maybeSingle();
    if (error) throw error;
    return data?.data_url ? String(data.data_url) : null;
  } catch (error) {
    handleDatabaseError(error, OperationType.GET, `media/${mediaId}`);
  }
}

export async function createWeeklyCheckIn(
  input: Omit<WeeklyCheckIn, 'id' | 'reviewedByTrainer' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = generateId('chk');
  try {
    const safeWeek = safeFiniteInt(input.weekNumber, 1, 1, 520);
    const safeWeight = safeFiniteNumber(input.weightKg, 70, 20, 400);
    const safeEnergy = safeFiniteInt(input.energyLevel, 7, 1, 10);
    const safeMood = clamp(input.mood, 40) || 'Good';
    const payload: Record<string, unknown> = {
      id,
      userId: input.userId,
      trainerId: clamp(input.trainerId, 128),
      sharedWithTrainer: Boolean(input.sharedWithTrainer),
      weekNumber: safeWeek,
      weightKg: safeWeight,
      energyLevel: safeEnergy,
      mood: safeMood,
      frontPhotoId: input.frontPhotoId || '',
      sidePhotoId: input.sidePhotoId || '',
      backPhotoId: input.backPhotoId || '',
      note: clamp(input.note, 1000),
      reviewedByTrainer: false,
      createdAt: serverNowMarker(),
      updatedAt: serverNowMarker(),
    };
    if (input.waistCm !== undefined && Number.isFinite(Number(input.waistCm))) {
      payload.waistCm = Number(input.waistCm);
    }
    const { error } = await supabase
      .from('weekly_check_ins')
      .insert(domainToRow('weekly_check_ins', payload));
    if (error) throw error;
    emitTableChange('weekly_check_ins');

    if (input.trainerId && input.sharedWithTrainer) {
      createNotification({
        userId: input.trainerId,
        senderId: input.userId,
        category: 'checkins',
        title: `Week ${safeWeek} check-in submitted`,
        body: `${safeWeight} kg · Energy ${safeEnergy}/10 · ${safeMood}`,
        targetView: 'trainer_client_detail',
        relatedId: id,
      }).catch(() => {});
    }
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `weekly_check_ins/${id}`);
  }
}

export async function markCheckInReviewed(checkInId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('weekly_check_ins')
      .update({ reviewed_by_trainer: true, updated_at: new Date().toISOString() })
      .eq('id', checkInId);
    if (error) throw error;
    emitTableChange('weekly_check_ins');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `weekly_check_ins/${checkInId}`);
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
  const table =
    params.collection === 'mealLogs'
      ? 'meal_logs'
      : params.collection === 'workoutSessions'
        ? 'workout_sessions'
        : 'weekly_check_ins';
  try {
    const updates: Record<string, unknown> = {
      trainerComment: clean,
      trainerCommentAt: serverNowMarker(),
      trainerCommentBy: params.trainerId,
      updatedAt: serverNowMarker(),
    };
    if (params.collection === 'weeklyCheckIns') {
      updates.reviewedByTrainer = true;
    }
    const { error } = await supabase
      .from(table)
      .update(domainToRow(table, updates))
      .eq('id', params.docId);
    if (error) throw error;
    emitTableChange(table);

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
    handleDatabaseError(error, OperationType.UPDATE, `${table}/${params.docId}`);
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
  try {
    const { data: existing } = await supabase
      .from('chat_threads')
      .select('id')
      .eq('id', threadId)
      .maybeSingle();
    if (!existing) {
      const { error } = await supabase.from('chat_threads').insert(
        domainToRow('chat_threads', {
          id: threadId,
          trainerId: params.trainerId,
          clientId: params.clientId,
          trainerName: clamp(params.trainerName, 100),
          clientName: clamp(params.clientName, 100),
          lastMessage: 'Connected on Calotrix',
          lastMessageAt: serverNowMarker(),
          unreadForClient: 0,
          unreadForTrainer: 0,
          createdAt: serverNowMarker(),
          updatedAt: serverNowMarker(),
        })
      );
      if (error) throw error;
      emitTableChange('chat_threads');
    }
    return threadId;
  } catch (error) {
    handleDatabaseError(error, OperationType.WRITE, `chat_threads/${threadId}`);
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
  const msgId = generateId('msg');
  try {
    const { error } = await supabase.from('chat_messages').insert(
      domainToRow('chat_messages', {
        id: msgId,
        threadId: params.threadId,
        trainerId: params.trainerId,
        clientId: params.clientId,
        senderId: params.senderId,
        content: clamp(params.content, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX),
        attachmentType: params.attachmentType || 'none',
        attachmentLabel: clamp(params.attachmentLabel, 200),
        attachmentMeta: clamp(params.attachmentMeta, 200),
        createdAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    const isFromTrainer = params.senderId === params.trainerId;
    await supabase
      .from('chat_threads')
      .update({
        last_message: clamp(params.content, 500),
        last_message_at: new Date().toISOString(),
        unread_for_client: isFromTrainer ? 1 : 0,
        unread_for_trainer: isFromTrainer ? 0 : 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.threadId);
    emitTableChange('chat_messages');
    emitTableChange('chat_threads');
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `chat_messages/${msgId}`);
  }
}

export function subscribeChatMessages(
  threadId: string,
  callback: (msgs: ChatMessage[]) => void
): Unsubscribe {
  let active = true;
  const load = async () => {
    const { data, error } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true })
      .limit(250);
    if (!active) return;
    if (error) {
      handleDatabaseError(error, OperationType.LIST, `chat_messages/${threadId}`);
    }
    callback((data || []).map((r) => rowToDomain<ChatMessage>('chat_messages', r)));
  };

  load().catch(() => {});

  const unsubLocal = subscribeTableChange('chat_messages', () => {
    load().catch(() => {});
  });

  const channel = supabase
    .channel(`chat_msgs_${threadId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'chat_messages', filter: `thread_id=eq.${threadId}` },
      () => {
        load().catch(() => {});
      }
    )
    .subscribe();

  return () => {
    active = false;
    unsubLocal();
    supabase.removeChannel(channel);
  };
}

export async function markThreadRead(threadId: string, role: 'client' | 'trainer'): Promise<void> {
  try {
    await supabase
      .from('chat_threads')
      .update({
        ...(role === 'client' ? { unread_for_client: 0 } : { unread_for_trainer: 0 }),
        updated_at: new Date().toISOString(),
      })
      .eq('id', threadId);
    emitTableChange('chat_threads');
  } catch {
    // Non-critical read receipt update
  }
}

export async function syncClientSharingFlags(
  clientId: string,
  flags: { shareFood?: boolean; shareWorkouts?: boolean; shareWeight?: boolean; sharePhotos?: boolean },
  newTrainerId?: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const tasks: Array<{ table: string; value: boolean | undefined }> = [
    { table: 'meal_logs', value: flags.shareFood },
    { table: 'workout_sessions', value: flags.shareWorkouts },
    { table: 'progress_logs', value: flags.shareWeight },
    { table: 'weekly_check_ins', value: flags.sharePhotos },
  ];
  for (const t of tasks) {
    if (t.value === undefined) continue;
    await supabase
      .from(t.table)
      .update({
        ...(newTrainerId !== undefined ? { trainer_id: newTrainerId } : {}),
        shared_with_trainer: t.value,
        updated_at: nowIso,
      })
      .eq('user_id', clientId);
    emitTableChange(t.table);
  }
  const anyAdherenceShared = Boolean(flags.shareFood || flags.shareWorkouts || flags.shareWeight);
  await supabase
    .from('daily_adherence')
    .update({
      ...(newTrainerId !== undefined ? { trainer_id: newTrainerId } : {}),
      shared_with_trainer: anyAdherenceShared,
      last_active: nowIso,
      updated_at: nowIso,
    })
    .eq('user_id', clientId);
  emitTableChange('daily_adherence');

  if (flags.sharePhotos !== undefined) {
    await supabase
      .from('media')
      .update({
        ...(newTrainerId !== undefined ? { trainer_id: newTrainerId } : {}),
        shared_with_trainer: flags.sharePhotos,
      })
      .eq('owner_id', clientId);
    await syncStorageCheckInSharing(clientId, flags.sharePhotos).catch(() => {});
  }
}

// --- In-App Notifications ---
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

  const id = generateId('notif');
  try {
    if (input.userId === input.senderId && input.category !== 'system') {
      const { data: userRow } = await supabase
        .from('users')
        .select('notification_prefs')
        .eq('uid', input.userId)
        .maybeSingle();
      const prefs = userRow?.notification_prefs as Record<string, boolean> | undefined;
      if (prefs && prefs[input.category] === false) {
        return '';
      }
    }

    const { data: rateData } = await supabase
      .from('notification_rate_limits')
      .select('*')
      .eq('sender_id', input.senderId)
      .maybeSingle();

    let nextCount = 1;
    let resetWindow = true;
    let existingWindowStart: string | undefined;
    if (rateData) {
      const ts = toAppTimestamp(rateData.window_start);
      const wsMs = ts ? ts.toMillis() : 0;
      if (wsMs > 0 && Date.now() - wsMs < 55_000) {
        resetWindow = false;
        existingWindowStart = ts?.toISOString();
        nextCount = Number(rateData.count || 0) + 1;
      }
    }
    if (nextCount > 15) return '';

    const payload: Record<string, unknown> = {
      id,
      userId: input.userId,
      senderId: input.senderId,
      category: input.category,
      title: cleanTitle,
      body: cleanBody,
      read: false,
      createdAt: serverNowMarker(),
    };
    if (input.targetView) payload.targetView = clamp(input.targetView, 60);
    if (input.relatedId) payload.relatedId = clamp(input.relatedId, 128);

    const { error } = await supabase.from('notifications').insert(domainToRow('notifications', payload));
    if (error) throw error;

    await supabase
      .from('notification_rate_limits')
      .upsert(
        {
          sender_id: input.senderId,
          window_start: resetWindow ? new Date().toISOString() : existingWindowStart || new Date().toISOString(),
          count: nextCount,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'sender_id' }
      );
    emitTableChange('notifications');
    return id;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('policy') || msg.includes('rls')) {
      return '';
    }
    handleDatabaseError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await supabase
      .from('notifications')
      .update({ read: true, updated_at: new Date().toISOString() })
      .eq('id', notificationId);
    emitTableChange('notifications');
  } catch {
    // non-critical
  }
}

export async function markAllNotificationsRead(userId: string, notificationIds: string[]): Promise<void> {
  if (!userId || notificationIds.length === 0) return;
  try {
    await supabase
      .from('notifications')
      .update({ read: true, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .in('id', notificationIds.slice(0, 100));
    emitTableChange('notifications');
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
  const id = generateId('note');
  try {
    const { error } = await supabase.from('trainer_notes').insert(
      domainToRow('trainer_notes', {
        id,
        trainerId: params.trainerId,
        clientId: params.clientId,
        content: clamp(params.content, BLUEPRINT_LIMITS.NOTE_MAX),
        createdAt: serverNowMarker(),
        updatedAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    emitTableChange('trainer_notes');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `trainer_notes/${id}`);
  }
}

export async function deleteTrainerNote(noteId: string): Promise<void> {
  try {
    const { error } = await supabase.from('trainer_notes').delete().eq('id', noteId);
    if (error) throw error;
    emitTableChange('trainer_notes');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `trainer_notes/${noteId}`);
  }
}

export async function createPendingInvite(
  input: Omit<PendingInvite, 'id' | 'createdAt'> & { trainerPhotoUrl?: string; specialty?: string }
): Promise<string> {
  const id = generateId('inv');
  try {
    const token =
      input.inviteToken ||
      `${id.slice(0, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const cleanCode = clamp(input.referralCode, 32).toUpperCase();
    const cleanToken = clamp(token, 64).toUpperCase();
    const validExpiresAt =
      input.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(input.expiresAt) ? input.expiresAt : undefined;

    const payload: Record<string, unknown> = {
      id,
      trainerId: input.trainerId,
      trainerName: clamp(input.trainerName || 'Coach', 100) || 'Coach',
      clientName: clamp(input.clientName, 100) || 'Client',
      contact: clamp(input.contact, 150) || cleanCode || 'Direct invite',
      referralCode: cleanCode,
      inviteToken: cleanToken,
      status: 'pending',
      createdAt: serverNowMarker(),
    };
    if (validExpiresAt) payload.expiresAt = validExpiresAt;

    const { error } = await supabase
      .from('pending_invites')
      .insert(domainToRow('pending_invites', payload));
    if (error) throw error;

    const buildPreview = (previewId: string) =>
      domainToRow('invite_previews', {
        previewId,
        inviteId: id,
        trainerUid: input.trainerId,
        trainerName: clamp(input.trainerName || 'Trainer', 100),
        ...(input.trainerPhotoUrl ? { trainerPhotoUrl: clamp(input.trainerPhotoUrl, 2000) } : {}),
        ...(input.specialty ? { specialty: clamp(input.specialty, 120) } : {}),
        referralCode: cleanCode,
        forRole: 'client',
        ...(validExpiresAt ? { expiresAt: validExpiresAt } : {}),
        status: 'pending',
        updatedAt: serverNowMarker(),
      });

    await supabase.from('invite_previews').upsert(buildPreview(id), { onConflict: 'preview_id' });
    if (cleanToken && /^[a-zA-Z0-9_\-]+$/.test(cleanToken) && cleanToken !== id) {
      await supabase
        .from('invite_previews')
        .upsert(buildPreview(cleanToken), { onConflict: 'preview_id' });
    }
    emitTableChange('pending_invites');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `pending_invites/${id}`);
  }
}

export async function fetchPendingInvite(inviteId: string): Promise<PendingInvite | null> {
  if (!inviteId) return null;
  try {
    const { data } = await supabase
      .from('pending_invites')
      .select('*')
      .eq('id', inviteId)
      .maybeSingle();
    return data ? rowToDomain<PendingInvite>('pending_invites', data) : null;
  } catch {
    return null;
  }
}

export async function acceptPendingInvite(inviteId: string, clientUid: string): Promise<void> {
  if (!inviteId || !clientUid) return;
  try {
    const inv = await fetchPendingInvite(inviteId);
    if (!inv) return;
    if (inv.trainerId === clientUid) {
      throw new Error('You cannot accept your own trainer invite.');
    }
    if (inv.expiresAt && inv.expiresAt < todayDateIso()) {
      throw new Error('This invite has expired. Ask your trainer for a fresh invite link.');
    }
    if (inv.status !== 'pending') return;

    await supabase
      .from('pending_invites')
      .update({
        status: 'accepted',
        accepted_by: clientUid,
        accepted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', inviteId);
    const previewIds = [inviteId, inv.inviteToken].filter(
      (id): id is string => Boolean(id && /^[a-zA-Z0-9_\-]+$/.test(id))
    );
    if (previewIds.length > 0) {
      await supabase
        .from('invite_previews')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .in('preview_id', previewIds);
    }
    emitTableChange('pending_invites');
  } catch (error) {
    if (error instanceof Error && (error.message.includes('expired') || error.message.includes('own trainer'))) {
      throw error;
    }
    handleDatabaseError(error, OperationType.UPDATE, `pending_invites/${inviteId}`);
  }
}

export async function updatePendingInviteStatus(
  inviteId: string,
  status: 'pending' | 'expired' | 'cancelled',
  expiresAt?: string
): Promise<void> {
  try {
    const inv = await fetchPendingInvite(inviteId);
    const updates: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
      updates.expires_at = expiresAt;
    }
    const { error } = await supabase.from('pending_invites').update(updates).eq('id', inviteId);
    if (error) throw error;

    const previewIds = [inviteId, inv?.inviteToken].filter(
      (id): id is string => Boolean(id && /^[a-zA-Z0-9_\-]+$/.test(id))
    );
    if (previewIds.length > 0) {
      await supabase.from('invite_previews').update(updates).in('preview_id', previewIds);
    }
    emitTableChange('pending_invites');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `pending_invites/${inviteId}`);
  }
}

export async function createCommissionEntry(input: Omit<CommissionEntry, 'id'>): Promise<string> {
  const id = generateId('comm');
  try {
    const { error } = await supabase.from('commission_ledger').insert(
      domainToRow('commission_ledger', {
        id,
        trainerId: input.trainerId,
        clientName: clamp(input.clientName, 100),
        joinedLabel: clamp(input.joinedLabel, 30),
        planName: clamp(input.planName, 60),
        amountInr: Math.round(input.amountInr),
        commissionInr: Math.round(input.commissionInr),
        status: input.status,
        monthLabel: clamp(input.monthLabel, 20),
        createdAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    emitTableChange('commission_ledger');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `commission_ledger/${id}`);
  }
}

// --- AI Scan Audit Logs ---
export async function recordAiScanLog(
  input: Omit<AiScanLog, 'id' | 'createdAt'>
): Promise<string> {
  const id = generateId('scan');
  try {
    const payload: Record<string, unknown> = {
      id,
      userId: input.userId,
      scanType: input.scanType,
      model: clamp(input.model, 80),
      itemCount: Math.max(0, Math.min(100, Math.round(input.itemCount))),
      promptTokens: Math.max(0, Math.round(input.promptTokens || 0)),
      outputTokens: Math.max(0, Math.round(input.outputTokens || 0)),
      estimatedCostUsd: Number(input.estimatedCostUsd) || 0,
      estimatedCostInr: Number(input.estimatedCostInr) || 0,
      createdAt: serverNowMarker(),
    };
    if (input.trainerId) payload.trainerId = clamp(input.trainerId, 128);
    if (typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)) {
      payload.latencyMs = Math.max(0, Math.round(input.latencyMs));
    }
    if (input.status === 'success' || input.status === 'failure') payload.status = input.status;
    if (typeof input.quotaConsumed === 'boolean') payload.quotaConsumed = input.quotaConsumed;
    if (typeof input.errorCode === 'number' && Number.isFinite(input.errorCode)) {
      payload.errorCode = Math.round(input.errorCode);
    }
    if (input.unmatchedFoods && input.unmatchedFoods.length > 0) {
      payload.unmatchedFoods = input.unmatchedFoods
        .slice(0, 20)
        .map((s) => clamp(s, 100))
        .filter(Boolean);
    }
    const { error } = await supabase.from('ai_scans').insert(domainToRow('ai_scans', payload));
    if (error) throw error;
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `ai_scans/${id}`);
  }
}

// --- Narrow Admin RBAC Queries & Catalog Mutations ---
export async function checkIsAdmin(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    const { data } = await supabase.from('admins').select('uid').eq('uid', uid).maybeSingle();
    return Boolean(data?.uid);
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
  const [usersRes, linksRes, foodsRes, exercisesRes, scansRes] = await Promise.all([
    supabase.from('users').select('*'),
    supabase.from('trainer_links').select('*'),
    supabase.from('foods').select('*'),
    supabase.from('exercises').select('*'),
    supabase.from('ai_scans').select('*'),
  ]);

  return {
    users: (usersRes.data || []).map((r) => rowToDomain<UserProfile>('users', r)),
    trainerLinks: (linksRes.data || []).map((r) => rowToDomain<TrainerLink>('trainer_links', r)),
    foods: (foodsRes.data || []).map((r) => rowToDomain<FoodItem>('foods', r)),
    exercises: (exercisesRes.data || []).map((r) => rowToDomain<ExerciseDef>('exercises', r)),
    aiScans: (scansRes.data || []).map((r) => rowToDomain<AiScanLog>('ai_scans', r)),
  };
}

export async function adminSaveFood(food: FoodItem): Promise<void> {
  const servingGrams = safeFiniteNumber(food.servingGrams || 100, 100, 1, 10000);
  const calories = safeFiniteInt(food.calories, 0, 0, 20000);
  const protein = Number(safeFiniteNumber(food.protein, 0, 0, 2000).toFixed(1));
  const carbs = Number(safeFiniteNumber(food.carbs, 0, 0, 3000).toFixed(1));
  const fat = Number(safeFiniteNumber(food.fat, 0, 0, 1500).toFixed(1));
  const factor = 100 / servingGrams;
  const payload: Record<string, unknown> = {
    id: food.id,
    ownerId: food.ownerId || 'system',
    name: clamp(food.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX) || 'Food item',
    brand: clamp(food.brand || 'Calotrix', 100),
    servingLabel: clamp(food.servingLabel || '100 g', 60) || '100 g',
    servingGrams,
    calories,
    protein,
    carbs,
    fat,
    per100g: stripUndefined(
      food.per100g || {
        calories: Math.round(calories * factor),
        protein: Number((protein * factor).toFixed(1)),
        carbs: Number((carbs * factor).toFixed(1)),
        fat: Number((fat * factor).toFixed(1)),
      }
    ),
    verified: Boolean(food.verified),
    category: clamp(food.category || 'Indian Staples', 60),
    barcode: clamp(food.barcode, 64),
  };
  if (food.householdMeasures?.length) {
    payload.householdMeasures = stripUndefined(food.householdMeasures.slice(0, 10));
  }
  const { error } = await supabase
    .from('foods')
    .upsert(domainToRow('foods', payload), { onConflict: 'id' });
  if (error) throw error;
  emitTableChange('foods');
}

export async function adminBulkVerifyFoods(foods: FoodItem[], verified: boolean): Promise<number> {
  let updated = 0;
  for (let i = 0; i < foods.length; i += 200) {
    const slice = foods.slice(i, i + 200).map((food) =>
      domainToRow('foods', {
        id: food.id,
        ownerId: food.ownerId || 'system',
        name: clamp(food.name, BLUEPRINT_LIMITS.FOOD_NAME_MAX) || 'Food item',
        brand: clamp(food.brand || 'Calotrix', 100),
        servingLabel: clamp(food.servingLabel || '100 g', 60) || '100 g',
        servingGrams: safeFiniteNumber(food.servingGrams || 100, 100, 1, 10000),
        calories: safeFiniteInt(food.calories, 0, 0, 20000),
        protein: safeFiniteNumber(food.protein, 0, 0, 2000),
        carbs: safeFiniteNumber(food.carbs, 0, 0, 3000),
        fat: safeFiniteNumber(food.fat, 0, 0, 1500),
        ...(food.per100g ? { per100g: stripUndefined(food.per100g) } : {}),
        ...(food.householdMeasures ? { householdMeasures: stripUndefined(food.householdMeasures.slice(0, 10)) } : {}),
        ...(food.category ? { category: clamp(food.category, 60) } : {}),
        ...(food.barcode ? { barcode: clamp(food.barcode, 64) } : {}),
        verified,
        createdAt: food.createdAt || serverNowMarker(),
      })
    );
    const { error } = await supabase.from('foods').upsert(slice, { onConflict: 'id' });
    if (error) throw error;
    updated += slice.length;
  }
  emitTableChange('foods');
  return updated;
}

export async function adminSaveExercise(ex: ExerciseDef): Promise<void> {
  const anatomyVerified = Boolean(ex.anatomyAccurateVerified);
  const movementVerified = Boolean(ex.movementAccurateVerified);
  const verificationStatus =
    ex.verificationStatus === 'verified' && (!anatomyVerified || !movementVerified)
      ? 'pending_review'
      : ex.verificationStatus || 'pending_review';

  const payload: Record<string, unknown> = {
    id: ex.id,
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
    updatedAt: serverNowMarker(),
  };

  const { error } = await supabase
    .from('exercises')
    .upsert(domainToRow('exercises', payload), { onConflict: 'id' });
  if (error) throw error;
  emitTableChange('exercises');
}

// --- Account Export & Cascade Deletion ---
export async function exportAllUserAccountData(uid: string): Promise<Record<string, unknown>> {
  const safeQueryTable = async (table: string, col: string) => {
    try {
      const { data } = await supabase.from(table).select('*').eq(col, uid);
      return (data || []).map((r) => rowToDomain(table, r, { timestampStyle: 'iso' }));
    } catch {
      return [];
    }
  };

  const [
    userRes,
    piiRes,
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
    aiThreadsRaw,
  ] = await Promise.all([
    supabase.from('users').select('*').eq('uid', uid).maybeSingle(),
    supabase.from('user_private_info').select('*').eq('uid', uid).maybeSingle(),
    safeQueryTable('meal_logs', 'user_id'),
    safeQueryTable('saved_meals', 'user_id'),
    safeQueryTable('water_logs', 'user_id'),
    safeQueryTable('foods', 'owner_id'),
    safeQueryTable('recipes', 'owner_id'),
    safeQueryTable('recipe_bookmarks', 'user_id'),
    safeQueryTable('workout_plans', 'owner_id'),
    safeQueryTable('diet_plans', 'owner_id'),
    safeQueryTable('workout_sessions', 'user_id'),
    safeQueryTable('progress_logs', 'user_id'),
    safeQueryTable('weekly_check_ins', 'user_id'),
    safeQueryTable('weekly_summaries', 'user_id'),
    safeQueryTable('plan_revisions', 'user_id'),
    safeQueryTable('daily_adherence', 'user_id'),
    safeQueryTable('notifications', 'user_id'),
    safeQueryTable('ai_scans', 'user_id'),
    safeQueryTable('trainer_links', 'client_id'),
    safeQueryTable('trainer_links', 'trainer_id'),
    safeQueryTable('ai_assistant_threads', 'user_id'),
  ]);

  const aiAssistantThreads: Array<Record<string, unknown>> = [];
  for (const thread of aiThreadsRaw as Array<{ id: string }>) {
    const { data: msgRows } = await supabase
      .from('ai_assistant_messages')
      .select('*')
      .eq('thread_id', thread.id)
      .eq('user_id', uid)
      .order('created_at', { ascending: true });
    aiAssistantThreads.push({
      ...thread,
      messages: (msgRows || []).map((m) => rowToDomain('ai_assistant_messages', m, { timestampStyle: 'iso' })),
    });
  }

  return {
    exportedAt: new Date().toISOString(),
    exportFormatVersion: '2026.12-dpdp-full',
    uid,
    profile: userRes.data ? rowToDomain('users', userRes.data, { timestampStyle: 'iso' }) : null,
    privateInfo: piiRes.data
      ? rowToDomain('user_private_info', piiRes.data, { timestampStyle: 'iso' })
      : null,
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
  const ownedTables: Array<{ table: string; col: string }> = [
    { table: 'meal_logs', col: 'user_id' },
    { table: 'saved_meals', col: 'user_id' },
    { table: 'water_logs', col: 'user_id' },
    { table: 'foods', col: 'owner_id' },
    { table: 'food_favorites', col: 'user_id' },
    { table: 'food_recents', col: 'user_id' },
    { table: 'food_search_analytics', col: 'user_id' },
    { table: 'recipes', col: 'owner_id' },
    { table: 'recipe_bookmarks', col: 'user_id' },
    { table: 'workout_plans', col: 'owner_id' },
    { table: 'diet_plans', col: 'owner_id' },
    { table: 'workout_sessions', col: 'user_id' },
    { table: 'progress_logs', col: 'user_id' },
    { table: 'weekly_check_ins', col: 'user_id' },
    { table: 'trainer_notes', col: 'trainer_id' },
    { table: 'pending_invites', col: 'trainer_id' },
    { table: 'media', col: 'owner_id' },
    { table: 'daily_adherence', col: 'user_id' },
    { table: 'weekly_summaries', col: 'user_id' },
    { table: 'plan_revisions', col: 'user_id' },
    { table: 'notifications', col: 'user_id' },
    { table: 'trainer_links', col: 'client_id' },
    { table: 'trainer_links', col: 'trainer_id' },
    { table: 'trainer_codes', col: 'trainer_uid' },
    { table: 'invite_previews', col: 'trainer_uid' },
    { table: 'chat_threads', col: 'client_id' },
    { table: 'chat_threads', col: 'trainer_id' },
    { table: 'ai_assistant_threads', col: 'user_id' },
    { table: 'notification_rate_limits', col: 'sender_id' },
  ];

  try {
    for (const info of ownedTables) {
      await supabase.from(info.table).delete().eq(info.col, uid);
    }
    await deleteUserStorageMedia(uid).catch(() => {});
    await supabase.from('user_private_info').delete().eq('uid', uid);
    const { error } = await supabase.from('users').delete().eq('uid', uid);
    if (error) throw error;
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// --- Personal AI Fitness Assistant Threads, Messages & Confirmed Draft Activation ---
function normalizeDraftForStorage(draft: AiAssistantDraft, statusOverride?: AiAssistantDraftStatus): Record<string, unknown> {
  return {
    id: clamp(draft.id, 128) || `draft_${Date.now()}`,
    draftType: draft.draftType,
    title: clamp(draft.title, 140) || 'AI Coach Draft',
    summary: clamp(draft.summary, 400) || 'Review and confirm before applying.',
    rationale: clamp(draft.rationale, 500) || 'Personalized from your CALOTHRIX data.',
    requiresConfirmation: true,
    status: statusOverride || draft.status,
    payload: stripUndefined(draft.payload),
  };
}

export async function createAiAssistantThread(params: {
  userId: string;
  title: string;
  topicFocus: AiAssistantTopicFocus;
  lastMessage?: string;
}): Promise<string> {
  const id = generateId('aithr');
  try {
    const { error } = await supabase.from('ai_assistant_threads').insert(
      domainToRow('ai_assistant_threads', {
        id,
        userId: params.userId,
        title: clamp(params.title, 120) || 'AI Coach Chat',
        topicFocus: params.topicFocus,
        lastMessage: clamp(params.lastMessage || '', 500),
        messageCount: 0,
        createdAt: serverNowMarker(),
        updatedAt: serverNowMarker(),
      })
    );
    if (error) throw error;
    emitTableChange('ai_assistant_threads');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `ai_assistant_threads/${id}`);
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
      updatedAt: serverNowMarker(),
    };
    if (params.title && params.title.trim()) {
      patch.title = clamp(params.title, 120);
    }
    const { error } = await supabase
      .from('ai_assistant_threads')
      .update(domainToRow('ai_assistant_threads', patch))
      .eq('id', params.threadId);
    if (error) throw error;
    emitTableChange('ai_assistant_threads');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `ai_assistant_threads/${params.threadId}`);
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
  const id = generateId('aimsg');
  try {
    const payload: Record<string, unknown> = {
      id,
      threadId: params.threadId,
      userId: params.userId,
      role: params.role,
      content: clamp(params.content, 6000) || ' ',
      createdAt: serverNowMarker(),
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
      payload.draft = normalizeDraftForStorage(params.draft, params.draftStatus);
      payload.draftStatus = params.draftStatus || params.draft.status;
    } else if (params.draftStatus) {
      payload.draftStatus = params.draftStatus;
    }

    const { error } = await supabase
      .from('ai_assistant_messages')
      .insert(domainToRow('ai_assistant_messages', payload));
    if (error) throw error;
    emitTableChange('ai_assistant_messages');
    return id;
  } catch (error) {
    handleDatabaseError(error, OperationType.CREATE, `ai_assistant_messages/${id}`);
  }
}

export async function updateAiAssistantMessageDraft(params: {
  threadId: string;
  messageId: string;
  draft: AiAssistantDraft;
  draftStatus: AiAssistantDraftStatus;
}): Promise<void> {
  try {
    const { error } = await supabase
      .from('ai_assistant_messages')
      .update({
        draft: normalizeDraftForStorage(params.draft, params.draftStatus),
        draft_status: params.draftStatus,
      })
      .eq('id', params.messageId)
      .eq('thread_id', params.threadId);
    if (error) throw error;
    emitTableChange('ai_assistant_messages');
  } catch (error) {
    handleDatabaseError(error, OperationType.UPDATE, `ai_assistant_messages/${params.messageId}`);
  }
}

export function subscribeAiAssistantMessages(
  threadId: string,
  userId: string,
  callback: (messages: AiAssistantMessage[]) => void
): Unsubscribe {
  let active = true;
  const load = async () => {
    const { data, error } = await supabase
      .from('ai_assistant_messages')
      .select('*')
      .eq('thread_id', threadId)
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .limit(100);
    if (!active) return;
    if (error) {
      handleDatabaseError(error, OperationType.LIST, `ai_assistant_messages/${threadId}`);
    }
    callback((data || []).map((r) => rowToDomain<AiAssistantMessage>('ai_assistant_messages', r)));
  };

  load().catch(() => {});

  const unsubLocal = subscribeTableChange('ai_assistant_messages', () => {
    load().catch(() => {});
  });

  const channel = supabase
    .channel(`ai_msgs_${threadId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'ai_assistant_messages', filter: `thread_id=eq.${threadId}` },
      () => {
        load().catch(() => {});
      }
    )
    .subscribe();

  return () => {
    active = false;
    unsubLocal();
    supabase.removeChannel(channel);
  };
}

export async function deleteAiAssistantThread(threadId: string, userId: string): Promise<void> {
  try {
    await supabase
      .from('ai_assistant_messages')
      .delete()
      .eq('thread_id', threadId)
      .eq('user_id', userId);
    const { error } = await supabase
      .from('ai_assistant_threads')
      .delete()
      .eq('id', threadId)
      .eq('user_id', userId);
    if (error) throw error;
    emitTableChange('ai_assistant_threads');
    emitTableChange('ai_assistant_messages');
  } catch (error) {
    handleDatabaseError(error, OperationType.DELETE, `ai_assistant_threads/${threadId}`);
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
    if (!replacement) throw new Error('No replacement exercise selected.');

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

    const daysToSave = replaced
      ? updatedDays
      : (() => {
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
          return fallbackDays;
        })();

    if (activePlan.ownerId === uid) {
      await saveWorkoutPlan({ ...activePlan, days: daysToSave }, activePlan.id);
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
        days: daysToSave,
      });
    }
    return replaced
      ? `Replaced "${p.targetExerciseName}" with "${replacement.name}".`
      : `Swapped to ${replacement.name} in your active workout plan.`;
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
  if (!clean) throw new Error('Message text cannot be empty.');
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
