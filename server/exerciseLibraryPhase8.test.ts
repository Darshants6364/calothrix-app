import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_EXERCISE_CATEGORIES,
  classifyExerciseEquipmentGroup,
  EXERCISE_LIBRARY_DATA,
  matchesExerciseCategoryFilter,
} from '../src/data/exercises.ts';
import {
  isSafeExerciseVideoRef,
  validateExerciseDef,
  validateWorkoutPlan,
  validateWorkoutSession,
} from '../src/shared/contracts/schemas.ts';
import { EXERCISE_CATEGORIES, type WorkoutPlanDay } from '../src/types/calotrix.ts';
import { enrichWorkoutPlanDays } from '../src/utils/trainerCopilot.ts';
import {
  findCatalogMatchByNameOrId,
  findExerciseSubstitutions,
  hardenAndValidateWorkoutPlan,
  searchAndFilterExercises,
} from '../src/utils/workoutIntelligence.ts';

describe('Phase 8 — Exercise Library, V1 Simplification & Intelligence', () => {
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

  it('removes V2 workout video features and enforces V1 workout contracts and RLS separation', () => {
    expect(fs.existsSync(path.resolve(process.cwd(), 'src/utils/exerciseMedia.ts'))).toBe(false);

    const workoutViews = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/client/WorkoutViews.tsx'),
      'utf8'
    );
    expect(workoutViews).not.toContain('ExerciseVideoPanel');
    expect(workoutViews).not.toContain('exerciseMedia');
    expect(workoutViews).not.toContain('preload="metadata"');
    expect(workoutViews).toContain('MuscleActivationMap');

    const trainerBuilders = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/trainer/TrainerBuilders.tsx'),
      'utf8'
    );
    expect(trainerBuilders).not.toContain('uploadExerciseVideoFile');
    expect(trainerBuilders).not.toContain('exerciseMedia');

    const storageService = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/storageService.ts'),
      'utf8'
    );
    expect(storageService).not.toContain('uploadExerciseVideoFile');
    expect(storageService).not.toContain("'exercise_video'");

    const validatedPlan = validateWorkoutPlan({
      title: 'V1 Push Pull',
      days: [
        {
          dayIndex: 0,
          label: 'Push',
          focus: 'Chest & Triceps',
          durationMin: 45,
          exercises: [
            {
              name: 'Dumbbell Bench Press',
              muscleGroup: 'Chest',
              sets: 3,
              reps: '10-12',
              targetWeightKg: 12,
              restSec: 90,
              videoUrl: 'https://cdn.example.com/bench.mp4',
              videoSource: 'calotrix_3d',
              preferredPresenter: 'male',
            },
          ],
        },
      ],
    });
    expect(validatedPlan.ok).toBe(true);
    if (validatedPlan.ok) {
      const ex = validatedPlan.data.days[0].exercises[0] as unknown as Record<string, unknown>;
      expect(ex.targetWeightKg).toBe(12);
      expect(ex.videoUrl).toBeUndefined();
      expect(ex.videoSource).toBeUndefined();
      expect(ex.preferredPresenter).toBeUndefined();
    }

    const validatedSession = validateWorkoutSession({
      userId: 'client_1',
      title: 'Push',
      sessionDate: '2026-12-10',
      durationSec: 2100,
      exercises: [
        {
          name: 'Dumbbell Bench Press',
          muscleGroup: 'Chest',
          sets: [
            {
              setNumber: 1,
              weightKg: 10,
              reps: 12,
              targetReps: '12',
              targetWeightKg: 10,
              completed: true,
            },
          ],
        },
      ],
    });
    expect(validatedSession.ok).toBe(true);
    if (validatedSession.ok) {
      expect(validatedSession.data.exercises[0].sets[0].targetReps).toBe('12');
      expect(validatedSession.data.exercises[0].sets[0].targetWeightKg).toBe(10);
    }

    const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');
    expect(schemaSql).toContain('create policy "workout_plans_select" on public.workout_plans');
    expect(schemaSql).toContain('or client_id = auth.uid()::text');
    expect(schemaSql).toContain("coalesce(trainer_id, '') = ''");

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

    expect(isSafeExerciseVideoRef('javascript:alert(1)')).toBe(false);
    expect(isSafeExerciseVideoRef('https://cdn.example.com/clip.mp4')).toBe(true);
  });

  it('keeps storage/R2 URLs encapsulated out of UI components', () => {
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

    const enriched = enrichWorkoutPlanDays(aiDays);
    expect(enriched.unmatchedExercises).toEqual([]);
    expect(enriched.days[0].exercises[0].exerciseId).toBe('ex-bench-press');
    expect(enriched.days[0].exercises[0]).not.toHaveProperty('videoSource');
    expect(enriched.days[0].exercises[1].category).toBe('Shoulders');
  });
});
