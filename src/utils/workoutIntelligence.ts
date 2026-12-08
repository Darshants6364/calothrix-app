import {
  classifyExerciseEquipmentGroup,
  EXERCISE_LIBRARY_DATA,
  matchesExerciseCategoryFilter,
} from '../data/exercises.ts';
import type {
  DeloadRecommendation,
  EquipmentProfile,
  ExerciseDef,
  ExerciseDifficulty,
  ExercisePrRecord,
  ExerciseProgressionRecommendation,
  ExerciseSubstitutionCandidate,
  FitnessGoal,
  MovementPattern,
  PlanExercise,
  PlateauAlert,
  RecoveryFeedbackInput,
  WeeklyCheckIn,
  WeeklyVolumeTrendPoint,
  WorkoutExperienceLevel,
  WorkoutPlanDay,
  WorkoutPlanQualityReport,
  WorkoutProgressionAnalysis,
  WorkoutQualityCheckItem,
  WorkoutSession,
} from '../types/calotrix.ts';

export type EquipmentTag =
  | 'barbell'
  | 'dumbbell'
  | 'cable'
  | 'machine'
  | 'kettlebell'
  | 'band'
  | 'bodyweight'
  | 'bench'
  | 'pullup_bar'
  | 'cardio';

export type JointStressTag =
  | 'shoulder'
  | 'knee'
  | 'lower_back'
  | 'wrist'
  | 'elbow'
  | 'hip'
  | 'ankle';

export interface ExperienceProgrammingProfile {
  mode: WorkoutExperienceLevel;
  label: string;
  summary: string;
  setsPerExerciseRange: [number, number];
  weeklySetsPerMuscleRange: [number, number];
  maxExercisesPerDay: number;
  repRangeDefault: string;
  restSecRange: [number, number];
  rpeRange: [number, number];
  rirRange: [number, number];
  allowAdvancedExercises: boolean;
  periodizationModel: string;
  recoveryGuidance: string;
  progressionStrategy: string;
}

export const EXPERIENCE_PROGRAMMING_PROFILES: Record<
  WorkoutExperienceLevel,
  ExperienceProgrammingProfile
> = {
  beginner: {
    mode: 'beginner',
    label: 'Beginner',
    summary: 'Simple movement patterns, introductory volume, clear cues, and gradual progression.',
    setsPerExerciseRange: [2, 3],
    weeklySetsPerMuscleRange: [6, 12],
    maxExercisesPerDay: 5,
    repRangeDefault: '10-12',
    restSecRange: [60, 120],
    rpeRange: [6.5, 7.5],
    rirRange: [2, 4],
    allowAdvancedExercises: false,
    periodizationModel: 'Linear technique & rep progression (add 1–2 reps, then 2.5 kg)',
    recoveryGuidance: 'Include 48h recovery between hard sessions; prioritize clean tempo and form.',
    progressionStrategy: 'Master full range of motion cleanly before adding weight.',
  },
  intermediate: {
    mode: 'intermediate',
    label: 'Intermediate',
    summary: 'Structured splits, double-progression overload, targeted variations, and volume tracking.',
    setsPerExerciseRange: [3, 4],
    weeklySetsPerMuscleRange: [10, 18],
    maxExercisesPerDay: 7,
    repRangeDefault: '8-12',
    restSecRange: [60, 150],
    rpeRange: [7.5, 8.5],
    rirRange: [1, 3],
    allowAdvancedExercises: true,
    periodizationModel: 'Double progression + Upper/Lower or Push/Pull/Legs accumulation',
    recoveryGuidance: 'Rotate heavy compounds and isolation work; monitor fatigue across high-volume weeks.',
    progressionStrategy: 'Hit top of rep range across all sets at <= RPE 8.5, then add 2.5 kg.',
  },
  advanced: {
    mode: 'advanced',
    label: 'Advanced',
    summary: 'Periodized splits, RPE/RIR autoregulation, precision volume management, and planned deloads.',
    setsPerExerciseRange: [3, 5],
    weeklySetsPerMuscleRange: [12, 22],
    maxExercisesPerDay: 8,
    repRangeDefault: '6-10',
    restSecRange: [75, 180],
    rpeRange: [8, 9.5],
    rirRange: [0, 2],
    allowAdvancedExercises: true,
    periodizationModel: 'Undulating / wave-loaded mesocycle (Heavy strength + Hypertrophy + Deload)',
    recoveryGuidance: 'Respect 48–72h spacing on heavy axial lifts; deload every 4–6 weeks when fatigue accumulates.',
    progressionStrategy: 'Autoregulate load by target RPE/RIR; cycle variations when plateaus exceed 3 exposures.',
  },
  custom: {
    mode: 'custom',
    label: 'Custom',
    summary: 'User-defined split, days, exercises, sets/reps/rest, and muscle priorities with AI assist.',
    setsPerExerciseRange: [2, 5],
    weeklySetsPerMuscleRange: [6, 22],
    maxExercisesPerDay: 10,
    repRangeDefault: '8-12',
    restSecRange: [45, 180],
    rpeRange: [7, 9],
    rirRange: [1, 3],
    allowAdvancedExercises: true,
    periodizationModel: 'Custom user-configured progression',
    recoveryGuidance: 'Balance high-priority muscles with adequate weekly recovery spacing.',
    progressionStrategy: 'Progress per your custom set/rep/RPE rules on each exercise.',
  },
};

export const EQUIPMENT_PROFILE_LABELS: Record<EquipmentProfile, string> = {
  full_gym: 'Full Gym',
  home_dumbbells: 'Home Dumbbells',
  home_bodyweight: 'Home Bodyweight',
  mixed_equipment: 'Mixed Equipment',
};

export function normalizeExperienceMode(
  raw?: string | null,
  activityLevel?: string | null
): WorkoutExperienceLevel {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'beginner') return 'beginner';
  if (clean === 'intermediate') return 'intermediate';
  if (clean === 'advanced') return 'advanced';
  if (clean === 'custom') return 'custom';
  if (activityLevel === 'sedentary' || activityLevel === 'lightly_active') return 'beginner';
  return 'intermediate';
}

export function experienceModeToDisplayLabel(mode: WorkoutExperienceLevel): string {
  switch (mode) {
    case 'beginner':
      return 'Beginner';
    case 'advanced':
      return 'Advanced';
    case 'custom':
      return 'Custom';
    default:
      return 'Intermediate';
  }
}

export function normalizeEquipmentProfile(
  raw?: string | null,
  trainingPlace?: string | null
): EquipmentProfile {
  const direct = String(raw || '').trim().toLowerCase();
  if (
    direct === 'full_gym' ||
    direct === 'home_dumbbells' ||
    direct === 'home_bodyweight' ||
    direct === 'mixed_equipment'
  ) {
    return direct;
  }
  const place = String(trainingPlace || '').trim().toLowerCase();
  if (!place) return 'full_gym';
  if (
    place.includes('bodyweight') ||
    place.includes('calisthenics') ||
    place.includes('no equipment') ||
    place.includes('mat')
  ) {
    return 'home_bodyweight';
  }
  if (place.includes('dumbbell') || place.includes('home gym')) {
    return 'home_dumbbells';
  }
  if (place.includes('mixed') || place.includes('home') || place.includes('band') || place.includes('kettlebell')) {
    return 'mixed_equipment';
  }
  return 'full_gym';
}

export interface ExerciseIntelligenceInfo {
  movementPattern: MovementPattern;
  equipmentTags: EquipmentTag[];
  jointStressTags: JointStressTag[];
  isCompound: boolean;
  isAxialLoading: boolean;
}

