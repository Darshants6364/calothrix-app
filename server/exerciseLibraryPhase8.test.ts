import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_EXERCISE_CATEGORIES,
  classifyExerciseEquipmentGroup,
  EXERCISE_LIBRARY_DATA,
  matchesExerciseCategoryFilter,
} from '../src/data/exercises.ts';
import { isSafeExerciseVideoRef, validateExerciseDef } from '../src/shared/contracts/schemas.ts';
import { EXERCISE_CATEGORIES, type ExerciseDef, type WorkoutPlanDay } from '../src/types/calotrix.ts';
import {
  getAvailableExerciseMediaOptions,
  hasVerifiedExerciseDemo,
  isExerciseMediaVerifiedForDisplay,
  resolveExerciseVideoVariant,
} from '../src/utils/exerciseMedia.ts';
import { attach3dExerciseDemosToDays } from '../src/utils/trainerCopilot.ts';
import {
  findCatalogMatchByNameOrId,
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
  searchAndFilterExercises,
} from '../src/utils/workoutIntelligence.ts';

describe('Phase 8 — 3D Exercise Library & Intelligence', () => {
  it('populates all 14 standardized categories with complete metadata across the catalog', () => {
    expect(EXERCISE_CATEGORIES).toHaveLength(14);
    expect(ALL_EXERCISE_CATEGORIES).toEqual([...EXERCISE_CATEGORIES]);
    expect(EXERCISE_LIBRARY_DATA.length).toBeGreaterThanOrEqual(180);

    for (const category of EXERCISE_CATEGORIES) {
      const count = EXERCISE_LIBRARY_DATA.filter((ex) => ex.category === category).length;
      expect(count, `Category "${category}" must contain exercises`).toBeGreaterThan(0);
    }

    for (const ex of EXERCISE_LIBRARY_DATA) {
      expect(ex.name.length).toBeGreaterThan(2);
      expect(ex.category).toBeTruthy();
      expect(ex.primaryMuscle).toBeTruthy();
      expect(Array.isArray(ex.secondaryMuscleList)).toBe(true);
      expect(ex.movementPattern).toBeTruthy();
      expect(ex.startingPosition).toBeTruthy();
      expect(ex.breathingGuidance).toBeTruthy();
      expect(ex.safetyGuidance).toBeTruthy();
      expect(Array.isArray(ex.alternatives)).toBe(true);
      expect(ex.instructions.length).toBeGreaterThan(0);
      expect(ex.commonMistakes.length).toBeGreaterThan(0);
    }
  });

  it('supports alias search, equipment grouping, and legacy category filter compatibility', () => {
    const ohpMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { query: 'OHP' });
    expect(ohpMatches.some((ex) => ex.id === 'ex-ohp-barbell')).toBe(true);

    const rdlMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { query: 'DB RDL' });
    expect(rdlMatches.some((ex) => ex.id === 'ex-rdl')).toBe(true);

    const wgsMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { query: 'WGS' });
    expect(wgsMatches.some((ex) => ex.id === 'ex-worlds-greatest-stretch')).toBe(true);

    const legsFilterMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { category: 'Legs' });
    expect(legsFilterMatches.some((ex) => ex.category === 'Quadriceps')).toBe(true);
    expect(legsFilterMatches.some((ex) => ex.category === 'Hamstrings')).toBe(true);
    expect(legsFilterMatches.some((ex) => ex.category === 'Glutes')).toBe(true);
    expect(legsFilterMatches.some((ex) => ex.category === 'Calves')).toBe(true);

    const armsFilterMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { category: 'Arms' });
    expect(armsFilterMatches.some((ex) => ex.category === 'Biceps')).toBe(true);
    expect(armsFilterMatches.some((ex) => ex.category === 'Triceps')).toBe(true);
    expect(armsFilterMatches.some((ex) => ex.category === 'Forearms')).toBe(true);

    const coreFilterMatches = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, { category: 'Core' });
    expect(coreFilterMatches.every((ex) => ex.category === 'Abs and core')).toBe(true);

    const dumbbellMobility = searchAndFilterExercises(EXERCISE_LIBRARY_DATA, {
      category: 'Mobility and stretching',
      difficulty: 'Beginner',
    });
    expect(dumbbellMobility.length).toBeGreaterThan(0);
    expect(matchesExerciseCategoryFilter(dumbbellMobility[0], 'Mobility and stretching')).toBe(true);

    expect(classifyExerciseEquipmentGroup('Barbell & Flat Bench')).toBe('Barbell');
    expect(classifyExerciseEquipmentGroup('Dumbbells')).toBe('Dumbbell');
    expect(classifyExerciseEquipmentGroup('Bodyweight')).toBe('Bodyweight');
  });

  it('resolves verified 3D videos honestly without fabricating URLs or bypassing QC', () => {
    const bench = EXERCISE_LIBRARY_DATA.find((e) => e.id === 'ex-bench-press')!;
    const incline = EXERCISE_LIBRARY_DATA.find((e) => e.id === 'ex-incline-db')!;
    const ohp = EXERCISE_LIBRARY_DATA.find((e) => e.id === 'ex-ohp-barbell')!;

    expect(hasVerifiedExerciseDemo(bench)).toBe(true);
    expect(hasVerifiedExerciseDemo(incline)).toBe(true);
    expect(hasVerifiedExerciseDemo(ohp)).toBe(false);

    const benchMale = resolveExerciseVideoVariant({
      exercise: bench,
      source: 'calotrix_3d',
      gender: 'male',
      angle: 'default',
    });
    expect(benchMale.status).toBe('ready');
    expect(benchMale.rawUrl).toContain('bench-press.mp4');

    // No fake female or side angle URL fabricated when missing
    const benchFemale = resolveExerciseVideoVariant({
      exercise: bench,
      source: 'calotrix_3d',
      gender: 'female',
      angle: 'default',
    });
    expect(benchFemale.status).toBe('unavailable');
    expect(benchFemale.rawUrl).toBeNull();

    const ohpResolved = resolveExerciseVideoVariant({
      exercise: ohp,
      source: 'calotrix_3d',
      gender: 'male',
      angle: 'default',
    });
    expect(ohpResolved.status).toBe('unavailable');
    expect(ohpResolved.rawUrl).toBeNull();

    // Pending review or rejected exercises are blocked from display even with video refs
    const pendingEx: ExerciseDef = {
      ...ohp,
      maleVideoRef: 'https://cdn.example.com/ohp-male.mp4',
      femaleVideoRef: 'https://cdn.example.com/ohp-female.mp4',
      frontViewRef: 'https://cdn.example.com/ohp-front.mp4',
      verificationStatus: 'pending_review',
      anatomyAccurateVerified: false,
      movementAccurateVerified: false,
    };
    expect(isExerciseMediaVerifiedForDisplay(pendingEx)).toBe(false);
    expect(getAvailableExerciseMediaOptions(pendingEx).hasVerified3d).toBe(false);
    expect(
      resolveExerciseVideoVariant({ exercise: pendingEx, source: 'calotrix_3d' }).status
    ).toBe('unverified');

    const verifiedMultiEx: ExerciseDef = {
      ...pendingEx,
      verificationStatus: 'verified',
      anatomyAccurateVerified: true,
      movementAccurateVerified: true,
    };
    const multiOpts = getAvailableExerciseMediaOptions(verifiedMultiEx);
    expect(multiOpts.hasVerified3d).toBe(true);
    expect(multiOpts.availableGenders).toEqual(['male', 'female']);
    expect(multiOpts.availableAngles).toEqual(['default', 'front']);

    // Contract schema downgrades verified -> pending_review unless both QC checks are true
    const invalidVerified = validateExerciseDef({
      name: 'Test Lift',
      muscleGroup: 'Chest',
      category: 'Chest',
      targetMuscles: ['Mid Chest'],
      difficulty: 'Intermediate',
      equipment: 'Barbell',
      verificationStatus: 'verified',
      anatomyAccurateVerified: true,
      movementAccurateVerified: false,
    });
    expect(invalidVerified.ok).toBe(true);
    if (invalidVerified.ok) {
      expect(invalidVerified.data.verificationStatus).toBe('pending_review');
    }

    // Unsafe URLs are rejected
    expect(isSafeExerciseVideoRef('javascript:alert(1)')).toBe(false);
    expect(isSafeExerciseVideoRef('data:video/mp4;base64,AAAA')).toBe(false);
    expect(isSafeExerciseVideoRef('https://cdn.example.com/clip.mp4')).toBe(true);
    expect(isSafeExerciseVideoRef('storage://users/u1/media/exercise_video/demo.mp4')).toBe(true);
    expect(isSafeExerciseVideoRef('bench-press')).toBe(true);
  });

  it('keeps storage/R2 URLs encapsulated out of UI components and keeps library views lazy', () => {
    const componentsDir = path.resolve(process.cwd(), 'src/components');
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : full.endsWith('.tsx') || full.endsWith('.ts') ? [full] : [];
      });

    for (const filePath of walk(componentsDir)) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toContain('r2.dev');
      expect(content).not.toContain('storage.googleapis.com');
    }

    const workoutViewsContent = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/client/WorkoutViews.tsx'),
      'utf8'
    );
    expect(workoutViewsContent).toContain('preload="metadata"');
    expect(workoutViewsContent).toContain('MuscleActivationMap');
  });

  it('improves smart substitutions and AI alias-to-catalog matching with whySelected rationales', () => {
    const matchedOhp = findCatalogMatchByNameOrId(undefined, 'OHP', EXERCISE_LIBRARY_DATA);
    expect(matchedOhp?.id).toBe('ex-ohp-barbell');

    const bench = EXERCISE_LIBRARY_DATA.find((e) => e.id === 'ex-bench-press')!;
    const dumbbellSubs = findExerciseSubstitutions({
      targetExercise: {
        exerciseId: bench.id,
        name: bench.name,
        muscleGroup: bench.muscleGroup,
        sets: 4,
        reps: '8-10',
        restSec: 90,
      },
      catalog: EXERCISE_LIBRARY_DATA,
      equipmentProfile: 'home_dumbbells',
      experienceMode: 'intermediate',
    });
    expect(dumbbellSubs.length).toBeGreaterThan(0);
    expect(
      dumbbellSubs.every((s) => !s.exercise.equipment.toLowerCase().includes('barbell'))
    ).toBe(true);
    expect(dumbbellSubs.some((s) => s.exercise.id === 'ex-incline-db')).toBe(true);

    const aiDays: WorkoutPlanDay[] = [
      {
        dayIndex: 0,
        label: 'Day 1 · Upper',
        focus: 'Upper push',
        durationMin: 45,
        exercises: [
          {
            name: 'Flat Barbell Bench Press',
            muscleGroup: 'Chest',
            sets: 4,
            reps: '8-10',
            restSec: 90,
          },
          {
            name: 'OHP',
            muscleGroup: 'Shoulders',
            sets: 3,
            reps: '8-10',
            restSec: 90,
          },
        ],
      },
    ];

    const hardened = hardenAndValidateWorkoutPlan({
      days: aiDays,
      experienceMode: 'intermediate',
      equipmentProfile: 'full_gym',
      goal: 'build_muscle',
    });
    expect(hardened.days[0].exercises[0].exerciseId).toBe('ex-bench-press');
    expect(hardened.days[0].exercises[0].whySelected).toBeTruthy();
    expect(hardened.days[0].exercises[1].exerciseId).toBe('ex-ohp-barbell');
    expect(hardened.days[0].exercises[1].category).toBe('Shoulders');

    const attached = attach3dExerciseDemosToDays(aiDays);
    expect(attached.unmatchedExercises).toEqual([]);
    expect(attached.days[0].exercises[0].exerciseId).toBe('ex-bench-press');
    expect(attached.days[0].exercises[0].videoSource).toBe('calotrix_3d');
    expect(attached.days[0].exercises[1].category).toBe('Shoulders');
  });
});
