import {
  type ActivityLevel,
  type BiologicalSex,
  type ExerciseDef,
  type FitnessGoal,
  type FoodItem,
  type ProgressRate,
  type Recipe,
  type TrainingType,
} from '../types/calotrix.ts';
import {
  VERIFIED_INDIAN_FOODS_DATA,
  CATALOG_RECONCILIATION_STATS,
  scaleFoodByGrams,
} from './indianFoods.ts';
import { EXERCISE_LIBRARY_DATA, ALL_TARGET_MUSCLES } from './exercises.ts';
import {
  calculateNutritionPlan,
  inferActivityLevel,
} from '../utils/nutritionCalculator.ts';
import { resolveFoodQueryDeterministic } from '../utils/foodQueryEngine.ts';

export { scaleFoodByGrams, ALL_TARGET_MUSCLES, CATALOG_RECONCILIATION_STATS };

export const VERIFIED_INDIAN_FOODS: FoodItem[] = VERIFIED_INDIAN_FOODS_DATA;

export const EXERCISE_LIBRARY: ExerciseDef[] = EXERCISE_LIBRARY_DATA;

export function matchFoodInCatalog(
  detectedName: string,
  foods: FoodItem[]
): { food: FoodItem | null; confidence: number } {
  const clean = detectedName.trim();
  if (!clean) return { food: null, confidence: 0 };
  const resolution = resolveFoodQueryDeterministic(clean, foods, { limit: 3 });
  if (resolution.bestMatch && resolution.confidence >= 0.48) {
    return {
      food: resolution.bestMatch.food,
      confidence: resolution.confidence,
    };
  }
  return { food: null, confidence: resolution.confidence };
}

export const SYSTEM_RECIPES: Recipe[] = [
  {
    id: 'sys-recipe-paneer-bhurji',
    ownerId: 'system',
    title: 'High-protein paneer bhurji',
    servings: 1,
    prepMin: 5,
    cookMin: 10,
    calories: 320,
    protein: 24,
    carbs: 10,
    fat: 20,
    ingredients: [
      '150 g low-fat paneer, crumbled',
      '1 medium onion, finely chopped',
      '1 tomato + 1 green chilli, chopped',
      '1 tsp cold-pressed oil or ghee',
      '1/2 tsp turmeric, cumin, coriander powder, salt',
      'Fresh coriander leaves',
    ],
    steps: [
      'Heat 1 tsp oil in a non-stick pan and crackle cumin seeds.',
      'Saute onions and green chilli until translucent (3 mins).',
      'Add tomatoes and spices, cook 2 mins until soft.',
      'Fold in crumbled paneer, toss gently for 3 mins, and garnish with coriander.',
    ],
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    tags: ['High protein', 'Vegetarian', '15 min'],
    isPublic: true,
  },
  {
    id: 'sys-recipe-moong-chilla',
    ownerId: 'system',
    title: 'Moong dal chilla with paneer stuffing',
    servings: 2,
    prepMin: 10,
    cookMin: 10,
    calories: 290,
    protein: 19,
    carbs: 34,
    fat: 8,
    ingredients: [
      '100 g soaked yellow moong dal',
      '60 g grated paneer',
      '1/2 inch ginger, cumin, salt',
      '1 tsp olive oil for tawa',
    ],
    steps: [
      'Blend soaked moong dal with ginger and water into a smooth dosa-like batter.',
      'Spread thin on a hot non-stick tawa and brush 1/2 tsp oil.',
      'Top with grated paneer and coriander, fold and serve hot with mint chutney.',
    ],
    tags: ['Breakfast', 'Vegetarian', 'High protein'],
    isPublic: true,
  },
  {
    id: 'sys-recipe-tandoori-chicken-bowl',
    ownerId: 'system',
    title: 'Tandoori chicken & rice macro bowl',
    servings: 1,
    prepMin: 10,
    cookMin: 15,
    calories: 470,
    protein: 42,
    carbs: 48,
    fat: 11,
    ingredients: [
      '160 g chicken breast cubes',
      '2 tbsp hung curd + tandoori masala + lemon',
      '140 g cooked basmati rice',
      'Cucumber & onion kachumber salad',
    ],
    steps: [
      'Marinate chicken breast in curd, lemon, and tandoori spices for 15 minutes.',
      'Pan-sear or air-fry at 190°C for 12 minutes until charred and juicy.',
      'Serve over steamed rice with crisp kachumber salad.',
    ],
    tags: ['High protein', 'Fat loss', 'Lunch'],
    isPublic: true,
  },
];

export function calculateAgeFromBirthYear(birthYear?: number): number | null {
  if (!birthYear || birthYear < 1920 || birthYear > new Date().getFullYear()) return null;
  return new Date().getFullYear() - birthYear;
}

export function calculateMacroTargets(params: {
  goal: string;
  progressRate?: ProgressRate;
  weightKg: number;
  heightCm: number;
  trainingDaysPerWeek: number;
  activityLevel?: ActivityLevel;
  dailyStepsAvg?: number;
  workoutDurationMin?: number;
  trainingType?: TrainingType;
  bodyFatPct?: number;
  birthYear?: number;
  sex?: BiologicalSex;
  calorieFloors?: Partial<Record<BiologicalSex, number>>;
}): {
  calorieTarget: number;
  proteinTarget: number;
  carbsTarget: number;
  fatTarget: number;
  fiberTargetG: number;
  waterGoalMl: number;
  bmr: number;
  tdee: number;
  calorieFloorApplied: number;
  isMinor: boolean;
  blockedAggressiveLoss: boolean;
  safetyNote?: string;
} {
  const ageYears = calculateAgeFromBirthYear(params.birthYear) ?? 28;
  const plan = calculateNutritionPlan({
    ageYears,
    sex: params.sex || 'other',
    heightCm: params.heightCm,
    weightKg: params.weightKg,
    bodyFatPct: params.bodyFatPct,
    goal: (params.goal as FitnessGoal) || 'maintain',
    progressRate: params.progressRate,
    activityLevel: inferActivityLevel({
      activityLevel: params.activityLevel,
      trainingDaysPerWeek: params.trainingDaysPerWeek,
      dailyStepsAvg: params.dailyStepsAvg,
      workoutDurationMin: params.workoutDurationMin,
    }),
    dailyStepsAvg: params.dailyStepsAvg,
    workoutsPerWeek: params.trainingDaysPerWeek,
    workoutDurationMin: params.workoutDurationMin,
    trainingType: params.trainingType,
    calorieFloors: params.calorieFloors,
  });

  return {
    calorieTarget: plan.calorieTarget,
    proteinTarget: plan.proteinTarget,
    carbsTarget: plan.carbsTarget,
    fatTarget: plan.fatTarget,
    fiberTargetG: plan.fiberTargetG,
    waterGoalMl: plan.waterGoalMl,
    bmr: plan.bmr,
    tdee: plan.tdee,
    calorieFloorApplied: plan.calorieFloorApplied,
    isMinor: plan.isMinor,
    blockedAggressiveLoss: plan.blockedAggressiveLoss,
    safetyNote: plan.safetyNote,
  };
}