export function classifyExerciseEquipmentTags(equipmentText: string): EquipmentTag[] {
  const eq = equipmentText.toLowerCase();
  const tags = new Set<EquipmentTag>();
  if (eq.includes('bodyweight') || eq.includes('floor') || eq.includes('mat') || eq.includes('wall')) {
    tags.add('bodyweight');
  }
  if (eq.includes('dumbbell') || eq.includes('dumbbells')) tags.add('dumbbell');
  if (
    eq.includes('barbell') ||
    eq.includes('ez-bar') ||
    eq.includes('landmine') ||
    eq.includes('trap bar')
  ) {
    tags.add('barbell');
  }
  if (eq.includes('cable')) tags.add('cable');
  if (
    eq.includes('machine') ||
    eq.includes('smith') ||
    eq.includes('pec deck') ||
    eq.includes('pulldown') ||
    eq.includes('leg press') ||
    eq.includes('t-bar') ||
    eq.includes('captain')
  ) {
    tags.add('machine');
  }
  if (eq.includes('kettlebell')) tags.add('kettlebell');
  if (eq.includes('band') || eq.includes('trx')) tags.add('band');
  if (eq.includes('bench') || eq.includes('hyperextension')) tags.add('bench');
  if (eq.includes('pull-up') || eq.includes('dip')) tags.add('pullup_bar');
  if (
    eq.includes('treadmill') ||
    eq.includes('bike') ||
    eq.includes('rowing') ||
    eq.includes('stair') ||
    eq.includes('elliptical') ||
    eq.includes('jump rope') ||
    eq.includes('sled') ||
    eq.includes('battle ropes')
  ) {
    tags.add('cardio');
  }
  if (tags.size === 0) tags.add('machine');
  return Array.from(tags);
}

export function inferMovementPattern(
  ex: Pick<ExerciseDef, 'name' | 'muscleGroup' | 'targetMuscles' | 'category' | 'movementPattern'>
): MovementPattern {
  if (ex.movementPattern) return ex.movementPattern;
  const name = ex.name.toLowerCase();
  const mg = ex.muscleGroup.toLowerCase();
  const cat = (ex.category || '').toLowerCase();

  if (cat === 'mobility and stretching' || mg === 'mobility') return 'mobility';
  if (cat === 'full body' || mg === 'full body') return 'full_body';
  if (mg === 'cardio' || cat === 'cardio' || name.includes('interval') || name.includes('burpee') || name.includes('sled') || name.includes('bike') || name.includes('run') || name.includes('walk') || name.includes('rowing') || name.includes('stair') || name.includes('rope')) {
    return 'conditioning';
  }
  if (name.includes('carry') || name.includes("farmer") || name.includes('suitcase')) {
    return 'carry';
  }
  if (mg === 'core' || name.includes('plank') || name.includes('crunch') || name.includes('raise') && mg === 'core' || name.includes('pallof') || name.includes('ab wheel') || name.includes('dead bug') || name.includes('bird-dog') || name.includes('hollow') || name.includes('v-up') || name.includes('dragon flag') || name.includes('russian twist') || name.includes('woodchopper') || name.includes('flutter') || name.includes('mountain climber')) {
    return 'core';
  }
  if (mg === 'arms' || name.includes('curl') || name.includes('pushdown') || name.includes('skullcrusher') || name.includes('triceps') || name.includes('kickback') || name.includes('jm press') || name.includes('wrist')) {
    return 'isolation_arm';
  }
  if (mg === 'chest') {
    return 'horizontal_push';
  }
  if (mg === 'shoulders') {
    if (name.includes('press') || name.includes('handstand') || name.includes('pike')) {
      return 'vertical_push';
    }
    return 'vertical_push';
  }
  if (mg === 'back') {
    if (name.includes('pulldown') || name.includes('pull-up') || name.includes('chin-up') || name.includes('pullover') || name.includes('dead hang')) {
      return 'vertical_pull';
    }
    if (name.includes('deadlift') || name.includes('rack pull') || name.includes('hyperextension') || name.includes('superman')) {
      return 'hinge';
    }
    return 'horizontal_pull';
  }
  if (mg === 'legs') {
    if (name.includes('lunge') || name.includes('split squat') || name.includes('step-up')) {
      return 'lunge';
    }
    if (
      name.includes('rdl') ||
      name.includes('romanian') ||
      name.includes('deadlift') ||
      name.includes('hip thrust') ||
      name.includes('glute bridge') ||
      name.includes('good morning') ||
      name.includes('kettlebell swing')
    ) {
      return 'hinge';
    }
    if (
      name.includes('squat') ||
      name.includes('leg press') ||
      name.includes('box jump')
    ) {
      return 'squat';
    }
    return 'isolation_leg';
  }
  return 'core';
}

export function classifyExerciseIntelligence(ex: ExerciseDef): ExerciseIntelligenceInfo {
  const movementPattern = inferMovementPattern(ex);
  const equipmentTags = classifyExerciseEquipmentTags(ex.equipment || '');
  const name = ex.name.toLowerCase();
  const jointStressTags: JointStressTag[] = [];

  if (
    movementPattern === 'horizontal_push' ||
    movementPattern === 'vertical_push' ||
    name.includes('dip') ||
    name.includes('upright row') ||
    name.includes('fly') ||
    name.includes('pull-up')
  ) {
    jointStressTags.push('shoulder');
  }
  if (
    movementPattern === 'squat' ||
    movementPattern === 'lunge' ||
    name.includes('leg extension') ||
    name.includes('box jump') ||
    name.includes('jump squat') ||
    name.includes('stair') ||
    name.includes('run')
  ) {
    jointStressTags.push('knee');
  }
  if (
    name.includes('deadlift') ||
    name.includes('barbell back squat') ||
    name.includes('front squat') ||
    name.includes('bent-over barbell row') ||
    name.includes('pendlay') ||
    name.includes('good morning') ||
    name.includes('hyperextension') ||
    name.includes('rdl')
  ) {
    jointStressTags.push('lower_back');
  }
  if (
    name.includes('push-up') ||
    name.includes('bench press') ||
    name.includes('wrist') ||
    name.includes('skullcrusher') ||
    name.includes('barbell curl') ||
    name.includes('handstand')
  ) {
    jointStressTags.push('wrist');
  }
  if (
    name.includes('skullcrusher') ||
    name.includes('triceps') ||
    name.includes('jm press') ||
    name.includes('dip') ||
    name.includes('chin-up') ||
    name.includes('pull-up')
  ) {
    jointStressTags.push('elbow');
  }
  if (movementPattern === 'squat' || movementPattern === 'hinge' || movementPattern === 'lunge') {
    jointStressTags.push('hip');
  }
  if (name.includes('calf') || name.includes('jump') || name.includes('run') || name.includes('lunge')) {
    jointStressTags.push('ankle');
  }

  const isCompound =
    movementPattern === 'horizontal_push' ||
    movementPattern === 'vertical_push' ||
    movementPattern === 'horizontal_pull' ||
    movementPattern === 'vertical_pull' ||
    movementPattern === 'squat' ||
    movementPattern === 'hinge' ||
    movementPattern === 'lunge';

  const isAxialLoading =
    name.includes('deadlift') ||
    name.includes('barbell back squat') ||
    name.includes('front squat') ||
    name.includes('good morning') ||
    name.includes('bent-over barbell row') ||
    name.includes('pendlay') ||
    name.includes('rack pull') ||
    name.includes('standing barbell overhead');

  return {
    movementPattern,
    equipmentTags,
    jointStressTags,
    isCompound,
    isAxialLoading,
  };
}

