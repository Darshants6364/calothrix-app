import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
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
import {
  AiScanLog,
  BLUEPRINT_LIMITS,
  ChatMessage,
  ChatThread,
  CommissionEntry,
  DietPlan,
  DPDP_CONSENT_VERSION,
  FoodItem,
  MealLog,
  PendingInvite,
  ProgressLog,
  Recipe,
  SavedMeal,
  TrainerCodeEntry,
  TrainerLink,
  TrainerNote,
  UserPrivateInfo,
  UserProfile,
  WaterLog,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../types/calotrix.ts';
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
      'trainerBio', 'appearance', 'units', 'onboardingCompleted', 'goal', 'birthYear', 'sex',
      'weightKg', 'targetWeightKg', 'heightCm', 'dietType', 'trainingPlace', 'trainingDaysPerWeek',
      'injuries', 'calorieTarget', 'proteinTarget', 'carbsTarget', 'fatTarget', 'streakDays',
      'isPro', 'proPlan', 'coachAlerts', 'activeTrainerId', 'mealSlots', 'restTimerMuted',
      'dpdpConsentAt', 'dpdpConsentVersion',
    ];
    for (const key of allowed) {
      if (key in updates && (updates as Record<string, unknown>)[key] !== undefined) {
        if (key === 'referralTrainerId' && (updates as Record<string, unknown>)[key] === uid) {
          continue;
        }
        clean[key] = (updates as Record<string, unknown>)[key];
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

export async function connectClientToTrainerCode(params: {
  clientUid: string;
  clientName: string;
  clientGoal?: string;
  code: string;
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

  const linkId = sanitizeId(`${codeData.trainerUid}_${params.clientUid}`);
  const linkPath = `trainerLinks/${linkId}`;
  try {
    const linkRef = doc(db, 'trainerLinks', linkId);
    const existing = await getDoc(linkRef);
    const payload = {
      trainerId: codeData.trainerUid,
      clientId: params.clientUid,
      clientName: clamp(params.clientName, 100),
      trainerName: clamp(codeData.trainerName, 100),
      clientGoal: clamp(params.clientGoal || 'General fitness', 100),
      status: 'active' as const,
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: false,
      attentionStatus: 'none' as const,
      attentionReason: '',
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(linkRef, {
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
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
    await ensureChatThread({
      trainerId: codeData.trainerUid,
      clientId: params.clientUid,
      trainerName: codeData.trainerName,
      clientName: params.clientName,
    });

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
    if (input.slotLabel) payload.slotLabel = clamp(input.slotLabel, 60);
    if (input.mealTime) payload.mealTime = clamp(input.mealTime, 30);
    if (input.isEstimate !== undefined) payload.isEstimate = Boolean(input.isEstimate);
    if (input.matchedFoodId) payload.matchedFoodId = clamp(input.matchedFoodId, 128);
    if (input.replacedPlannedFood) payload.replacedPlannedFood = clamp(input.replacedPlannedFood, 150);

    await setDoc(newRef, payload);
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
    if (foodOverride?.isEstimate !== undefined) clean.isEstimate = Boolean(foodOverride.isEstimate);
    if (foodOverride?.matchedFoodId !== undefined) clean.matchedFoodId = clamp(foodOverride.matchedFoodId, 128);
    if (foodOverride?.replacedPlannedFood !== undefined) {
      clean.replacedPlannedFood = clamp(foodOverride.replacedPlannedFood, 150);
    }
    if (foodOverride?.slotLabel !== undefined) clean.slotLabel = clamp(foodOverride.slotLabel, 60);
    if (foodOverride?.mealTime !== undefined) clean.mealTime = clamp(foodOverride.mealTime, 30);
    await updateDoc(doc(db, 'mealLogs', logId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `mealLogs/${logId}`);
  }
}

export async function deleteMealLog(logId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'mealLogs', logId));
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `savedMeals/${newRef.id}`);
  }
}

export async function deleteSavedMeal(mealId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'savedMeals', mealId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `savedMeals/${mealId}`);
  }
}

export async function setWaterLog(userId: string, logDate: string, glasses: number): Promise<void> {
  const id = sanitizeId(`${userId}_${logDate}`);
  const ref = doc(db, 'waterLogs', id);
  const clamped = Math.max(0, Math.min(20, Math.round(glasses)));
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, { glasses: clamped, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { userId, logDate, glasses: clamped, updatedAt: serverTimestamp() });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `waterLogs/${id}`);
  }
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
      category: clamp(input.category || 'Custom', 60),
      barcode: clamp(input.barcode, 64),
      isFavorite: Boolean(input.isFavorite),
      createdAt: serverTimestamp(),
    };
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
    const payload = {
      ownerId: input.ownerId,
      trainerId: input.trainerId || '',
      clientId: input.clientId || '',
      title: clamp(input.title, 140),
      goalTag: clamp(input.goalTag || 'Strength', 60),
      level: clamp(input.level || 'Intermediate', 40),
      weeksCount: Math.max(1, Number(input.weeksCount) || 4),
      folder: clamp(input.folder || 'General', 60),
      isTemplate: Boolean(input.isTemplate),
      days: input.days.slice(0, 14),
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (existingId) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workoutPlans/${ref.id}`);
  }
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
    const payload = {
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
      days: input.days.slice(0, 14),
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (existingId) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `dietPlans/${ref.id}`);
  }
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
  flags: { shareFood?: boolean; shareWorkouts?: boolean; shareWeight?: boolean; sharePhotos?: boolean }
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
          sharedWithTrainer: t.value,
          ...(t.col === 'mealLogs' || t.col === 'weeklyCheckIns' ? { updatedAt: serverTimestamp() } : {}),
        });
      });
      await batch.commit();
    }
  }
  if (flags.sharePhotos !== undefined) {
    const mediaSnap = await getDocs(query(collection(db, 'media'), where('ownerId', '==', clientId)));
    if (!mediaSnap.empty) {
      const batch = writeBatch(db);
      mediaSnap.docs.forEach((d) => {
        batch.update(d.ref, { sharedWithTrainer: flags.sharePhotos });
      });
      await batch.commit().catch(() => {});
    }
    await syncStorageCheckInSharing(clientId, flags.sharePhotos).catch(() => {});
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

export async function createPendingInvite(input: Omit<PendingInvite, 'id' | 'createdAt'>): Promise<string> {
  const ref = doc(collection(db, 'pendingInvites'));
  try {
    await setDoc(ref, {
      trainerId: input.trainerId,
      clientName: clamp(input.clientName, 100),
      contact: clamp(input.contact, 150),
      referralCode: clamp(input.referralCode, 32),
      status: input.status,
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `pendingInvites/${ref.id}`);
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
    await setDoc(ref, {
      userId: input.userId,
      scanType: input.scanType,
      model: clamp(input.model, 80),
      itemCount: Math.max(0, Math.min(100, Math.round(input.itemCount))),
      promptTokens: Math.max(0, Math.round(input.promptTokens || 0)),
      outputTokens: Math.max(0, Math.round(input.outputTokens || 0)),
      estimatedCostUsd: Number(input.estimatedCostUsd) || 0,
      estimatedCostInr: Number(input.estimatedCostInr) || 0,
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ai_scans/${ref.id}`);
  }
}

// --- Account Export & Cascade Deletion ---
async function commitDeleteDocsInChunks(refs: Array<ReturnType<typeof doc>>): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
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
    { name: 'trainerLinks', field: 'clientId' },
    { name: 'trainerLinks', field: 'trainerId' },
    { name: 'trainerCodes', field: 'trainerUid' },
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

    await deleteUserStorageMedia(uid).catch(() => {});
    await deleteDoc(doc(db, 'users', uid, 'private', 'pii')).catch(() => {});
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}
