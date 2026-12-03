import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'calotrix-rules-test';
const RULES_PATH = resolve(process.cwd(), 'firestore.rules');
const HAS_EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

function parseHostPort(raw?: string): { host: string; port: number } {
  if (!raw) return { host: '127.0.0.1', port: 8080 };
  const [host, portStr] = raw.split(':');
  return { host: host || '127.0.0.1', port: Number(portStr) || 8080 };
}

describe.skipIf(!HAS_EMULATOR)('Calotrix Firestore Security Rules (Dirty Dozen + Phase 1)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST);
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port,
        rules: readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('1. Denies unauthenticated profile read', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/user_1'), {
        uid: 'user_1',
        displayName: 'Test User',
        role: 'client',
        activeMode: 'client',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const unauth = testEnv.unauthenticatedContext();
    await assertFails(getDoc(doc(unauth.firestore(), 'users/user_1')));
  });

  it('2. Denies unverified email writes without verified phone_number', async () => {
    const unverified = testEnv.authenticatedContext('user_1', {
      email_verified: false,
    });
    await assertFails(
      setDoc(doc(unverified.firestore(), 'mealLogs/log_1'), {
        userId: 'user_1',
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Dal Tadka',
        calories: 220,
        protein: 12,
        carbs: 30,
        fat: 6,
        source: 'manual',
        status: 'logged',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('3. Denies identity spoofing on mealLogs', async () => {
    const attacker = testEnv.authenticatedContext('attacker', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(attacker.firestore(), 'mealLogs/log_2'), {
        userId: 'victim_uid',
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Spoofed meal',
        calories: 200,
        protein: 10,
        carbs: 20,
        fat: 5,
        source: 'manual',
        status: 'logged',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('4. Denies shadow field injection on UserProfile', async () => {
    const user1 = testEnv.authenticatedContext('user_1', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(user1.firestore(), 'users/user_1'), {
        uid: 'user_1',
        displayName: 'Test',
        role: 'client',
        activeMode: 'client',
        isVerifiedAdmin: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('5. Denies PII blanket read on private subcollection', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/victim_uid/private/pii'), {
        uid: 'victim_uid',
        email: 'victim@example.com',
        updatedAt: Timestamp.now(),
      });
    });

    const attacker = testEnv.authenticatedContext('attacker', {
      email_verified: true,
    });
    await assertFails(getDoc(doc(attacker.firestore(), 'users/victim_uid/private/pii')));
  });

  it('6. Denies forged trainer link by unrelated third party', async () => {
    const stranger = testEnv.authenticatedContext('stranger', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(stranger.firestore(), 'trainerLinks/t1_c1'), {
        trainerId: 't1',
        clientId: 'c1',
        clientName: 'Client',
        trainerName: 'Trainer',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('7. Denies unshared client meal log scrape by trainer', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'mealLogs/log_private'), {
        userId: 'c1',
        trainerId: 'trainer_1',
        sharedWithTrainer: false,
        logDate: '2026-12-02',
        mealSlot: 'dinner',
        foodName: 'Private Meal',
        calories: 400,
        protein: 25,
        carbs: 40,
        fat: 12,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const trainer = testEnv.authenticatedContext('trainer_1', {
      email_verified: true,
    });
    await assertFails(getDoc(doc(trainer.firestore(), 'mealLogs/log_private')));
  });

  it('8. Denies unscoped blanket list query on mealLogs', async () => {
    const user1 = testEnv.authenticatedContext('user_1', {
      email_verified: true,
    });
    await assertFails(getDocs(collection(user1.firestore(), 'mealLogs')));
  });

  it('9. Denies path ID poisoning (>128 chars)', async () => {
    const user1 = testEnv.authenticatedContext('user_1', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(user1.firestore(), `foods/${'x'.repeat(160)}`), {
        ownerId: 'user_1',
        name: 'Poison',
        servingLabel: '100 g',
        calories: 100,
        protein: 5,
        carbs: 10,
        fat: 2,
        createdAt: serverTimestamp(),
      })
    );
  });

  it('10. Denies oversized media payload (>450KB)', async () => {
    const user1 = testEnv.authenticatedContext('user_1', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(user1.firestore(), 'media/media_1'), {
        ownerId: 'user_1',
        category: 'meal',
        mimeType: 'image/jpeg',
        dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(460000),
        createdAt: serverTimestamp(),
      })
    );
  });

  it('11. Denies chat sender spoofing', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'chatThreads/t1_c1'), {
        trainerId: 't1',
        clientId: 'c1',
        trainerName: 'Coach',
        clientName: 'Client',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const trainer = testEnv.authenticatedContext('t1', {
      email_verified: true,
    });
    await assertFails(
      setDoc(doc(trainer.firestore(), 'chatThreads/t1_c1/messages/m1'), {
        threadId: 't1_c1',
        trainerId: 't1',
        clientId: 'c1',
        senderId: 'c1',
        content: 'Forged message',
        attachmentType: 'none',
        createdAt: serverTimestamp(),
      })
    );
  });

  it('12. Denies immutable createdAt tampering on recipe update', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'recipes/r1'), {
        ownerId: 'user_1',
        title: 'Paneer Bowl',
        servings: 1,
        calories: 320,
        protein: 24,
        carbs: 28,
        fat: 10,
        ingredients: ['150g paneer'],
        steps: ['Cook'],
        isPublic: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const user1 = testEnv.authenticatedContext('user_1', {
      email_verified: true,
    });
    await assertFails(
      updateDoc(doc(user1.firestore(), 'recipes/r1'), {
        createdAt: Timestamp.fromDate(new Date('1999-01-01T00:00:00Z')),
        updatedAt: serverTimestamp(),
      })
    );
  });

  // --- Phase 1 Additions ---

  it('13. Allows phone-authenticated users (verified phone_number) to create UserProfile with DPDP consent & birthYear/sex', async () => {
    const phoneUser = testEnv.authenticatedContext('phone_u1', {
      phone_number: '+919876543210',
      email_verified: false,
    });

    await assertSucceeds(
      setDoc(doc(phoneUser.firestore(), 'users/phone_u1'), {
        uid: 'phone_u1',
        displayName: 'Aarav',
        role: 'client',
        activeMode: 'client',
        birthYear: 1998,
        sex: 'male',
        dpdpConsentAt: serverTimestamp(),
        dpdpConsentVersion: '2026-12',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('14. Denies invalid birthYear or invalid sex on UserProfile', async () => {
    const user1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertFails(
      setDoc(doc(user1.firestore(), 'users/user_1'), {
        uid: 'user_1',
        displayName: 'Test',
        role: 'client',
        activeMode: 'client',
        birthYear: 2025,
        sex: 'male',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('15. Blocks self-referral on users/{uid}.referralTrainerId and trainerLinks', async () => {
    const user1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertFails(
      setDoc(doc(user1.firestore(), 'users/user_1'), {
        uid: 'user_1',
        displayName: 'SelfRef',
        role: 'client',
        activeMode: 'client',
        referralTrainerId: 'user_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      setDoc(doc(user1.firestore(), 'trainerLinks/user_1_user_1'), {
        trainerId: 'user_1',
        clientId: 'user_1',
        clientName: 'Self',
        trainerName: 'Self',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('16. Enforces appConfig/limits read-only access for signed-in users and blocks writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'appConfig/limits'), {
        freeAiScansPerWeek: null,
        freeHistoryDays: null,
        freePlanCount: null,
      });
    });

    const user1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertSucceeds(getDoc(doc(user1.firestore(), 'appConfig/limits')));
    await assertFails(
      setDoc(doc(user1.firestore(), 'appConfig/limits'), {
        freeAiScansPerWeek: 99,
      })
    );
    await assertFails(getDocs(collection(user1.firestore(), 'appConfig')));
  });

  it('17. Allows owner create & delete on ai_scans, denies update and cross-user reads', async () => {
    const user1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    const user2 = testEnv.authenticatedContext('user_2', { email_verified: true });

    await assertSucceeds(
      setDoc(doc(user1.firestore(), 'ai_scans/scan_1'), {
        userId: 'user_1',
        scanType: 'meal_photo',
        model: 'gemini-2.5-flash',
        itemCount: 3,
        promptTokens: 500,
        outputTokens: 200,
        estimatedCostUsd: 0.0005,
        estimatedCostInr: 0.04,
        createdAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      getDocs(query(collection(user1.firestore(), 'ai_scans'), where('userId', '==', 'user_1')))
    );
    await assertFails(getDoc(doc(user2.firestore(), 'ai_scans/scan_1')));
    await assertFails(
      updateDoc(doc(user1.firestore(), 'ai_scans/scan_1'), { itemCount: 10 })
    );
    await assertSucceeds(deleteDoc(doc(user1.firestore(), 'ai_scans/scan_1')));
  });

  it('18. Allows workoutSessions with per-set RPE values', async () => {
    const user1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(user1.firestore(), 'workoutSessions/sess_rpe_1'), {
        userId: 'user_1',
        title: 'Upper Push',
        sessionDate: '2026-12-02',
        durationSec: 2700,
        totalVolumeKg: 2400,
        prsCount: 1,
        exercises: [
          {
            name: 'Bench press (barbell)',
            muscleGroup: 'Chest',
            sets: [{ setNumber: 1, weightKg: 60, reps: 10, rpe: 8, completed: true }],
          },
        ],
        createdAt: serverTimestamp(),
      })
    );
  });

  it('19. Enforces own-data-only across profiles, workouts, progress, and check-ins', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/client_a'), {
        uid: 'client_a',
        displayName: 'Client A',
        role: 'client',
        activeMode: 'client',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'workoutSessions/ws_a'), {
        userId: 'client_a',
        trainerId: '',
        sharedWithTrainer: false,
        title: 'Push',
        sessionDate: '2026-12-02',
        durationSec: 1800,
        totalVolumeKg: 1200,
        exercises: [],
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'progressLogs/pl_a'), {
        userId: 'client_a',
        trainerId: '',
        sharedWithTrainer: false,
        logDate: '2026-12-02',
        weightKg: 72,
        createdAt: Timestamp.now(),
      });
    });

    const otherUser = testEnv.authenticatedContext('client_b', { email_verified: true });
    await assertFails(getDoc(doc(otherUser.firestore(), 'users/client_a')));
    await assertFails(getDoc(doc(otherUser.firestore(), 'workoutSessions/ws_a')));
    await assertFails(getDoc(doc(otherUser.firestore(), 'progressLogs/pl_a')));
  });

  it('20. Grants trainer read ONLY when link is active AND sharedWithTrainer is true, and revokes on disconnect', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        clientName: 'Client 1',
        trainerName: 'Trainer 1',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: true,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/meal_shared'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Dal Bowl',
        calories: 320,
        protein: 15,
        carbs: 45,
        fat: 8,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'weeklyCheckIns/ci_shared'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        weekNumber: 1,
        weightKg: 70,
        energyLevel: 4,
        mood: 'Strong',
        reviewedByTrainer: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const trainer = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const client = testEnv.authenticatedContext('client_1', { email_verified: true });

    // Active link + sharedWithTrainer=true allows trainer read
    await assertSucceeds(getDoc(doc(trainer.firestore(), 'mealLogs/meal_shared')));
    await assertSucceeds(getDoc(doc(trainer.firestore(), 'weeklyCheckIns/ci_shared')));

    // Client disconnects trainer link
    await assertSucceeds(
      updateDoc(doc(client.firestore(), 'trainerLinks/trainer_1_client_1'), {
        status: 'disconnected',
        updatedAt: serverTimestamp(),
      })
    );

    // Disconnect immediately revokes trainer access even before doc flags change
    await assertFails(getDoc(doc(trainer.firestore(), 'mealLogs/meal_shared')));
    await assertFails(getDoc(doc(trainer.firestore(), 'weeklyCheckIns/ci_shared')));
  });

  // --- Phase 2 Additions ---

  it('21. Enforces owner-only CRUD & bounds on savedMeals', async () => {
    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    const u2 = testEnv.authenticatedContext('user_2', { email_verified: true });

    await assertSucceeds(
      setDoc(doc(u1.firestore(), 'savedMeals/sm_1'), {
        userId: 'user_1',
        name: 'Post-workout Whey & Banana',
        defaultSlot: 'post_workout',
        items: [
          {
            foodId: 'sys-whey',
            foodName: 'Whey Protein Isolate',
            servingLabel: '1 scoop (30 g)',
            quantity: 1,
            calories: 120,
            protein: 25,
            carbs: 2,
            fat: 1,
          },
        ],
        totalCalories: 120,
        totalProtein: 25,
        totalCarbs: 2,
        totalFat: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cross-user read denied
    await assertFails(getDoc(doc(u2.firestore(), 'savedMeals/sm_1')));

    // Owner update succeeds
    await assertSucceeds(
      updateDoc(doc(u1.firestore(), 'savedMeals/sm_1'), {
        name: 'Post-workout Shake',
        updatedAt: serverTimestamp(),
      })
    );

    // Shadow field or empty items denied
    await assertFails(
      setDoc(doc(u1.firestore(), 'savedMeals/sm_bad'), {
        userId: 'user_1',
        name: 'Empty',
        defaultSlot: 'breakfast',
        items: [],
        totalCalories: 0,
        totalProtein: 0,
        totalCarbs: 0,
        totalFat: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(deleteDoc(doc(u1.firestore(), 'savedMeals/sm_1')));
  });

  it('22. Supports extra meal slots, mealTime, isEstimate, and barcode/saved_meal sources on mealLogs', async () => {
    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });

    await assertSucceeds(
      setDoc(doc(u1.firestore(), 'mealLogs/log_extra_1'), {
        userId: 'user_1',
        logDate: '2026-12-02',
        mealSlot: 'pre_workout',
        slotLabel: 'Pre-Workout',
        mealTime: '5:30 pm',
        foodName: 'Banana + Peanut Butter',
        servingLabel: '1 serving',
        quantity: 1,
        calories: 200,
        protein: 6,
        carbs: 30,
        fat: 8,
        source: 'saved_meal',
        status: 'logged',
        isEstimate: true,
        matchedFoodId: 'sys-banana',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Invalid mealSlot format (spaces/uppercase) must fail
    await assertFails(
      setDoc(doc(u1.firestore(), 'mealLogs/log_bad_slot'), {
        userId: 'user_1',
        logDate: '2026-12-02',
        mealSlot: 'Pre Workout!',
        foodName: 'Apple',
        calories: 80,
        protein: 0,
        carbs: 21,
        fat: 0,
        source: 'manual',
        status: 'logged',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('23. Allows per100g & householdMeasures on owner foods, and read-only access to system foods', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'foods/sys_poha'), {
        ownerId: 'system',
        name: 'Kanda Poha',
        servingLabel: '1 bowl (150 g)',
        servingGrams: 150,
        calories: 250,
        protein: 6,
        carbs: 44,
        fat: 6,
        per100g: { calories: 167, protein: 4, carbs: 29.3, fat: 4 },
        householdMeasures: [{ label: '1 bowl (150 g)', grams: 150 }],
        createdAt: Timestamp.now(),
      });
    });

    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertSucceeds(getDoc(doc(u1.firestore(), 'foods/sys_poha')));
    await assertFails(updateDoc(doc(u1.firestore(), 'foods/sys_poha'), { name: 'Hacked' }));

    await assertSucceeds(
      setDoc(doc(u1.firestore(), 'foods/custom_1'), {
        ownerId: 'user_1',
        name: 'Homemade Sattu Shake',
        servingLabel: '1 glass (250 ml)',
        servingGrams: 250,
        calories: 140,
        protein: 9,
        carbs: 22,
        fat: 2,
        per100g: { calories: 56, protein: 3.6, carbs: 8.8, fat: 0.8 },
        householdMeasures: [{ label: '1 glass (250 ml)', grams: 250 }],
        createdAt: serverTimestamp(),
      })
    );
  });

  it('24. Supports UserProfile mealSlots/restTimerMuted and calculated Recipes with ingredientItems', async () => {
    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(u1.firestore(), 'users/user_1'), {
        uid: 'user_1',
        displayName: 'Meera',
        role: 'client',
        activeMode: 'client',
        mealSlots: [
          { id: 'breakfast', label: 'Breakfast', timeLabel: '8:00 am' },
          { id: 'pre_workout', label: 'Pre-Workout', timeLabel: '5:30 pm' },
        ],
        restTimerMuted: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(u1.firestore(), 'recipes/rec_calc_1'), {
        ownerId: 'user_1',
        title: 'Paneer Oats Bowl',
        servings: 1,
        mode: 'calculated',
        calories: 390,
        protein: 28,
        carbs: 34,
        fat: 14,
        ingredients: ['100 g Low-Fat Paneer', '40 g Rolled Oats'],
        ingredientItems: [
          { foodId: 'in-food-123', name: 'Low-Fat Paneer', grams: 100, calories: 210, protein: 22, carbs: 4, fat: 12 },
        ],
        steps: ['Mix and cook for 5 minutes.'],
        isPublic: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });
});