export function isExerciseCompatibleWithEquipment(
  ex: ExerciseDef,
  equipmentProfile: EquipmentProfile,
  availableEquipment?: string[]
): boolean {
  const tags = classifyExerciseEquipmentTags(ex.equipment || '');
  const eqLower = (ex.equipment || '').toLowerCase();

  if (availableEquipment && availableEquipment.length > 0) {
    const allowedSet = new Set(availableEquipment.map((item) => item.toLowerCase().trim()));
    if (allowedSet.has('bodyweight') && tags.includes('bodyweight')) return true;
    const matchesCustom = tags.some((tag) => {
      if (tag === 'bench') return allowedSet.has('bench') || allowedSet.has('dumbbell') || allowedSet.has('full_gym');
      if (tag === 'barbell' && eqLower.includes('ez-bar') && allowedSet.has('ez_bar')) return true;
      return allowedSet.has(tag);
    });
    if (matchesCustom) return true;
    if (equipmentProfile === 'full_gym') return true;
  }

  switch (equipmentProfile) {
    case 'full_gym':
      return true;
    case 'home_bodyweight': {
      if (eqLower.includes('bodyweight')) return true;
      if (eqLower === 'yoga mat' || eqLower === 'floor / partner' || eqLower === 'step / bodyweight') {
        return true;
      }
      if (eqLower.includes('bodyweight /') && !eqLower.includes('machine')) {
        return true;
      }
      return false;
    }
    case 'home_dumbbells': {
      if (tags.includes('machine') || tags.includes('cable') || tags.includes('barbell')) {
        // Allow bodyweight & dumbbell options even if equipment string mentions alternatives like "Dumbbell / Cable"
        if (eqLower.includes('dumbbell') && !eqLower.includes('barbell')) return true;
        return false;
      }
      return (
        tags.includes('dumbbell') ||
        tags.includes('bodyweight') ||
        tags.includes('bench') ||
        eqLower.includes('yoga mat') ||
        eqLower.includes('jump rope')
      );
    }
    case 'mixed_equipment': {
      if (tags.includes('machine')) return false;
      return (
        tags.includes('dumbbell') ||
        tags.includes('bodyweight') ||
        tags.includes('kettlebell') ||
        tags.includes('band') ||
        tags.includes('pullup_bar') ||
        tags.includes('bench') ||
        eqLower.includes('jump rope') ||
        eqLower.includes('yoga mat')
      );
    }
    default:
      return true;
  }
}

export function extractInjuryRestrictions(injuriesText?: string | null): JointStressTag[] {
  const txt = String(injuriesText || '').trim().toLowerCase();
  if (!txt || txt === 'none' || txt === 'none specified') return [];
  const restricted = new Set<JointStressTag>();
  if (txt.includes('shoulder') || txt.includes('rotator') || txt.includes('impingement') || txt.includes('ac joint')) {
    restricted.add('shoulder');
  }
  if (txt.includes('knee') || txt.includes('acl') || txt.includes('meniscus') || txt.includes('patella')) {
    restricted.add('knee');
  }
  if (txt.includes('back') || txt.includes('spine') || txt.includes('lumbar') || txt.includes('disc') || txt.includes('sciatica')) {
    restricted.add('lower_back');
  }
  if (txt.includes('wrist') || txt.includes('carpal')) restricted.add('wrist');
  if (txt.includes('elbow') || txt.includes('tendon')) restricted.add('elbow');
  if (txt.includes('hip') || txt.includes('groin')) restricted.add('hip');
  if (txt.includes('ankle') || txt.includes('achilles')) restricted.add('ankle');
  return Array.from(restricted);
}

export function isExerciseSafeForInjuries(ex: ExerciseDef, injuriesText?: string | null): boolean {
  const restrictedJoints = extractInjuryRestrictions(injuriesText);
  if (restrictedJoints.length === 0) return true;
  const info = classifyExerciseIntelligence(ex);
  const name = ex.name.toLowerCase();

  for (const joint of restrictedJoints) {
    if (!info.jointStressTags.includes(joint)) continue;
    // Allow low-stress or rehab-friendly exercises for those joints
    if (joint === 'shoulder' && (name.includes('face pull') || name.includes('external shoulder') || name.includes('band pull-apart') || name.includes('lateral raise'))) {
      continue;
    }
    if (joint === 'lower_back' && (name.includes('bird-dog') || name.includes('glute bridge') || name.includes('dead bug') || name.includes('chest-supported'))) {
      continue;
    }
    if (joint === 'knee' && (name.includes('rdl') || name.includes('glute bridge') || name.includes('hip thrust') || name.includes('hamstring leg curl'))) {
      continue;
    }
    return false;
  }
  return true;
}

export function findCatalogMatchByNameOrId(
  exerciseId?: string,
  name?: string,
  catalog: ExerciseDef[] = EXERCISE_LIBRARY_DATA
): ExerciseDef | null {
  if (exerciseId) {
    const byId = catalog.find((item) => item.id === exerciseId);
    if (byId) return byId;
  }
  const clean = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const exact = catalog.find((item) => {
    const itemNorm = item.name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (itemNorm === clean) return true;
    return (item.aliases || []).some(
      (al) =>
        al
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() === clean
    );
  });
  if (exact) return exact;
  const tokens = clean.split(' ').filter((t) => t.length > 2);
  if (tokens.length === 0) return null;
  let best: { ex: ExerciseDef; score: number } | null = null;
  for (const item of catalog) {
    const allNames = [item.name, ...(item.aliases || [])];
    for (const candidateName of allNames) {
      const itemTokens = candidateName
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ');
      const hits = tokens.filter((t) =>
        itemTokens.some((it) => it.includes(t) || t.includes(it))
      ).length;
      const score = hits / Math.max(tokens.length, itemTokens.length);
      if (score >= 0.45 && (!best || score > best.score)) {
        best = { ex: item, score };
      }
    }
  }
  return best?.ex || null;
}

export interface ExerciseLibraryFilterOptions {
  query?: string;
  category?: string;
  targetMuscle?: string;
  difficulty?: 'All' | ExerciseDifficulty;
  equipmentGroup?: string;
  verifiedOnly?: boolean;
}

export function searchAndFilterExercises(
  catalog: ExerciseDef[],
  filters: ExerciseLibraryFilterOptions
): ExerciseDef[] {
  const q = (filters.query || '').trim().toLowerCase();
  return catalog.filter((ex) => {
    if (filters.category && filters.category !== 'All' && !matchesExerciseCategoryFilter(ex, filters.category)) {
      return false;
    }
    if (
      filters.targetMuscle &&
      filters.targetMuscle !== 'All' &&
      !ex.targetMuscles.includes(filters.targetMuscle) &&
      ex.primaryMuscle !== filters.targetMuscle
    ) {
      return false;
    }
    if (filters.difficulty && filters.difficulty !== 'All' && ex.difficulty !== filters.difficulty) {
      return false;
    }
    if (
      filters.equipmentGroup &&
      filters.equipmentGroup !== 'All' &&
      classifyExerciseEquipmentGroup(ex.equipment) !== filters.equipmentGroup &&
      !ex.equipment.toLowerCase().includes(filters.equipmentGroup.toLowerCase())
    ) {
      return false;
    }
    if (filters.verifiedOnly && !(ex.clipId || ex.maleVideoRef || ex.femaleVideoRef)) {
      return false;
    }
    if (!q) return true;
    return (
      ex.name.toLowerCase().includes(q) ||
      (ex.aliases || []).some((al) => al.toLowerCase().includes(q)) ||
      (ex.category || '').toLowerCase().includes(q) ||
      ex.muscleGroup.toLowerCase().includes(q) ||
      (ex.primaryMuscle || '').toLowerCase().includes(q) ||
      ex.equipment.toLowerCase().includes(q) ||
      (ex.movementPattern || '').toLowerCase().replace(/_/g, ' ').includes(q) ||
      ex.targetMuscles.some((t) => t.toLowerCase().includes(q)) ||
      (ex.secondaryMuscleList || []).some((s) => s.toLowerCase().includes(q))
    );
  });
}

