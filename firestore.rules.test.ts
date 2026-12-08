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
  writeBatch,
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

  it('25. Enforces read-only system exercises catalog and prevents client-forged verified foods', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'exercises/ex-bench-press'), {
        ownerId: 'system',
        name: 'Bench press (barbell)',
        muscleGroup: 'Chest',
        targetMuscles: ['Mid Chest', 'Triceps'],
        difficulty: 'Intermediate',
        equipment: 'Barbell & Flat Bench',
      });
    });

    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });
    await assertSucceeds(getDoc(doc(u1.firestore(), 'exercises/ex-bench-press')));
    await assertFails(
      setDoc(doc(u1.firestore(), 'exercises/ex_custom'), {
        ownerId: 'system',
        name: 'Fake Exercise',
      })
    );
    await assertFails(
      setDoc(doc(u1.firestore(), 'foods/forged_verified'), {
        ownerId: 'user_1',
        verified: true,
        name: 'Forged Verified Food',
        servingLabel: '100 g',
        calories: 100,
        protein: 10,
        carbs: 10,
        fat: 2,
        createdAt: serverTimestamp(),
      })
    );
  });

  it('26. Enforces dailyAdherence deterministic key, client write, and shared trainer read', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: false,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });
    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const stranger = testEnv.authenticatedContext('stranger_1', { email_verified: true });

    // Valid client write matching `${userId}_${date}` succeeds
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'dailyAdherence/client_1_2026-12-02'), {
        userId: 'client_1',
        date: '2026-12-02',
        workoutDone: true,
        calorieHit: true,
        proteinHit: true,
        foodLogged: true,
        caloriesConsumed: 2100,
        proteinConsumed: 145,
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        lastActive: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Wrong key format denied
    await assertFails(
      setDoc(doc(c1.firestore(), 'dailyAdherence/client_1_2026-12-03'), {
        userId: 'client_1',
        date: '2026-12-02',
        workoutDone: true,
        calorieHit: false,
        proteinHit: false,
        foodLogged: true,
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        lastActive: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Linked trainer reads shared adherence; stranger denied
    await assertSucceeds(getDoc(doc(t1.firestore(), 'dailyAdherence/client_1_2026-12-02')));
    await assertFails(getDoc(doc(stranger.firestore(), 'dailyAdherence/client_1_2026-12-02')));

    // Unshared day cannot be read by trainer
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'dailyAdherence/client_1_2026-12-01'), {
        userId: 'client_1',
        date: '2026-12-01',
        workoutDone: false,
        calorieHit: false,
        proteinHit: false,
        foodLogged: true,
        trainerId: 'trainer_1',
        sharedWithTrainer: false,
        lastActive: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(getDoc(doc(t1.firestore(), 'dailyAdherence/client_1_2026-12-01')));
  });

  it('27. Enforces notifications creation (linked users only) and recipient read-only toggle', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });
    const stranger = testEnv.authenticatedContext('stranger_1', { email_verified: true });

    const validBatch = writeBatch(t1.firestore());
    validBatch.set(doc(t1.firestore(), 'notifications/notif_1'), {
      userId: 'client_1',
      senderId: 'trainer_1',
      category: 'plans',
      title: 'New workout plan assigned',
      body: 'Upper/Lower Split starts tomorrow.',
      read: false,
      targetView: 'client_workout',
      createdAt: serverTimestamp(),
    });
    validBatch.set(doc(t1.firestore(), 'notificationRateLimits/trainer_1'), {
      senderId: 'trainer_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertSucceeds(validBatch.commit());

    // Stranger cannot create notification for client_1 even with rate-limit doc
    const strangerBatch = writeBatch(stranger.firestore());
    strangerBatch.set(doc(stranger.firestore(), 'notifications/notif_bad'), {
      userId: 'client_1',
      senderId: 'stranger_1',
      category: 'alerts',
      title: 'Spam',
      body: 'Spam',
      read: false,
      createdAt: serverTimestamp(),
    });
    strangerBatch.set(doc(stranger.firestore(), 'notificationRateLimits/stranger_1'), {
      senderId: 'stranger_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertFails(strangerBatch.commit());

    // Client marks notification read, but cannot alter title
    await assertSucceeds(updateDoc(doc(c1.firestore(), 'notifications/notif_1'), { read: true }));
    await assertFails(
      updateDoc(doc(c1.firestore(), 'notifications/notif_1'), { title: 'Tampered', read: true })
    );
  });

  it('28. Allows active linked trainer to comment on shared mealLogs, workoutSessions, and check-ins', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/m_shared'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Paneer Bhurji',
        calories: 320,
        protein: 22,
        carbs: 8,
        fat: 22,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'workoutSessions/ws_shared'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        title: 'Push Day',
        sessionDate: '2026-12-02',
        durationSec: 2400,
        totalVolumeKg: 4200,
        exercises: [{ name: 'Bench press', sets: [{ setNumber: 1, weightKg: 60, reps: 10, completed: true }] }],
        createdAt: Timestamp.now(),
      });
    });

    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    await assertSucceeds(
      updateDoc(doc(t1.firestore(), 'mealLogs/m_shared'), {
        trainerComment: 'Great protein choice!',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );

    // Trainer cannot mutate meal calories alongside comment
    await assertFails(
      updateDoc(doc(t1.firestore(), 'mealLogs/m_shared'), {
        calories: 999,
        trainerComment: 'Hacked',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      updateDoc(doc(t1.firestore(), 'workoutSessions/ws_shared'), {
        trainerComment: 'Strong bench progression this week.',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
      })
    );
  });

  it('29. Supports invite expiry, recipient acceptance, plan startDate, alert dismissals, and weekly_summary ai_scans', async () => {
    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });

    await assertSucceeds(
      setDoc(doc(t1.firestore(), 'pendingInvites/inv_1'), {
        trainerId: 'trainer_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        contact: 'aarav@example.com',
        referralCode: 'COACHVIKRAM',
        expiresAt: '2026-12-16',
        status: 'pending',
        createdAt: serverTimestamp(),
      })
    );

    // Recipient can read invite metadata and accept it
    await assertSucceeds(getDoc(doc(c1.firestore(), 'pendingInvites/inv_1')));
    await assertSucceeds(
      updateDoc(doc(c1.firestore(), 'pendingInvites/inv_1'), {
        status: 'accepted',
        acceptedBy: 'client_1',
        acceptedAt: serverTimestamp(),
      })
    );

    // Cannot accept twice or spoof another acceptedBy
    await assertFails(
      updateDoc(doc(c1.firestore(), 'pendingInvites/inv_1'), {
        status: 'accepted',
        acceptedBy: 'someone_else',
        acceptedAt: serverTimestamp(),
      })
    );

    // WorkoutPlan & DietPlan with startDate + ai_scans weekly_summary
    await assertSucceeds(
      setDoc(doc(t1.firestore(), 'workoutPlans/wp_start'), {
        ownerId: 'trainer_1',
        trainerId: 'trainer_1',
        clientId: 'client_1',
        title: 'Hypertrophy Block',
        weeksCount: 6,
        startDate: '2026-12-07',
        isTemplate: false,
        days: [],
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'ai_scans/scan_weekly_1'), {
        userId: 'client_1',
        scanType: 'weekly_summary',
        model: 'gemini-4-hydrogen',
        itemCount: 1,
        promptTokens: 310,
        outputTokens: 180,
        estimatedCostUsd: 0.00015,
        estimatedCostInr: 0.0128,
        createdAt: serverTimestamp(),
      })
    );
  });

  // --- Phase 4 Fixes & Phase 5 Admin RBAC Tests ---

  it('30. Enforces max title (120) and body (400) lengths on notifications', async () => {
    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });

    const longTitleBatch = writeBatch(u1.firestore());
    longTitleBatch.set(doc(u1.firestore(), 'notifications/n_long_title'), {
      userId: 'user_1',
      senderId: 'user_1',
      category: 'alerts',
      title: 'T'.repeat(121),
      body: 'Valid body',
      read: false,
      createdAt: serverTimestamp(),
    });
    longTitleBatch.set(doc(u1.firestore(), 'notificationRateLimits/user_1'), {
      senderId: 'user_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertFails(longTitleBatch.commit());

    const longBodyBatch = writeBatch(u1.firestore());
    longBodyBatch.set(doc(u1.firestore(), 'notifications/n_long_body'), {
      userId: 'user_1',
      senderId: 'user_1',
      category: 'alerts',
      title: 'Valid title',
      body: 'B'.repeat(401),
      read: false,
      createdAt: serverTimestamp(),
    });
    longBodyBatch.set(doc(u1.firestore(), 'notificationRateLimits/user_1'), {
      senderId: 'user_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertFails(longBodyBatch.commit());
  });

  it('31. Respects recipient notificationPrefs per category in rules', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'users/client_1'), {
        uid: 'client_1',
        displayName: 'Aarav',
        role: 'client',
        activeMode: 'client',
        notificationPrefs: { plans: false, alerts: true },
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });

    const mutedBatch = writeBatch(t1.firestore());
    mutedBatch.set(doc(t1.firestore(), 'notifications/n_muted'), {
      userId: 'client_1',
      senderId: 'trainer_1',
      category: 'plans',
      title: 'New plan assigned',
      body: 'Muted category',
      read: false,
      createdAt: serverTimestamp(),
    });
    mutedBatch.set(doc(t1.firestore(), 'notificationRateLimits/trainer_1'), {
      senderId: 'trainer_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertFails(mutedBatch.commit());

    const allowedBatch = writeBatch(t1.firestore());
    allowedBatch.set(doc(t1.firestore(), 'notifications/n_allowed'), {
      userId: 'client_1',
      senderId: 'trainer_1',
      category: 'alerts',
      title: 'Check-in reminder',
      body: 'Opted-in category',
      read: false,
      createdAt: serverTimestamp(),
    });
    allowedBatch.set(doc(t1.firestore(), 'notificationRateLimits/trainer_1'), {
      senderId: 'trainer_1',
      lastSentAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
    });
    await assertSucceeds(allowedBatch.commit());
  });

  it('32. Enforces per-sender notification rate limit (atomic rate doc + max 15 per window)', async () => {
    const u1 = testEnv.authenticatedContext('user_1', { email_verified: true });

    // Direct write without batching notificationRateLimits fails
    await assertFails(
      setDoc(doc(u1.firestore(), 'notifications/n_no_rate'), {
        userId: 'user_1',
        senderId: 'user_1',
        category: 'alerts',
        title: 'Bypass attempt',
        body: 'Should fail without rate-limit counter.',
        read: false,
        createdAt: serverTimestamp(),
      })
    );

    const nowTs = Timestamp.now();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'notificationRateLimits/user_1'), {
        senderId: 'user_1',
        lastSentAt: nowTs,
        windowStart: nowTs,
        count: 15,
      });
    });

    const overLimitBatch = writeBatch(u1.firestore());
    overLimitBatch.set(doc(u1.firestore(), 'notifications/n_over_limit'), {
      userId: 'user_1',
      senderId: 'user_1',
      category: 'alerts',
      title: '16th notification',
      body: 'Exceeds window cap of 15.',
      read: false,
      createdAt: serverTimestamp(),
    });
    overLimitBatch.set(doc(u1.firestore(), 'notificationRateLimits/user_1'), {
      senderId: 'user_1',
      lastSentAt: serverTimestamp(),
      windowStart: nowTs,
      count: 16,
    });
    await assertFails(overLimitBatch.commit());
  });

  it('33. Strictly limits trainerComment updates across mealLogs, workoutSessions & weeklyCheckIns to active linked trainer + shared doc only', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_paused_client_1'), {
        trainerId: 'trainer_paused',
        clientId: 'client_1',
        trainerName: 'Paused Coach',
        clientName: 'Aarav',
        status: 'paused',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/m_unshared'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: false,
        logDate: '2026-12-02',
        mealSlot: 'dinner',
        foodName: 'Khichdi',
        calories: 340,
        protein: 12,
        carbs: 55,
        fat: 8,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/m_paused_coach'), {
        userId: 'client_1',
        trainerId: 'trainer_paused',
        sharedWithTrainer: true,
        logDate: '2026-12-02',
        mealSlot: 'lunch',
        foodName: 'Dal Chawal',
        calories: 400,
        protein: 14,
        carbs: 70,
        fat: 6,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'weeklyCheckIns/ci_shared_comment'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        weekNumber: 2,
        weightKg: 71.2,
        energyLevel: 8,
        mood: 'Steady',
        note: 'Good sleep this week',
        reviewedByTrainer: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const tPaused = testEnv.authenticatedContext('trainer_paused', { email_verified: true });
    const tUnlinked = testEnv.authenticatedContext('trainer_stranger', { email_verified: true });

    // Unshared meal comment denied
    await assertFails(
      updateDoc(doc(t1.firestore(), 'mealLogs/m_unshared'), {
        trainerComment: 'Nice dinner',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );

    // Paused trainer link denied
    await assertFails(
      updateDoc(doc(tPaused.firestore(), 'mealLogs/m_paused_coach'), {
        trainerComment: 'Still paused',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_paused',
        updatedAt: serverTimestamp(),
      })
    );

    // Unlinked stranger trainer denied on check-in
    await assertFails(
      updateDoc(doc(tUnlinked.firestore(), 'weeklyCheckIns/ci_shared_comment'), {
        reviewedByTrainer: true,
        trainerComment: 'Stranger comment',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_stranger',
        updatedAt: serverTimestamp(),
      })
    );

    // Active trainer comment on shared weekly check-in succeeds
    await assertSucceeds(
      updateDoc(doc(t1.firestore(), 'weeklyCheckIns/ci_shared_comment'), {
        reviewedByTrainer: true,
        trainerComment: 'Great trend! Keep protein steady.',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );

    // Active trainer CANNOT alter weightKg or client note on weeklyCheckIns
    await assertFails(
      updateDoc(doc(t1.firestore(), 'weeklyCheckIns/ci_shared_comment'), {
        weightKg: 65,
        trainerComment: 'Tampered weight',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('34. Enforces admins/{uid} self-read only (no client writes) and grants narrow admin reads', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'admins/admin_1'), {
        uid: 'admin_1',
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'users/u_target'), {
        uid: 'u_target',
        displayName: 'Target User',
        role: 'client',
        activeMode: 'client',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'trainerLinks/t1_u_target'), {
        trainerId: 't1',
        clientId: 'u_target',
        trainerName: 'Coach',
        clientName: 'Target User',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'ai_scans/scan_admin_1'), {
        userId: 'u_target',
        scanType: 'meal_photo',
        model: 'gemini-4-hydrogen',
        itemCount: 2,
        estimatedCostUsd: 0.001,
        estimatedCostInr: 0.085,
        unmatchedFoods: ['Millet Dosa'],
        createdAt: Timestamp.now(),
      });
    });

    const admin = testEnv.authenticatedContext('admin_1', { email_verified: true });
    const regular = testEnv.authenticatedContext('regular_1', { email_verified: true });

    await assertSucceeds(getDoc(doc(admin.firestore(), 'admins/admin_1')));
    await assertFails(getDoc(doc(regular.firestore(), 'admins/admin_1')));
    await assertFails(setDoc(doc(regular.firestore(), 'admins/regular_1'), { uid: 'regular_1' }));
    await assertFails(setDoc(doc(admin.firestore(), 'admins/another_admin'), { uid: 'another_admin' }));

    // Admin can perform narrow reads on users, trainerLinks, ai_scans
    await assertSucceeds(getDocs(collection(admin.firestore(), 'users')));
    await assertSucceeds(getDocs(collection(admin.firestore(), 'trainerLinks')));
    await assertSucceeds(getDocs(collection(admin.firestore(), 'ai_scans')));
  });

  it('35. Allows admins to verify foods and edit exercises while denying non-admins', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'admins/admin_1'), { uid: 'admin_1' });
      await setDoc(doc(ctx.firestore(), 'foods/sys_idli'), {
        ownerId: 'system',
        name: 'Idli',
        servingLabel: '2 pieces (120 g)',
        servingGrams: 120,
        calories: 156,
        protein: 4.8,
        carbs: 31,
        fat: 0.8,
        verified: false,
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'exercises/ex_squat'), {
        ownerId: 'system',
        name: 'Barbell Squat',
        muscleGroup: 'Legs',
        targetMuscles: ['Quads', 'Glutes'],
        difficulty: 'Intermediate',
        equipment: 'Barbell & Rack',
      });
    });

    const admin = testEnv.authenticatedContext('admin_1', { email_verified: true });
    const regular = testEnv.authenticatedContext('regular_1', { email_verified: true });

    await assertSucceeds(updateDoc(doc(admin.firestore(), 'foods/sys_idli'), { verified: true }));
    await assertSucceeds(
      updateDoc(doc(admin.firestore(), 'exercises/ex_squat'), {
        clipId: 'squat-barbell-v1',
        targetMuscles: ['Quads', 'Glutes', 'Core'],
      })
    );

    await assertFails(updateDoc(doc(regular.firestore(), 'foods/sys_idli'), { verified: false }));
    await assertFails(updateDoc(doc(regular.firestore(), 'exercises/ex_squat'), { clipId: 'tampered' }));
  });

  it('36. Strictly blocks admins from reading private PII, progress photos, weekly check-ins, and chat threads/messages', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'admins/admin_1'), { uid: 'admin_1' });
      await setDoc(doc(ctx.firestore(), 'users/u_secret/private/pii'), {
        uid: 'u_secret',
        email: 'secret@example.com',
        phone: '+919999999999',
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'media/m_secret'), {
        ownerId: 'u_secret',
        trainerId: 't_1',
        sharedWithTrainer: true,
        category: 'checkin_front',
        mimeType: 'image/jpeg',
        dataUrl: 'data:image/jpeg;base64,AAAAAAAAAAAA',
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'weeklyCheckIns/ci_secret'), {
        userId: 'u_secret',
        trainerId: 't_1',
        sharedWithTrainer: true,
        weekNumber: 1,
        weightKg: 70,
        energyLevel: 7,
        mood: 'Steady',
        reviewedByTrainer: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'chatThreads/t_1_u_secret'), {
        trainerId: 't_1',
        clientId: 'u_secret',
        trainerName: 'Coach',
        clientName: 'User',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'chatThreads/t_1_u_secret/messages/msg_secret'), {
        threadId: 't_1_u_secret',
        trainerId: 't_1',
        clientId: 'u_secret',
        senderId: 'u_secret',
        content: 'Private coaching message',
        attachmentType: 'none',
        createdAt: Timestamp.now(),
      });
    });

    const admin = testEnv.authenticatedContext('admin_1', { email_verified: true });

    await assertFails(getDoc(doc(admin.firestore(), 'users/u_secret/private/pii')));
    await assertFails(getDoc(doc(admin.firestore(), 'media/m_secret')));
    await assertFails(getDoc(doc(admin.firestore(), 'weeklyCheckIns/ci_secret')));
    await assertFails(getDoc(doc(admin.firestore(), 'chatThreads/t_1_u_secret')));
    await assertFails(getDoc(doc(admin.firestore(), 'chatThreads/t_1_u_secret/messages/msg_secret')));
  });

  it('37. Allows owner savedMeals list query and trainer list queries for shared mealLogs/workoutSessions/progressLogs/weeklyCheckIns', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'savedMeals/sm_list_1'), {
        userId: 'client_1',
        name: 'Morning Eggs & Oats',
        defaultSlot: 'breakfast',
        items: [{ foodName: 'Oats', servingLabel: '1 bowl', quantity: 1, calories: 250, protein: 10, carbs: 40, fat: 5 }],
        totalCalories: 250,
        totalProtein: 10,
        totalCarbs: 40,
        totalFat: 5,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/ml_shared_list'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        logDate: '2026-12-03',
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
    });

    const client = testEnv.authenticatedContext('client_1', { email_verified: true });
    const trainer = testEnv.authenticatedContext('trainer_1', { email_verified: true });

    await assertSucceeds(getDocs(query(collection(client.firestore(), 'savedMeals'), where('userId', '==', 'client_1'))));
    await assertSucceeds(
      getDocs(query(collection(trainer.firestore(), 'mealLogs'), where('trainerId', '==', 'trainer_1'), where('sharedWithTrainer', '==', true)))
    );
    await assertSucceeds(
      getDocs(query(collection(trainer.firestore(), 'workoutSessions'), where('trainerId', '==', 'trainer_1'), where('sharedWithTrainer', '==', true)))
    );
    await assertSucceeds(
      getDocs(query(collection(trainer.firestore(), 'progressLogs'), where('trainerId', '==', 'trainer_1'), where('sharedWithTrainer', '==', true)))
    );
    await assertSucceeds(
      getDocs(query(collection(trainer.firestore(), 'weeklyCheckIns'), where('trainerId', '==', 'trainer_1'), where('sharedWithTrainer', '==', true)))
    );
  });

  it('38. Validates waterLogs ml fields (amountMl, goalMl, lastAddedMl) and UserProfile.waterGoalMl bounds', async () => {
    const client = testEnv.authenticatedContext('client_water_1', { email_verified: true });
    const other = testEnv.authenticatedContext('other_water_2', { email_verified: true });

    await assertSucceeds(
      setDoc(doc(client.firestore(), 'users/client_water_1'), {
        uid: 'client_water_1',
        displayName: 'Water User',
        role: 'client',
        activeMode: 'client',
        waterGoalMl: 3200,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(getDoc(doc(client.firestore(), 'waterLogs/client_water_1_2026-12-04')));
    await assertFails(getDoc(doc(other.firestore(), 'waterLogs/client_water_1_2026-12-04')));

    await assertSucceeds(
      setDoc(
        doc(client.firestore(), 'waterLogs/client_water_1_2026-12-04'),
        {
          userId: 'client_water_1',
          logDate: '2026-12-04',
          glasses: 1,
          amountMl: 250,
          goalMl: 3200,
          lastAddedMl: 250,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
    );

    await assertSucceeds(
      setDoc(
        doc(client.firestore(), 'waterLogs/client_water_1_2026-12-04'),
        {
          userId: 'client_water_1',
          logDate: '2026-12-04',
          glasses: 2,
          amountMl: 500,
          lastAddedMl: 250,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
    );

    await assertFails(getDoc(doc(other.firestore(), 'waterLogs/client_water_1_2026-12-04')));
    await assertFails(
      updateDoc(doc(client.firestore(), 'waterLogs/client_water_1_2026-12-04'), {
        amountMl: 99999,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(client.firestore(), 'users/client_water_1'), {
        waterGoalMl: 100,
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('39. Validates extended onboarding UserProfile fields and rejects out-of-range metrics', async () => {
    const client = testEnv.authenticatedContext('onb_user_1', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(client.firestore(), 'users/onb_user_1'), {
        uid: 'onb_user_1',
        displayName: 'Ananya',
        role: 'client',
        activeMode: 'client',
        onboardingCompleted: true,
        onboardingSource: 'self_individual',
        goal: 'recomposition',
        progressRate: 'moderate',
        activityLevel: 'moderately_active',
        trainingType: 'strength',
        workoutDurationMin: 55,
        dailyStepsAvg: 8500,
        bodyFatPct: 24,
        birthYear: 1996,
        sex: 'female',
        weightKg: 62,
        heightCm: 164,
        bmr: 1345,
        tdee: 2085,
        calorieTarget: 1980,
        proteinTarget: 124,
        carbsTarget: 224,
        fatTarget: 65,
        fiberTargetG: 28,
        waterGoalMl: 2000,
        calculationVersion: 'calotrix-mifflin-v2',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(client.firestore(), 'users/onb_user_1'), {
        activityLevel: 'hyper_ultra',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(client.firestore(), 'users/onb_user_1'), {
        bodyFatPct: 95,
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('40. Enforces non-PII invitePreviews exact-ID read, blocks list, rejects PII fields, and limits recipient accept', async () => {
    const t1 = testEnv.authenticatedContext('trainer_inv_1', { email_verified: true });
    const c1 = testEnv.authenticatedContext('client_inv_1', { email_verified: true });
    const unauth = testEnv.unauthenticatedContext();

    // Reject PII (contact / clientName) in invitePreviews
    await assertFails(
      setDoc(doc(t1.firestore(), 'invitePreviews/inv_pii'), {
        previewId: 'inv_pii',
        inviteId: 'inv_pii',
        trainerUid: 'trainer_inv_1',
        trainerName: 'Coach Vikram',
        referralCode: 'VIKRAM-FIT',
        forRole: 'client',
        status: 'pending',
        contact: 'secret@client.com',
        updatedAt: serverTimestamp(),
      })
    );

    // Valid non-PII invitePreview create by trainer succeeds
    await assertSucceeds(
      setDoc(doc(t1.firestore(), 'invitePreviews/inv_ok_1'), {
        previewId: 'inv_ok_1',
        inviteId: 'inv_ok_1',
        trainerUid: 'trainer_inv_1',
        trainerName: 'Coach Vikram',
        specialty: 'Strength & Fat Loss',
        referralCode: 'VIKRAM-FIT',
        forRole: 'client',
        expiresAt: '2026-12-30',
        status: 'pending',
        updatedAt: serverTimestamp(),
      })
    );

    // Unauthenticated exact-ID get succeeds, blanket list fails
    await assertSucceeds(getDoc(doc(unauth.firestore(), 'invitePreviews/inv_ok_1')));
    await assertFails(getDocs(collection(unauth.firestore(), 'invitePreviews')));
    await assertFails(getDocs(collection(c1.firestore(), 'invitePreviews')));

    // Client can mark pending -> accepted once, cannot accept twice or alter trainerUid
    await assertSucceeds(
      updateDoc(doc(c1.firestore(), 'invitePreviews/inv_ok_1'), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(c1.firestore(), 'invitePreviews/inv_ok_1'), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('41. Enforces granular per-category sharing flags and optional versionMeta on plans', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        trainerName: 'Coach Vikram',
        clientName: 'Aarav',
        status: 'active',
        shareFood: false,
        shareWorkouts: false,
        shareWeight: false,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'mealLogs/m_flag_test'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        logDate: '2026-12-06',
        mealSlot: 'lunch',
        foodName: 'Paneer Bowl',
        calories: 420,
        protein: 28,
        carbs: 35,
        fat: 16,
        source: 'manual',
        status: 'logged',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'workoutSessions/ws_flag_test'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        title: 'Upper Body',
        sessionDate: '2026-12-06',
        durationSec: 2400,
        totalVolumeKg: 3000,
        exercises: [],
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'progressLogs/pl_flag_test'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        logDate: '2026-12-06',
        weightKg: 70.5,
        createdAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'media/med_flag_test'), {
        ownerId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        category: 'checkin_front',
        mimeType: 'image/jpeg',
        dataUrl: 'data:image/jpeg;base64,AAAAAAAAAAAA',
        createdAt: Timestamp.now(),
      });
    });

    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });

    // Even when doc has sharedWithTrainer: true, disabled per-category flags block trainer get & comment
    await assertFails(getDoc(doc(t1.firestore(), 'mealLogs/m_flag_test')));
    await assertFails(
      updateDoc(doc(t1.firestore(), 'mealLogs/m_flag_test'), {
        trainerComment: 'Blocked food comment',
        trainerCommentAt: serverTimestamp(),
        trainerCommentBy: 'trainer_1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(getDoc(doc(t1.firestore(), 'workoutSessions/ws_flag_test')));
    await assertFails(getDoc(doc(t1.firestore(), 'progressLogs/pl_flag_test')));
    await assertFails(getDoc(doc(t1.firestore(), 'media/med_flag_test')));

    // Client enables shareFood & shareWorkouts -> trainer access immediately succeeds for those scopes only
    await assertSucceeds(
      updateDoc(doc(c1.firestore(), 'trainerLinks/trainer_1_client_1'), {
        shareFood: true,
        shareWorkouts: true,
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(getDoc(doc(t1.firestore(), 'mealLogs/m_flag_test')));
    await assertSucceeds(getDoc(doc(t1.firestore(), 'workoutSessions/ws_flag_test')));
    await assertFails(getDoc(doc(t1.firestore(), 'progressLogs/pl_flag_test')));
    await assertFails(getDoc(doc(t1.firestore(), 'media/med_flag_test')));

    // WorkoutPlan supports valid optional versionMeta and rejects malformed versionMeta
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'workoutPlans/wp_versioned'), {
        ownerId: 'client_1',
        trainerId: 'trainer_1',
        clientId: 'client_1',
        title: 'AI Adapted Week 2',
        weeksCount: 1,
        startDate: '2026-12-07',
        isTemplate: false,
        days: [],
        status: 'active',
        versionMeta: {
          version: 2,
          source: 'ai_coach',
          approvalStatus: 'auto_applied',
          changeSummary: 'Increased compound sets from 3 to 4.',
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(c1.firestore(), 'workoutPlans/wp_bad_version'), {
        ownerId: 'client_1',
        title: 'Bad Version Meta',
        weeksCount: 1,
        isTemplate: false,
        days: [],
        status: 'active',
        versionMeta: {
          version: 0,
          source: 'unknown_source',
          approvalStatus: 'pending',
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('42. Personal AI Assistant Threads & Messages: enforces strict owner-only CRUD, Master Gate, and draft confirmation rules', async () => {
    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });
    const c2 = testEnv.authenticatedContext('client_2', { email_verified: true });
    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });

    // Owner creates thread
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'aiAssistantThreads/thread_1'), {
        userId: 'client_1',
        title: 'What should I eat today?',
        topicFocus: 'nutrition',
        lastMessage: 'Checking protein gap',
        messageCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Other user & trainer cannot read, list, or create thread for client_1
    await assertFails(getDoc(doc(c2.firestore(), 'aiAssistantThreads/thread_1')));
    await assertFails(getDoc(doc(t1.firestore(), 'aiAssistantThreads/thread_1')));
    await assertFails(
      setDoc(doc(c2.firestore(), 'aiAssistantThreads/thread_spoof'), {
        userId: 'client_1',
        title: 'Spoofed thread',
        topicFocus: 'general',
        lastMessage: '',
        messageCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Owner writes valid assistant message with confirmation-gated draft
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'aiAssistantThreads/thread_1/messages/msg_1'), {
        threadId: 'thread_1',
        userId: 'client_1',
        role: 'assistant',
        content: 'Try grilled paneer bhurji for +24g protein.',
        topicFocus: 'nutrition',
        knownFactsUsed: ['Target 140g protein'],
        missingInfoQuestions: [],
        suggestedFollowUps: ['Suggest dinner too'],
        draftStatus: 'pending',
        draft: {
          id: 'draft_1',
          draftType: 'meal_suggestion',
          title: 'Paneer Bhurji',
          summary: 'Adds 24g protein',
          rationale: 'Fills remaining protein',
          requiresConfirmation: true,
          status: 'pending',
          payload: { foodName: 'Paneer Bhurji', calories: 320, protein: 24 },
        },
        createdAt: serverTimestamp(),
      })
    );

    // Draft without requiresConfirmation: true fails
    await assertFails(
      setDoc(doc(c1.firestore(), 'aiAssistantThreads/thread_1/messages/msg_bad_draft'), {
        threadId: 'thread_1',
        userId: 'client_1',
        role: 'assistant',
        content: 'Auto-applying plan',
        draft: {
          id: 'draft_bad',
          draftType: 'meal_suggestion',
          title: 'Bad',
          summary: 'No confirmation',
          rationale: 'Skipped gate',
          requiresConfirmation: false,
          status: 'pending',
          payload: { foodName: 'Oats' },
        },
        createdAt: serverTimestamp(),
      })
    );

    // Non-owner cannot read or write inside client_1's thread
    await assertFails(getDoc(doc(c2.firestore(), 'aiAssistantThreads/thread_1/messages/msg_1')));
    await assertFails(
      setDoc(doc(c2.firestore(), 'aiAssistantThreads/thread_1/messages/msg_intrude'), {
        threadId: 'thread_1',
        userId: 'client_2',
        role: 'user',
        content: 'Hijack',
        createdAt: serverTimestamp(),
      })
    );

    // Owner can update ONLY draft and draftStatus
    await assertSucceeds(
      updateDoc(doc(c1.firestore(), 'aiAssistantThreads/thread_1/messages/msg_1'), {
        draftStatus: 'approved',
        draft: {
          id: 'draft_1',
          draftType: 'meal_suggestion',
          title: 'Paneer Bhurji',
          summary: 'Adds 24g protein',
          rationale: 'Fills remaining protein',
          requiresConfirmation: true,
          status: 'approved',
          payload: { foodName: 'Paneer Bhurji', calories: 320, protein: 24 },
        },
      })
    );
    await assertFails(
      updateDoc(doc(c1.firestore(), 'aiAssistantThreads/thread_1/messages/msg_1'), {
        content: 'Tampered content',
      })
    );

    // Owner can record assistant_chat ai_scans entry
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'ai_scans/scan_assistant_1'), {
        userId: 'client_1',
        scanType: 'assistant_chat',
        model: 'gemini-4-hydrogen',
        itemCount: 1,
        estimatedCostInr: 0.05,
        createdAt: serverTimestamp(),
      })
    );
  });

  it('43. Phase 3 Workout Intelligence: supports validated intelligenceMeta on WorkoutPlan and workout preferences on UserProfile', async () => {
    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'users/client_1'), {
        uid: 'client_1',
        displayName: 'Alex',
        role: 'client',
        activeMode: 'client',
        experienceLevel: 'advanced',
        equipmentProfile: 'home_dumbbells',
        preferredWorkoutDays: ['Mon', 'Tue', 'Thu', 'Fri'],
        musclePriorities: ['Chest', 'Back'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(c1.firestore(), 'users/client_1'), {
        experienceLevel: 'superhuman',
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'workoutPlans/wp_intel_1'), {
        ownerId: 'client_1',
        title: '5-Day Hypertrophy Split',
        weeksCount: 4,
        isTemplate: false,
        days: [],
        status: 'active',
        intelligenceMeta: {
          experienceMode: 'advanced',
          equipmentProfile: 'full_gym',
          periodizationModel: 'Undulating mesocycle',
          deloadRecommended: false,
          musclePriorities: ['Chest', 'Back'],
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      setDoc(doc(c1.firestore(), 'workoutPlans/wp_intel_bad'), {
        ownerId: 'client_1',
        title: 'Invalid Intelligence Plan',
        weeksCount: 4,
        isTemplate: false,
        days: [],
        status: 'active',
        intelligenceMeta: {
          experienceMode: 'invalid_mode',
          equipmentProfile: 'full_gym',
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('44. Phase 7 Weekly Adaptive Coaching: enforces weeklySummaries share gating, immutable planRevisions, and weeklyAdaptationJobs lock validation', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'trainerLinks/trainer_1_client_1'), {
        trainerId: 'trainer_1',
        clientId: 'client_1',
        clientName: 'Client One',
        trainerName: 'Coach One',
        status: 'active',
        shareFood: true,
        shareWorkouts: true,
        shareWeight: true,
        sharePhotos: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const c1 = testEnv.authenticatedContext('client_1', { email_verified: true });
    const c2 = testEnv.authenticatedContext('client_2', { email_verified: true });
    const t1 = testEnv.authenticatedContext('trainer_1', { email_verified: true });

    // Owner can create deterministic weeklySummaries/{userId}_{weekKey}
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'weeklySummaries/client_1_2026-12-06'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        sharedWithTrainer: true,
        weekKey: '2026-12-06',
        periodStart: '2026-11-30',
        periodEnd: '2026-12-06',
        previousPeriodStart: '2026-11-23',
        previousPeriodEnd: '2026-11-29',
        timezone: 'Asia/Kolkata',
        decision: 'nutrition_only',
        approvalStatus: 'pending',
        triggerSource: 'manual',
        headline: 'Protein averaged 102g/day — draft adjustment ready',
        summary: 'Current 7d nutrition logs show 6 reliable days; recommending +15g protein shift.',
        metrics: { currentAvgCalories: 1920 },
        nutritionAdaptation: { recommended: true, targetKcal: 1950 },
        workoutAdaptation: { recommended: false, action: 'continue' },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Linked trainer reads shared summary; stranger fails
    await assertSucceeds(getDoc(doc(t1.firestore(), 'weeklySummaries/client_1_2026-12-06')));
    await assertFails(getDoc(doc(c2.firestore(), 'weeklySummaries/client_1_2026-12-06')));

    // Wrong summaryId pattern fails
    await assertFails(
      setDoc(doc(c1.firestore(), 'weeklySummaries/wrong_doc_id'), {
        userId: 'client_1',
        weekKey: '2026-12-06',
        periodStart: '2026-11-30',
        periodEnd: '2026-12-06',
        previousPeriodStart: '2026-11-23',
        previousPeriodEnd: '2026-11-29',
        timezone: 'Asia/Kolkata',
        decision: 'working',
        approvalStatus: 'no_action_needed',
        triggerSource: 'scheduled',
        headline: 'On track',
        summary: 'Steady progress.',
        metrics: {},
        nutritionAdaptation: {},
        workoutAdaptation: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Immutable planRevisions: create succeeds, update fails
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'planRevisions/rev_1'), {
        userId: 'client_1',
        trainerId: 'trainer_1',
        planType: 'diet',
        planId: 'diet_v2',
        previousPlanId: 'diet_v1',
        weeklySummaryId: 'client_1_2026-12-06',
        version: 2,
        action: 'approved',
        actorId: 'client_1',
        actorRole: 'client',
        summary: 'Approved weekly nutrition update.',
        changes: ['Protein increased to 135g'],
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(c1.firestore(), 'planRevisions/rev_1'), {
        summary: 'Tampered audit log',
      })
    );

    // WeeklyAdaptationJob lock doc requires {userId}_{weekKey} idempotency key
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'weeklyAdaptationJobs/client_1_2026-12-06'), {
        jobId: 'client_1_2026-12-06',
        userId: 'client_1',
        trainerId: 'trainer_1',
        weekKey: '2026-12-06',
        timezone: 'Asia/Kolkata',
        triggerSource: 'scheduled',
        status: 'completed',
        attempts: 1,
        maxAttempts: 3,
        lockOwner: 'scheduler_tick',
        summaryId: 'client_1_2026-12-06',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(getDoc(doc(c2.firestore(), 'weeklyAdaptationJobs/client_1_2026-12-06')));

    // Extended versionMeta supports weekly_adaptive & rejected + ai_scans supports weekly_adaptive
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'workoutPlans/wp_weekly_rejected'), {
        ownerId: 'client_1',
        title: 'Weekly Adaptive Proposal v2',
        weeksCount: 1,
        isTemplate: false,
        days: [],
        status: 'draft',
        versionMeta: {
          version: 2,
          parentPlanId: 'wp_v1',
          source: 'weekly_adaptive',
          approvalStatus: 'rejected',
          rejectedBy: 'client_1',
          rejectionReason: 'Prefer keeping current split.',
          weeklySummaryId: 'client_1_2026-12-06',
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(doc(c1.firestore(), 'ai_scans/scan_weekly_adaptive_1'), {
        userId: 'client_1',
        scanType: 'weekly_adaptive',
        model: 'gemini-4-hydrogen',
        itemCount: 1,
        estimatedCostInr: 0.08,
        createdAt: serverTimestamp(),
      })
    );
  });

  it('46. Phase 8 exercises catalog validates standardized metadata, 14 categories, and enforces anatomy+movement QC gate', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'admins/admin_p8'), { uid: 'admin_p8' });
    });

    const admin = testEnv.authenticatedContext('admin_p8', { email_verified: true });
    const trainer = testEnv.authenticatedContext('trainer_p8', { email_verified: true });

    // Non-admin trainer cannot publish directly to system exercises catalog
    await assertFails(
      setDoc(doc(trainer.firestore(), 'exercises/ex_mobility_flow'), {
        ownerId: 'system',
        name: 'Thoracic Open Book',
        muscleGroup: 'Mobility',
        category: 'Mobility and stretching',
        targetMuscles: ['Upper Back'],
        difficulty: 'Beginner',
        equipment: 'Yoga Mat',
      })
    );

    // Admin CANNOT mark verificationStatus='verified' without anatomyAccurateVerified & movementAccurateVerified
    await assertFails(
      setDoc(doc(admin.firestore(), 'exercises/ex_mobility_flow'), {
        ownerId: 'system',
        name: 'Thoracic Open Book',
        aliases: ['Open Book Stretch'],
        muscleGroup: 'Mobility',
        category: 'Mobility and stretching',
        primaryMuscle: 'Upper Back',
        targetMuscles: ['Upper Back', 'Chest'],
        secondaryMuscles: 'Chest, Obliques',
        secondaryMuscleList: ['Chest', 'Obliques'],
        difficulty: 'Beginner',
        equipment: 'Yoga Mat',
        movementPattern: 'mobility',
        startingPosition: 'Side-lying with top knee stacked at 90 degrees.',
        instructions: ['Rotate upper chest open toward the floor.'],
        breathingGuidance: 'Exhale slowly as you rotate open.',
        commonMistakes: ['Lifting the stacked knee off the floor.'],
        safetyGuidance: 'Stop before sharp lumbar pinching.',
        alternatives: ['ex-worlds-greatest-stretch'],
        maleVideoRef: 'https://example.com/open-book.mp4',
        verificationStatus: 'verified',
        anatomyAccurateVerified: false,
        movementAccurateVerified: true,
      })
    );

    // Admin CAN save pending_review and then verify once both QC checks are true
    await assertSucceeds(
      setDoc(doc(admin.firestore(), 'exercises/ex_mobility_flow'), {
        ownerId: 'system',
        name: 'Thoracic Open Book',
        aliases: ['Open Book Stretch'],
        muscleGroup: 'Mobility',
        category: 'Mobility and stretching',
        primaryMuscle: 'Upper Back',
        targetMuscles: ['Upper Back', 'Chest'],
        secondaryMuscles: 'Chest, Obliques',
        secondaryMuscleList: ['Chest', 'Obliques'],
        difficulty: 'Beginner',
        equipment: 'Yoga Mat',
        movementPattern: 'mobility',
        startingPosition: 'Side-lying with top knee stacked at 90 degrees.',
        instructions: ['Rotate upper chest open toward the floor.'],
        breathingGuidance: 'Exhale slowly as you rotate open.',
        commonMistakes: ['Lifting the stacked knee off the floor.'],
        safetyGuidance: 'Stop before sharp lumbar pinching.',
        alternatives: ['ex-worlds-greatest-stretch'],
        maleVideoRef: 'https://example.com/open-book.mp4',
        verificationStatus: 'verified',
        anatomyAccurateVerified: true,
        movementAccurateVerified: true,
        reviewedBy: 'admin_p8',
        reviewedAt: '2026-12-07T00:00:00Z',
      })
    );
  });

  it('47. Blocks client from self-granting isPro=true or forging payment refs, allowing only bounded 1st-time trial', async () => {
    const client = testEnv.authenticatedContext('client_bill', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(client.firestore(), 'users/client_bill'), {
        uid: 'client_bill',
        displayName: 'Billing Client',
        role: 'client',
        activeMode: 'client',
        isPro: false,
        proPlan: 'free',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Self-granting Pro with razorpay source or paymentRef fails
    await assertFails(
      updateDoc(doc(client.firestore(), 'users/client_bill'), {
        isPro: true,
        proPlan: 'yearly',
        proPlanSource: 'razorpay',
        proPaymentRef: 'pay_forged_123',
      })
    );

    // First-time bounded 7-day trial succeeds
    const sixDaysLater = Timestamp.fromMillis(Date.now() + 6 * 24 * 60 * 60 * 1000);
    await assertSucceeds(
      updateDoc(doc(client.firestore(), 'users/client_bill'), {
        isPro: true,
        proPlan: 'yearly',
        proTrialUsed: true,
        proPlanSource: 'trial',
        proTrialExpiresAt: sixDaysLater,
      })
    );

    // Reusing / extending trial beyond previous grant fails
    const thirtyDaysLater = Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await assertFails(
      updateDoc(doc(client.firestore(), 'users/client_bill'), {
        isPro: true,
        proPlanSource: 'trial',
        proTrialExpiresAt: thirtyDaysLater,
      })
    );
  });

  it('48. Restricts commissionLedger status=Paid strictly to Admins', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'admins/admin_bill'), { role: 'admin' });
    });
    const trainer = testEnv.authenticatedContext('trainer_bill', { email_verified: true });
    const admin = testEnv.authenticatedContext('admin_bill', { email_verified: true });

    // Trainer cannot create Paid commission entry directly
    await assertFails(
      setDoc(doc(trainer.firestore(), 'commissionLedger/comm_bad'), {
        trainerId: 'trainer_bill',
        clientName: 'Rohan',
        plan: 'Monthly ₹399',
        amountInr: 2000,
        commissionInr: 400,
        status: 'Paid',
        createdAt: serverTimestamp(),
      })
    );

    // Trainer can create Active entry
    await assertSucceeds(
      setDoc(doc(trainer.firestore(), 'commissionLedger/comm_ok'), {
        trainerId: 'trainer_bill',
        clientName: 'Rohan',
        plan: 'Monthly ₹399',
        amountInr: 2000,
        commissionInr: 400,
        status: 'Active',
        createdAt: serverTimestamp(),
      })
    );

    // Trainer cannot mark own entry Paid
    await assertFails(
      updateDoc(doc(trainer.firestore(), 'commissionLedger/comm_ok'), {
        status: 'Paid',
      })
    );

    // Admin can mark commissionLedger Paid
    await assertSucceeds(
      updateDoc(doc(admin.firestore(), 'commissionLedger/comm_ok'), {
        status: 'Paid',
      })
    );
  });

  it('49. Accepts Phase 10 ai_scans telemetry fields (latencyMs, status, quotaConsumed, trainerId)', async () => {
    const user = testEnv.authenticatedContext('user_ai_scan', { email_verified: true });
    await assertSucceeds(
      setDoc(doc(user.firestore(), 'ai_scans/scan_p10'), {
        userId: 'user_ai_scan',
        trainerId: 'trainer_99',
        scanType: 'workout_plan',
        model: 'gemini-4-hydrogen',
        itemCount: 4,
        promptTokens: 820,
        outputTokens: 640,
        estimatedCostUsd: 0.0005,
        estimatedCostInr: 0.0425,
        latencyMs: 1180,
        status: 'success',
        quotaConsumed: true,
        createdAt: serverTimestamp(),
      })
    );
  });
});





