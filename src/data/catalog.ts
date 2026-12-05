import {
  SAFETY_CALORIE_FLOORS,
  type BiologicalSex,
  type ExerciseDef,
  type FoodItem,
  type Recipe,
} from '../types/calotrix.ts';
import { VERIFIED_INDIAN_FOODS_DATA, scaleFoodByGrams } from './indianFoods.ts';
import { EXERCISE_LIBRARY_DATA, ALL_TARGET_MUSCLES } from './exercises.ts';

export { scaleFoodByGrams, ALL_TARGET_MUSCLES };

export const VERIFIED_INDIAN_FOODS: FoodItem[] = VERIFIED_INDIAN_FOODS_DATA;

export const EXERCISE_LIBRARY: ExerciseDef[] = EXERCISE_LIBRARY_DATA;

function normalizeFoodTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['with', 'and', 'the', 'home', 'style', 'homemade', 'bowl', 'plate', 'piece', 'pieces'].includes(w));
}

export function matchFoodInCatalog(
  detectedName: string,
  foods: FoodItem[]
): { food: FoodItem | null; confidence: number } {
  const clean = detectedName.trim().toLowerCase();
  if (!clean) return { food: null, confidence: 0 };

  const exact = foods.find((f) => f.name.toLowerCase() === clean);
  if (exact) return { food: exact, confidence: 1 };

  const tokens = normalizeFoodTokens(clean);
  if (tokens.length === 0) return { food: null, confidence: 0 };

  let bestFood: FoodItem | null = null;
  let bestScore = 0;

  for (const food of foods) {
    const fLower = food.name.toLowerCase();
    if (fLower.includes(clean) || clean.includes(fLower)) {
      const score = 0.86;
      if (score > bestScore) {
        bestScore = score;
        bestFood = food;
      }
      continue;
    }

    const fTokens = normalizeFoodTokens(fLower);
    if (fTokens.length === 0) continue;
    let overlap = 0;
    for (const t of tokens) {
      if (fTokens.some((ft) => ft === t || (t.length >= 4 && ft.startsWith(t)) || (ft.length >= 4 && t.startsWith(ft)))) {
        overlap += 1;
      }
    }
    if (overlap > 0) {
      const jaccard = overlap / Math.max(tokens.length, fTokens.length);
      if (jaccard > bestScore) {
        bestScore = jaccard;
        bestFood = food;
      }
    }
  }

  return bestScore >= 0.45 && bestFood ? { food: bestFood, confidence: bestScore } : { food: null, confidence: bestScore };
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
  weightKg: number;
  heightCm: number;
  trainingDaysPerWeek: number;
  birthYear?: number;
  sex?: BiologicalSex;
  calorieFloors?: Partial<Record<BiologicalSex, number>>;
}): {
  calorieTarget: number;
  proteinTarget: number;
  carbsTarget: number;
  fatTarget: number;
  calorieFloorApplied: number;
  isMinor: boolean;
  blockedAggressiveLoss: boolean;
  safetyNote?: string;
} {
  const weight = Math.max(35, Math.min(200, params.weightKg || 70));
  const height = Math.max(120, Math.min(220, params.heightCm || 170));
  const sex: BiologicalSex = params.sex || 'other';
  const age = calculateAgeFromBirthYear(params.birthYear) ?? 28;
  const isMinor = age < 18;

  // Mifflin-St Jeor BMR with sex-specific constant
  const sexOffset = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const bmr = 10 * weight + 6.25 * height - 5 * age + sexOffset;
  const activityMult =
    params.trainingDaysPerWeek >= 5 ? 1.55 : params.trainingDaysPerWeek >= 3 ? 1.42 : 1.28;
  let tdee = Math.round(bmr * activityMult);

  const floors: Record<BiologicalSex, number> = {
    ...SAFETY_CALORIE_FLOORS,
    ...(params.calorieFloors || {}),
  };
  const baseFloor = floors[sex] ?? SAFETY_CALORIE_FLOORS.other;
  const effectiveFloor = isMinor ? Math.max(baseFloor, 1600) : baseFloor;

  let blockedAggressiveLoss = false;
  let safetyNote: string | undefined;

  if (params.goal === 'lose_fat') {
    if (isMinor) {
      // Block aggressive weight-loss deficit for users under 18
      blockedAggressiveLoss = true;
      safetyNote =
        'Weight-loss calorie deficits are disabled for users under 18. Your plan uses balanced maintenance fuel — consult a doctor or parent for personal guidance.';
    } else {
      tdee -= 400;
    }
  } else if (params.goal === 'build_muscle') {
    tdee += 250;
  }

  const rounded = Math.round(tdee / 10) * 10;
  const calorieTarget = Math.max(effectiveFloor, Math.min(4000, rounded));
  if (rounded < effectiveFloor && !safetyNote) {
    safetyNote = `Adjusted to the minimum safe daily floor of ${effectiveFloor.toLocaleString()} kcal.`;
  }

  const proteinTarget = Math.round(weight * (params.goal === 'build_muscle' ? 2.0 : 1.8));
  const fatTarget = Math.round((calorieTarget * 0.25) / 9);
  const carbsTarget = Math.max(
    60,
    Math.round((calorieTarget - proteinTarget * 4 - fatTarget * 9) / 4)
  );

  return {
    calorieTarget,
    proteinTarget,
    carbsTarget,
    fatTarget,
    calorieFloorApplied: effectiveFloor,
    isMinor,
    blockedAggressiveLoss,
    safetyNote,
  };
}