export function findExerciseSubstitutions(params: {
  targetExercise: Pick<PlanExercise, 'exerciseId' | 'name' | 'muscleGroup' | 'sets' | 'reps' | 'restSec'>;
  catalog?: ExerciseDef[];
  equipmentProfile?: EquipmentProfile;
  availableEquipment?: string[];
  experienceMode?: WorkoutExperienceLevel;
  injuries?: string;
  excludeNames?: string[];
  limit?: number;
}): ExerciseSubstitutionCandidate[] {
  const catalog = params.catalog?.length ? params.catalog : EXERCISE_LIBRARY_DATA;
  const equipmentProfile = params.equipmentProfile || 'full_gym';
  const mode = params.experienceMode || 'intermediate';
  const progProfile = EXPERIENCE_PROGRAMMING_PROFILES[mode];
  const excludeSet = new Set(
    [params.targetExercise.name, ...(params.excludeNames || [])]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  const sourceEx =
    findCatalogMatchByNameOrId(params.targetExercise.exerciseId, params.targetExercise.name, catalog) ||
    ({
      id: params.targetExercise.exerciseId || 'custom',
      name: params.targetExercise.name,
      muscleGroup: params.targetExercise.muscleGroup || 'Chest',
      targetMuscles: [params.targetExercise.muscleGroup || 'Chest'],
      difficulty: 'Intermediate' as ExerciseDifficulty,
      secondaryMuscles: '',
      equipment: 'Full Gym',
      instructions: [],
      commonMistakes: [],
    } satisfies ExerciseDef);

  const sourceInfo = classifyExerciseIntelligence(sourceEx);
  const sourceTargets = new Set(sourceEx.targetMuscles.map((m) => m.toLowerCase()));
  const curatedAltIds = new Set(sourceEx.alternatives || []);

  const scored: ExerciseSubstitutionCandidate[] = [];
  for (const candidate of catalog) {
    if (excludeSet.has(candidate.name.toLowerCase())) continue;
    if (candidate.id === sourceEx.id) continue;

    if (!isExerciseCompatibleWithEquipment(candidate, equipmentProfile, params.availableEquipment)) {
      continue;
    }
    if (!isExerciseSafeForInjuries(candidate, params.injuries)) {
      continue;
    }
    if (!progProfile.allowAdvancedExercises && candidate.difficulty === 'Advanced') {
      continue;
    }

    const candInfo = classifyExerciseIntelligence(candidate);
    let score = 0;

    if (curatedAltIds.has(candidate.id)) {
      score += 24;
    }
    if (candidate.category && sourceEx.category && candidate.category === sourceEx.category) {
      score += 25;
    }
    if (candidate.muscleGroup.toLowerCase() === sourceEx.muscleGroup.toLowerCase()) {
      score += 35;
    }
    if (candInfo.movementPattern === sourceInfo.movementPattern) {
      score += 35;
    }
    const candTargets = candidate.targetMuscles.map((m) => m.toLowerCase());
    const overlappingTargets = candTargets.filter((t) => sourceTargets.has(t));
    score += overlappingTargets.length * 14;

    if (candidate.difficulty === sourceEx.difficulty) {
      score += 8;
    } else if (mode === 'beginner' && candidate.difficulty === 'Beginner') {
      score += 10;
    }

    if (score < 40) continue;

    const stimulusMatchLabel =
      candInfo.movementPattern === sourceInfo.movementPattern && overlappingTargets.length > 0
        ? 'Direct pattern & muscle match'
        : overlappingTargets.length > 0
          ? `Targets ${overlappingTargets[0]}`
          : `${candidate.category || candidate.muscleGroup} alternative`;

    const reasons: string[] = [];
    if (candInfo.movementPattern === sourceInfo.movementPattern) {
      reasons.push(`preserves ${sourceInfo.movementPattern.replace(/_/g, ' ')} stimulus`);
    }
    if (overlappingTargets.length > 0) {
      reasons.push(`loads ${candidate.targetMuscles.slice(0, 2).join(' & ')}`);
    }
    reasons.push(`uses ${candidate.equipment}`);

    const [minSets, maxSets] = progProfile.setsPerExerciseRange;
    const suggestedSets = Math.max(minSets, Math.min(maxSets, params.targetExercise.sets || 3));
    const suggestedReps = params.targetExercise.reps || progProfile.repRangeDefault;
    const [minRest, maxRest] = progProfile.restSecRange;
    const suggestedRestSec = Math.max(minRest, Math.min(maxRest, params.targetExercise.restSec || 90));

    scored.push({
      exercise: candidate,
      matchScore: Math.min(100, Math.round(score)),
      movementPattern: candInfo.movementPattern,
      stimulusMatchLabel,
      reason: reasons.join(' · '),
      suggestedSets,
      suggestedReps,
      suggestedRestSec,
    });
  }

  return scored
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, params.limit || 6);
}

function getMondayKeyFromIso(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const day = d.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d.toISOString().slice(0, 10);
}

function computeEpley1Rm(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return Number(weightKg.toFixed(1));
  return Number((weightKg * (1 + Math.min(reps, 20) / 30)).toFixed(1));
}

function parseUpperTargetRep(repsLabel: string): number {
  const matches = String(repsLabel || '').match(/\d+/g);
  if (!matches || matches.length === 0) return 12;
  const nums = matches.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) return 12;
  return Math.max(...nums);
}

function parseLowerTargetRep(repsLabel: string): number {
  const matches = String(repsLabel || '').match(/\d+/g);
  if (!matches || matches.length === 0) return 8;
  const nums = matches.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) return 8;
  return Math.min(...nums);
}

function findNextExerciseVariation(
  exerciseName: string,
  muscleGroup: string,
  equipmentProfile: EquipmentProfile,
  injuries?: string
): string | undefined {
  const current = findCatalogMatchByNameOrId(undefined, exerciseName);
  const currentPattern = current ? classifyExerciseIntelligence(current).movementPattern : null;
  const candidates = EXERCISE_LIBRARY_DATA.filter((ex) => {
    if (ex.name.toLowerCase() === exerciseName.toLowerCase()) return false;
    if (ex.muscleGroup.toLowerCase() !== muscleGroup.toLowerCase()) return false;
    if (!isExerciseCompatibleWithEquipment(ex, equipmentProfile)) return false;
    if (!isExerciseSafeForInjuries(ex, injuries)) return false;
    const info = classifyExerciseIntelligence(ex);
    if (currentPattern && info.movementPattern !== currentPattern) return false;
    return true;
  });
  return candidates[0]?.name;
}

export function analyzeWorkoutProgression(params: {
  workoutSessions: WorkoutSession[];
  activeWorkoutPlan?: { days: WorkoutPlanDay[]; title?: string } | null;
  weeklyCheckIns?: WeeklyCheckIn[];
  experienceMode?: WorkoutExperienceLevel;
  equipmentProfile?: EquipmentProfile;
  injuries?: string;
  recoveryFeedback?: RecoveryFeedbackInput;
}): WorkoutProgressionAnalysis {
  const mode = params.experienceMode || 'intermediate';
  const equipmentProfile = params.equipmentProfile || 'full_gym';
  const sortedSessions = [...params.workoutSessions].sort((a, b) =>
    a.sessionDate.localeCompare(b.sessionDate)
  );

  const prMap = new Map<string, ExercisePrRecord>();
  const exposureHistory = new Map<
    string,
    Array<{
      date: string;
      muscleGroup: string;
      topWeightKg: number;
      topReps: number;
      e1rm: number;
      avgRpe?: number;
      completedSets: number;
    }>
  >();

  const weekBuckets = new Map<
    string,
    {
      sessionsCount: number;
      totalVolumeKg: number;
      totalCompletedSets: number;
      rpeSum: number;
      rpeCount: number;
    }
  >();

  const recent7CutOffDate = (() => {
    const latest = sortedSessions[sortedSessions.length - 1]?.sessionDate;
    if (!latest) return '';
    const d = new Date(`${latest}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 6);
    return d.toISOString().slice(0, 10);
  })();

  const weeklySetsByMuscle: Record<string, number> = {};
  let recentRpeSum = 0;
  let recentRpeCount = 0;

  for (const session of sortedSessions) {
    const weekKey = getMondayKeyFromIso(session.sessionDate);
    const bucket = weekBuckets.get(weekKey) || {
      sessionsCount: 0,
      totalVolumeKg: 0,
      totalCompletedSets: 0,
      rpeSum: 0,
      rpeCount: 0,
    };
    bucket.sessionsCount += 1;
    bucket.totalVolumeKg += Number(session.totalVolumeKg) || 0;

    for (const ex of session.exercises || []) {
      const name = (ex.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const matchedCatalog = findCatalogMatchByNameOrId(undefined, name);
      const muscleGroup = ex.muscleGroup || matchedCatalog?.muscleGroup || 'Full Body';

      let bestSessionWeight = 0;
      let bestSessionReps = 0;
      let bestSessionE1rm = 0;
      let exRpeSum = 0;
      let exRpeCount = 0;
      let completedSets = 0;

      for (const st of ex.sets || []) {
        if (!st.completed) continue;
        completedSets += 1;
        bucket.totalCompletedSets += 1;
        if (recent7CutOffDate && session.sessionDate >= recent7CutOffDate) {
          weeklySetsByMuscle[muscleGroup] = (weeklySetsByMuscle[muscleGroup] || 0) + 1;
        }
        const wt = Number(st.weightKg) || 0;
        const rp = Number(st.reps) || 0;
        const e1rm = wt > 0 ? computeEpley1Rm(wt, rp) : rp;
        const setVol = wt * rp;

        if (typeof st.rpe === 'number' && Number.isFinite(st.rpe)) {
          exRpeSum += st.rpe;
          exRpeCount += 1;
          bucket.rpeSum += st.rpe;
          bucket.rpeCount += 1;
          if (recent7CutOffDate && session.sessionDate >= recent7CutOffDate) {
            recentRpeSum += st.rpe;
            recentRpeCount += 1;
          }
        }

        if (wt > bestSessionWeight || (wt === bestSessionWeight && rp > bestSessionReps)) {
          bestSessionWeight = wt;
          bestSessionReps = rp;
        }
        if (e1rm > bestSessionE1rm) bestSessionE1rm = e1rm;

        const existingPr = prMap.get(key);
        if (
          !existingPr ||
          e1rm > existingPr.estimated1RmKg ||
          wt > existingPr.bestWeightKg ||
          (wt === existingPr.bestWeightKg && rp > existingPr.bestReps)
        ) {
          prMap.set(key, {
            exerciseName: name,
            muscleGroup,
            bestWeightKg: wt,
            bestReps: rp,
            estimated1RmKg: e1rm,
            bestVolumeSetKg: Math.round(setVol),
            achievedDate: session.sessionDate,
            sessionsLogged: (existingPr?.sessionsLogged || 0),
          });
        }
      }

      if (completedSets > 0) {
        const currentPr = prMap.get(key);
        if (currentPr) {
          currentPr.sessionsLogged += 1;
        }
        const list = exposureHistory.get(key) || [];
        list.push({
          date: session.sessionDate,
          muscleGroup,
          topWeightKg: bestSessionWeight,
          topReps: bestSessionReps,
          e1rm: bestSessionE1rm,
          ...(exRpeCount > 0 ? { avgRpe: Number((exRpeSum / exRpeCount).toFixed(1)) } : {}),
          completedSets,
        });
        exposureHistory.set(key, list);
      }
    }

    weekBuckets.set(weekKey, bucket);
  }

  const prHistory = Array.from(prMap.values())
    .sort((a, b) => b.estimated1RmKg - a.estimated1RmKg || b.bestReps - a.bestReps)
    .slice(0, 12);

  const volumeTrends: WeeklyVolumeTrendPoint[] = Array.from(weekBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([weekStartIso, data]) => {
      const d = new Date(`${weekStartIso}T12:00:00Z`);
      const weekLabel = Number.isNaN(d.getTime())
        ? weekStartIso
        : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return {
        weekLabel,
        weekStartIso,
        sessionsCount: data.sessionsCount,
        totalVolumeKg: Math.round(data.totalVolumeKg),
        totalCompletedSets: data.totalCompletedSets,
        ...(data.rpeCount > 0 ? { avgRpe: Number((data.rpeSum / data.rpeCount).toFixed(1)) } : {}),
      };
    });

  const avgRecentRpe =
    recentRpeCount > 0 ? Number((recentRpeSum / recentRpeCount).toFixed(1)) : undefined;

  // Plateau detection + Deload evaluation
  const plateaus: PlateauAlert[] = [];
  for (const [, history] of exposureHistory.entries()) {
    if (history.length < 3) continue;
    const recent3 = history.slice(-3);
    const prevMaxE1rm = Math.max(...history.slice(0, -2).map((h) => h.e1rm));
    const latestE1rm = recent3[recent3.length - 1].e1rm;
    const allWeightsEqual = recent3.every((h) => h.topWeightKg === recent3[0].topWeightKg);
    const noRepGain = recent3[2].topReps <= recent3[0].topReps;
    if (allWeightsEqual && noRepGain && latestE1rm <= prevMaxE1rm + 0.5) {
      const matchName =
        prMap.get(
          Array.from(exposureHistory.entries()).find(([, v]) => v === history)?.[0] || ''
        )?.exerciseName || 'Tracked exercise';
      const mg = recent3[0].muscleGroup;
      const nextVar = findNextExerciseVariation(matchName, mg, equipmentProfile, params.injuries);
      plateaus.push({
        exerciseName: matchName,
        sessionsStalled: recent3.length,
        detail: `${matchName} held at ${recent3[2].topWeightKg} kg × ${recent3[2].topReps} across ${recent3.length} consecutive sessions.`,
        suggestedFix: nextVar
          ? `Switch rep target (e.g. +2 reps with slightly lighter load) or rotate to ${nextVar}.`
          : 'Reduce load by 10% for one week or adjust rep bracket to break stall.',
      });
    }
  }

  const latestEnergy = params.weeklyCheckIns?.[0]?.energyLevel;
  const highAccumulatedWeeks = volumeTrends.length >= 4;
  const fatiguedInput =
    params.recoveryFeedback?.readiness === 'fatigued' ||
    (params.recoveryFeedback?.sorenessLevel ?? 0) >= 8 ||
    params.recoveryFeedback?.sleepQuality === 'poor';

  let deloadStatus: DeloadRecommendation = {
    recommended: false,
    urgency: 'none',
    reason: 'Recovery and progression signals look steady. Continue progressive overload.',
    protocolSummary: 'Standard working volume and target RPE.',
  };

  if ((avgRecentRpe !== undefined && avgRecentRpe >= 9.0 && (latestEnergy !== undefined && latestEnergy <= 5 || fatiguedInput)) || (plateaus.length >= 2 && highAccumulatedWeeks)) {
    deloadStatus = {
      recommended: true,
      urgency: 'strongly_recommended',
      reason:
        plateaus.length >= 2
          ? `${plateaus.length} lifts plateaued after ${volumeTrends.length} consecutive training weeks.`
          : `Recent RPE averaged ${avgRecentRpe}/10 alongside low energy/high fatigue.`,
      protocolSummary: 'Reduce working sets by 35–40% (2 sets per lift) and target RPE 6–6.5 for 1 recovery week.',
    };
  } else if (
    fatiguedInput ||
    (avgRecentRpe !== undefined && avgRecentRpe >= 8.8) ||
    (highAccumulatedWeeks && mode === 'advanced') ||
    plateaus.length >= 1 && latestEnergy !== undefined && latestEnergy <= 5
  ) {
    deloadStatus = {
      recommended: true,
      urgency: 'suggested',
      reason: fatiguedInput
        ? 'High reported fatigue/soreness indicates recovery debt.'
        : avgRecentRpe !== undefined && avgRecentRpe >= 8.8
          ? `Average RPE (${avgRecentRpe}) has pushed near failure across recent workouts.`
          : '4+ consecutive loading weeks logged — proactive deload preserves momentum.',
      protocolSummary: 'Trim 1 working set per exercise and leave 3–4 reps in reserve (RPE 6.5–7).',
    };
  }

  // Deterministic progression recommendations per planned exercise (or top logged lifts)
  const plannedExercises: PlanExercise[] = [];
  if (params.activeWorkoutPlan?.days?.length) {
    const seen = new Set<string>();
    for (const day of params.activeWorkoutPlan.days) {
      for (const ex of day.exercises || []) {
        const k = ex.name.trim().toLowerCase();
        if (k && !seen.has(k)) {
          seen.add(k);
          plannedExercises.push(ex);
        }
      }
    }
  } else {
    for (const pr of prHistory.slice(0, 6)) {
      plannedExercises.push({
        name: pr.exerciseName,
        muscleGroup: pr.muscleGroup,
        sets: 3,
        reps: '8-12',
        restSec: 90,
      });
    }
  }

  const exerciseProgressions: ExerciseProgressionRecommendation[] = [];
  for (const pEx of plannedExercises.slice(0, 10)) {
    const history = exposureHistory.get(pEx.name.trim().toLowerCase());
    if (!history || history.length === 0) continue;
    const latest = history[history.length - 1];
    const upperRep = parseUpperTargetRep(pEx.reps);
    const lowerRep = parseLowerTargetRep(pEx.reps);
    const isStalled = plateaus.some(
      (pl) => pl.exerciseName.toLowerCase() === pEx.name.trim().toLowerCase()
    );
    const lastPerfStr =
      latest.topWeightKg > 0
        ? `${latest.topWeightKg} kg × ${latest.topReps}${latest.avgRpe ? ` @ RPE ${latest.avgRpe}` : ''}`
        : `${latest.topReps} reps`;

    if (deloadStatus.urgency === 'strongly_recommended') {
      const deloadWeight =
        latest.topWeightKg > 0 ? Math.max(2.5, Math.round((latest.topWeightKg * 0.85) / 2.5) * 2.5) : 0;
      exerciseProgressions.push({
        exerciseName: pEx.name,
        muscleGroup: pEx.muscleGroup,
        action: 'deload',
        actionLabel: 'Deload week',
        reason: 'Fatigue/plateau signal recommends a lighter technical reset.',
        lastPerformance: lastPerfStr,
        suggestedTarget:
          deloadWeight > 0
            ? `${Math.max(2, pEx.sets - 1)} sets · ${deloadWeight} kg × ${lowerRep} reps (RPE 6.5)`
            : `${Math.max(2, pEx.sets - 1)} sets · controlled tempo (RPE 6.5)`,
      });
      continue;
    }

    if (isStalled) {
      const nextVariation = findNextExerciseVariation(
        pEx.name,
        pEx.muscleGroup,
        equipmentProfile,
        params.injuries
      );
      if (nextVariation && mode !== 'beginner') {
        exerciseProgressions.push({
          exerciseName: pEx.name,
          muscleGroup: pEx.muscleGroup,
          action: 'advance_variation',
          actionLabel: 'Rotate variation',
          reason: `Stalled for 3 sessions — fresh mechanical angle rebuilds progression.`,
          lastPerformance: lastPerfStr,
          suggestedTarget: `Try ${nextVariation} for ${pEx.sets} × ${pEx.reps}`,
          nextVariationName: nextVariation,
        });
      } else {
        exerciseProgressions.push({
          exerciseName: pEx.name,
          muscleGroup: pEx.muscleGroup,
          action: 'add_set',
          actionLabel: 'Add 1 set',
          reason: `Plateau across 3 sessions — adding 1 quality set increases weekly stimulus.`,
          lastPerformance: lastPerfStr,
          suggestedTarget: `${Math.min(5, (pEx.sets || 3) + 1)} sets × ${pEx.reps}`,
        });
      }
      continue;
    }

    if (latest.topWeightKg > 0 && latest.topReps >= upperRep && (latest.avgRpe ?? 8) <= 8.5) {
      const increment = latest.topWeightKg >= 40 ? 2.5 : 1.25;
      const nextWeight = Number((latest.topWeightKg + increment).toFixed(2));
      exerciseProgressions.push({
        exerciseName: pEx.name,
        muscleGroup: pEx.muscleGroup,
        action: 'increase_weight',
        actionLabel: `+${increment} kg load`,
        reason: `Hit top of ${pEx.reps} rep target cleanly${latest.avgRpe ? ` (RPE ${latest.avgRpe})` : ''}.`,
        lastPerformance: lastPerfStr,
        suggestedTarget: `${nextWeight} kg × ${lowerRep}-${upperRep} reps`,
      });
      continue;
    }

    if (latest.topReps < upperRep && (latest.avgRpe ?? 8) <= 8.5) {
      const nextReps = Math.min(upperRep, latest.topReps + 1);
      exerciseProgressions.push({
        exerciseName: pEx.name,
        muscleGroup: pEx.muscleGroup,
        action: 'increase_reps',
        actionLabel: `+1 rep target`,
        reason: `Keep weight steady and add 1 rep per set until reaching ${upperRep} reps.`,
        lastPerformance: lastPerfStr,
        suggestedTarget:
          latest.topWeightKg > 0
            ? `${latest.topWeightKg} kg × ${nextReps} reps`
            : `${nextReps} reps`,
      });
      continue;
    }

    if (mode !== 'beginner' && latest.completedSets < 4 && (latest.avgRpe ?? 7.5) <= 8.0) {
      exerciseProgressions.push({
        exerciseName: pEx.name,
        muscleGroup: pEx.muscleGroup,
        action: 'add_set',
        actionLabel: '+1 working set',
        reason: 'Low effort and room in weekly muscle volume budget.',
        lastPerformance: lastPerfStr,
        suggestedTarget: `${latest.completedSets + 1} sets × ${pEx.reps}`,
      });
      continue;
    }

    exerciseProgressions.push({
      exerciseName: pEx.name,
      muscleGroup: pEx.muscleGroup,
      action: 'maintain',
      actionLabel: 'Consolidate',
      reason: 'High effort logged — match current load with cleaner bar speed and control.',
      lastPerformance: lastPerfStr,
      suggestedTarget: `${latest.topWeightKg > 0 ? `${latest.topWeightKg} kg × ` : ''}${latest.topReps} reps`,
    });
  }

  return {
    experienceMode: mode,
    prHistory,
    volumeTrends,
    weeklySetsByMuscle,
    exerciseProgressions,
    plateaus,
    deloadStatus,
    ...(avgRecentRpe !== undefined ? { avgRecentRpe } : {}),
    totalLifetimeSessions: sortedSessions.length,
  };
}

export function buildDeloadAdjustedDays(days: WorkoutPlanDay[]): WorkoutPlanDay[] {
  return days.map((day) => ({
    ...day,
    sessionRpeTarget: 6.5,
    recoveryNote: 'Deload protocol: stop 3–4 reps shy of failure to clear accumulated fatigue.',
    exercises: day.exercises.map((ex) => ({
      ...ex,
      sets: Math.max(2, Math.round(ex.sets * 0.65)),
      rpeTarget: 6.5,
      rirTarget: 3,
      progressionRule: 'Deload: crisp technique at RPE 6.5',
    })),
  }));
}

export function estimateDayDurationMin(day: Pick<WorkoutPlanDay, 'exercises'>): number {
  if (!day.exercises || day.exercises.length === 0) return 15;
  let totalSeconds = 6 * 60; // 6-min dynamic warm-up
  for (const ex of day.exercises) {
    const sets = Math.max(1, Number(ex.sets) || 3);
    const rest = Math.max(20, Number(ex.restSec) || 60);
    // ~42s active time + setup per set + rest between sets + 90s transition between movements
    totalSeconds += sets * 42 + Math.max(0, sets - 1) * rest + 90;
  }
  return Math.max(15, Math.round(totalSeconds / 60));
}

export function validateWorkoutPlanQuality(
  days: WorkoutPlanDay[],
  options: {
    experienceMode?: WorkoutExperienceLevel;
    targetDaysPerWeek?: number;
    targetDurationMin?: number;
    goal?: FitnessGoal | string;
    equipmentProfile?: EquipmentProfile;
    injuries?: string;
    musclePriorities?: string[];
  } = {}
): WorkoutPlanQualityReport {
  const mode = options.experienceMode || 'intermediate';
  const profile = EXPERIENCE_PROGRAMMING_PROFILES[mode];
  const targetDays = options.targetDaysPerWeek || Math.max(1, days.length || 3);
  const targetDur = options.targetDurationMin || 45;
  const weeklyVolumeByMuscle: Record<string, number> = {};

  let weeklySetsTotal = 0;
  let totalEstimatedMinutes = 0;
  const duplicateAlerts: string[] = [];
  const beginnerWarnings: string[] = [];
  const recoveryWarnings: string[] = [];

  const dayMuscleProfiles: Array<{ label: string; muscles: Set<string>; axialCount: number }> = [];

  days.forEach((day, dIdx) => {
    const seenInDay = new Set<string>();
    const musclesInDay = new Set<string>();
    let axialCount = 0;

    for (const ex of day.exercises || []) {
      const cleanName = (ex.name || '').trim().toLowerCase();
      if (cleanName) {
        if (seenInDay.has(cleanName)) {
          duplicateAlerts.push(`${day.label}: "${ex.name}" listed twice`);
        }
        seenInDay.add(cleanName);
      }

      const mg = (ex.muscleGroup || 'Full Body').trim();
      const sets = Math.max(1, Number(ex.sets) || 3);
      weeklySetsTotal += sets;
      weeklyVolumeByMuscle[mg] = (weeklyVolumeByMuscle[mg] || 0) + sets;
      musclesInDay.add(mg);

      const catalogMatch = findCatalogMatchByNameOrId(ex.exerciseId, ex.name);
      if (catalogMatch) {
        const info = classifyExerciseIntelligence(catalogMatch);
        if (info.isAxialLoading) axialCount += 1;
        if (mode === 'beginner' && catalogMatch.difficulty === 'Advanced') {
          beginnerWarnings.push(`${ex.name} (Advanced) in ${day.label}`);
        }
      }
      if (mode === 'beginner' && sets > 4) {
        beginnerWarnings.push(`${ex.name} has ${sets} sets in ${day.label} (high for Beginner)`);
      }
    }

    dayMuscleProfiles.push({
      label: day.label || `Day ${dIdx + 1}`,
      muscles: musclesInDay,
      axialCount,
    });
    totalEstimatedMinutes += estimateDayDurationMin(day);
  });

  // Check consecutive days recovery spacing (when >= 2 days)
  for (let i = 0; i < dayMuscleProfiles.length - 1; i++) {
    const curr = dayMuscleProfiles[i];
    const next = dayMuscleProfiles[i + 1];
    const primaryOverlap = ['Chest', 'Back', 'Legs'].filter(
      (m) => curr.muscles.has(m) && next.muscles.has(m)
    );
    if (days.length >= 4 && primaryOverlap.length >= 2) {
      recoveryWarnings.push(
        `${curr.label} -> ${next.label} both train ${primaryOverlap.join(' & ')} back-to-back`
      );
    } else if (curr.axialCount >= 2 && next.axialCount >= 2) {
      recoveryWarnings.push(
        `${curr.label} -> ${next.label} schedule heavy spinal loading on consecutive days`
      );
    }
  }

  const estimatedAvgDurationMin =
    days.length > 0 ? Math.round(totalEstimatedMinutes / days.length) : 0;

  // Check 1: Weekly muscle coverage
  const trainedGroups = Object.keys(weeklyVolumeByMuscle).filter(
    (mg) => (weeklyVolumeByMuscle[mg] || 0) > 0
  );
  const hasPush = (weeklyVolumeByMuscle['Chest'] || 0) + (weeklyVolumeByMuscle['Shoulders'] || 0) > 0;
  const hasPull = (weeklyVolumeByMuscle['Back'] || 0) > 0;
  const hasLegs = (weeklyVolumeByMuscle['Legs'] || 0) > 0;
  const missingPriorities = (options.musclePriorities || []).filter(
    (p) => (weeklyVolumeByMuscle[p] || 0) === 0
  );
  const coverageOk =
    missingPriorities.length === 0 &&
    (mode === 'custom'
      ? trainedGroups.length >= 1
      : days.length >= 3
        ? hasPush && hasPull && hasLegs
        : trainedGroups.length >= 2);

  // Check 2: Training frequency
  const freqDiff = Math.abs(days.length - targetDays);
  const frequencyOk = days.length >= 1 && (mode === 'custom' || freqDiff <= 1);

  // Check 3: Excessive volume
  const maxWeeklySetsPerMuscle = mode === 'beginner' ? 14 : mode === 'intermediate' ? 20 : 24;
  const overloadedMuscles = Object.entries(weeklyVolumeByMuscle)
    .filter(([, sets]) => sets > maxWeeklySetsPerMuscle)
    .map(([mg, sets]) => `${mg} (${sets} sets)`);
  const highExerciseDays = days.filter((d) => (d.exercises?.length || 0) > profile.maxExercisesPerDay);
  const volumeOk = overloadedMuscles.length === 0 && highExerciseDays.length === 0;

  // Check 4: Duplicate exercises
  const duplicatesOk = duplicateAlerts.length === 0;

  // Check 5: Session duration
  const durationDelta = estimatedAvgDurationMin - targetDur;
  const durationOk = days.length === 0 ? false : Math.abs(durationDelta) <= 18;

  // Check 6: Recovery spacing
  const recoveryOk = recoveryWarnings.length === 0;

  // Check 7: Beginner suitability
  const beginnerOk = mode !== 'beginner' || beginnerWarnings.length === 0;

  const checks: WorkoutQualityCheckItem[] = [
    {
      id: 'muscle_coverage',
      label: 'Weekly muscle coverage',
      status: coverageOk ? 'pass' : 'warning',
      detail: coverageOk
        ? `Covers ${trainedGroups.join(', ')} (${weeklySetsTotal} weekly sets).`
        : missingPriorities.length > 0
          ? `Prioritized muscles missing: ${missingPriorities.join(', ')}.`
          : 'Missing balanced Push, Pull, or Legs coverage across the week.',
    },
    {
      id: 'training_frequency',
      label: 'Training frequency',
      status: frequencyOk ? 'pass' : 'warning',
      detail: frequencyOk
        ? `${days.length} days scheduled (target ${targetDays}/wk).`
        : `${days.length} days configured vs ${targetDays}/wk target.`,
    },
    {
      id: 'excessive_volume',
      label: 'Volume ceiling',
      status: volumeOk ? 'pass' : 'warning',
      detail: volumeOk
        ? `Weekly sets stay within ${profile.label} recovery range (<= ${maxWeeklySetsPerMuscle}/muscle).`
        : `Excess volume in ${overloadedMuscles.join(', ') || highExerciseDays.map((d) => d.label).join(', ')}.`,
      autoFixAvailable: !volumeOk,
    },
    {
      id: 'duplicate_exercises',
      label: 'No same-day duplicates',
      status: duplicatesOk ? 'pass' : 'warning',
      detail: duplicatesOk
        ? 'Every training day uses unique movements.'
        : duplicateAlerts.slice(0, 2).join('; '),
      autoFixAvailable: !duplicatesOk,
    },
    {
      id: 'session_duration',
      label: 'Session duration fit',
      status: durationOk ? 'pass' : 'warning',
      detail: durationOk
        ? `Estimated ~${estimatedAvgDurationMin} min/session (target ~${targetDur} min).`
        : `Estimated ~${estimatedAvgDurationMin} min/session vs ${targetDur} min target.`,
    },
    {
      id: 'recovery_spacing',
      label: 'Recovery spacing',
      status: recoveryOk ? 'pass' : 'warning',
      detail: recoveryOk
        ? 'Muscle groups and heavy compounds have sensible spacing.'
        : recoveryWarnings[0],
    },
    {
      id: 'beginner_suitability',
      label: mode === 'beginner' ? 'Beginner suitability' : 'Experience alignment',
      status: beginnerOk ? 'pass' : 'warning',
      detail: beginnerOk
        ? `Matches ${profile.label} complexity and set guidelines.`
        : beginnerWarnings.slice(0, 2).join('; '),
      autoFixAvailable: !beginnerOk,
    },
  ];

  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const overallStatus =
    warningCount === 0 ? 'optimal' : warningCount <= 2 ? 'good' : 'needs_attention';
  const statusLabel =
    warningCount === 0
      ? 'Optimal plan balance'
      : warningCount === 1
        ? '1 check to review'
        : `${warningCount} checks to review`;

  return {
    overallStatus,
    statusLabel,
    estimatedAvgDurationMin,
    weeklySetsTotal,
    weeklyVolumeByMuscle,
    checks,
  };
}

export function hardenAndValidateWorkoutPlan(params: {
  days: WorkoutPlanDay[];
  experienceMode: WorkoutExperienceLevel;
  equipmentProfile: EquipmentProfile;
  availableEquipment?: string[];
  injuries?: string;
  targetDaysPerWeek?: number;
  targetDurationMin?: number;
  goal?: string;
  musclePriorities?: string[];
  catalog?: ExerciseDef[];
}): {
  days: WorkoutPlanDay[];
  qualityReport: WorkoutPlanQualityReport;
  autoAdjustments: string[];
} {
  const catalog = params.catalog?.length ? params.catalog : EXERCISE_LIBRARY_DATA;
  const profile = EXPERIENCE_PROGRAMMING_PROFILES[params.experienceMode];
  const autoAdjustments: string[] = [];

  const hardenedDays: WorkoutPlanDay[] = params.days.map((day, dIdx) => {
    const seenNames = new Set<string>();
    const cleanExercises: PlanExercise[] = [];

    for (const rawEx of day.exercises || []) {
      let currentEx: PlanExercise = { ...rawEx };
      const matched = findCatalogMatchByNameOrId(currentEx.exerciseId, currentEx.name, catalog);

      if (matched) {
        currentEx.exerciseId = matched.id;
        currentEx.name = matched.name;
        currentEx.muscleGroup = matched.muscleGroup;
        if (matched.category) currentEx.category = matched.category;
        if (!currentEx.videoSource && matched.clipId) {
          currentEx.videoSource = 'calotrix_3d';
        }

        const eqOk = isExerciseCompatibleWithEquipment(
          matched,
          params.equipmentProfile,
          params.availableEquipment
        );
        const safeOk = isExerciseSafeForInjuries(matched, params.injuries);
        const diffOk =
          params.experienceMode !== 'beginner' || matched.difficulty !== 'Advanced';

        if (!eqOk || !safeOk || !diffOk) {
          const subs = findExerciseSubstitutions({
            targetExercise: currentEx,
            catalog,
            equipmentProfile: params.equipmentProfile,
            availableEquipment: params.availableEquipment,
            experienceMode: params.experienceMode,
            injuries: params.injuries,
            excludeNames: Array.from(seenNames),
            limit: 1,
          });
          if (subs[0]) {
            const replacement = subs[0].exercise;
            autoAdjustments.push(
              `Replaced ${currentEx.name} with ${replacement.name} (${!eqOk ? 'equipment fit' : !safeOk ? 'injury protection' : 'beginner fit'})`
            );
            currentEx = {
              ...currentEx,
              exerciseId: replacement.id,
              name: replacement.name,
              muscleGroup: replacement.muscleGroup,
              ...(replacement.category ? { category: replacement.category } : {}),
              movementPattern: subs[0].movementPattern,
              whySelected: `Selected as a ${!eqOk ? 'matching-equipment' : !safeOk ? 'joint-safe' : 'beginner-friendly'} ${subs[0].movementPattern.replace(/_/g, ' ')} movement (${replacement.equipment}).`,
              ...(replacement.clipId ? { videoSource: 'calotrix_3d' } : {}),
            };
          } else if (!eqOk || !safeOk) {
            const safeFallback = catalog.find(
              (cand) =>
                !seenNames.has(cand.name.trim().toLowerCase()) &&
                isExerciseCompatibleWithEquipment(
                  cand,
                  params.equipmentProfile,
                  params.availableEquipment
                ) &&
                isExerciseSafeForInjuries(cand, params.injuries) &&
                (params.experienceMode !== 'beginner' || cand.difficulty !== 'Advanced')
            );
            if (safeFallback) {
              const fbInfo = classifyExerciseIntelligence(safeFallback);
              autoAdjustments.push(
                `Swapped ${currentEx.name} to safe compatible alternative ${safeFallback.name}`
              );
              currentEx = {
                ...currentEx,
                exerciseId: safeFallback.id,
                name: safeFallback.name,
                muscleGroup: safeFallback.muscleGroup,
                ...(safeFallback.category ? { category: safeFallback.category } : {}),
                movementPattern: fbInfo.movementPattern,
                whySelected: `Selected as a safe compatible ${safeFallback.equipment} exercise avoiding injury & equipment conflicts.`,
                ...(safeFallback.clipId ? { videoSource: 'calotrix_3d' } : {}),
              };
            } else {
              autoAdjustments.push(
                `Removed ${currentEx.name} due to ${!eqOk ? 'equipment constraint' : 'injury restriction'}`
              );
              continue;
            }
          }
        }
      }

      const key = currentEx.name.trim().toLowerCase();
      if (!key || seenNames.has(key)) {
        if (seenNames.has(key)) {
          autoAdjustments.push(`Removed duplicate "${currentEx.name}" from ${day.label}`);
        }
        continue;
      }
      seenNames.add(key);

      // Apply experience-level programming bounds when generating/auto-fixing
      const [minSets, maxSets] = profile.setsPerExerciseRange;
      const clampedSets =
        params.experienceMode === 'custom'
          ? Math.max(1, Math.min(8, Math.round(Number(currentEx.sets) || 3)))
          : Math.max(minSets, Math.min(maxSets, Math.round(Number(currentEx.sets) || minSets)));

      const [minRest, maxRest] = profile.restSecRange;
      const clampedRest = Math.max(
        minRest,
        Math.min(maxRest, Math.round(Number(currentEx.restSec) || minRest))
      );

      const finalMatch = findCatalogMatchByNameOrId(currentEx.exerciseId, currentEx.name, catalog);
      const pattern = currentEx.movementPattern || (finalMatch ? inferMovementPattern(finalMatch) : undefined);

      const defaultRpe =
        params.experienceMode === 'advanced'
          ? currentEx.rpeTarget || 8.5
          : params.experienceMode === 'intermediate'
            ? currentEx.rpeTarget || 8
            : params.experienceMode === 'beginner'
              ? currentEx.rpeTarget || 7
              : currentEx.rpeTarget;
      const defaultRir =
        currentEx.rirTarget ??
        (defaultRpe !== undefined ? Math.max(0, Math.min(4, Math.round(10 - defaultRpe))) : undefined);

      const fallbackWhySelected =
        currentEx.whySelected ||
        (finalMatch
          ? `Targets ${finalMatch.primaryMuscle || finalMatch.targetMuscles[0] || finalMatch.muscleGroup} (${(pattern || 'movement').replace(/_/g, ' ')}) on ${finalMatch.equipment} for ${profile.label.toLowerCase()} progression.`
          : undefined);

      cleanExercises.push({
        ...currentEx,
        ...(finalMatch?.category ? { category: finalMatch.category } : {}),
        sets: clampedSets,
        reps: currentEx.reps || profile.repRangeDefault,
        restSec: clampedRest,
        ...(fallbackWhySelected ? { whySelected: fallbackWhySelected } : {}),
        ...(pattern ? { movementPattern: pattern } : {}),
        ...(defaultRpe !== undefined ? { rpeTarget: Number(defaultRpe) } : {}),
        ...(defaultRir !== undefined ? { rirTarget: Number(defaultRir) } : {}),
        ...(currentEx.progressionRule
          ? { progressionRule: currentEx.progressionRule }
          : params.experienceMode !== 'custom'
            ? { progressionRule: profile.progressionStrategy }
            : {}),
      });
    }

    const trimmedExercises =
      params.experienceMode === 'custom'
        ? cleanExercises
        : cleanExercises.slice(0, profile.maxExercisesPerDay);
    const estDuration = estimateDayDurationMin({ exercises: trimmedExercises });

    return {
      ...day,
      dayIndex: dIdx,
      estimatedDurationMin: estDuration,
      durationMin: day.durationMin || estDuration,
      ...(day.sessionRpeTarget !== undefined
        ? { sessionRpeTarget: day.sessionRpeTarget }
        : params.experienceMode === 'advanced'
          ? { sessionRpeTarget: 8.5 }
          : params.experienceMode === 'beginner'
            ? { sessionRpeTarget: 7 }
            : {}),
      exercises: trimmedExercises,
    };
  });

  const qualityReport = validateWorkoutPlanQuality(hardenedDays, {
    experienceMode: params.experienceMode,
    targetDaysPerWeek: params.targetDaysPerWeek,
    targetDurationMin: params.targetDurationMin,
    goal: params.goal,
    equipmentProfile: params.equipmentProfile,
    injuries: params.injuries,
    musclePriorities: params.musclePriorities,
  });

  return {
    days: hardenedDays,
    qualityReport,
    autoAdjustments,
  };
}
