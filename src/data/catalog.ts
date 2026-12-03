import { BiologicalSex, ExerciseDef, FoodItem, Recipe, SAFETY_CALORIE_FLOORS } from '../types/calotrix.ts';

export const VERIFIED_INDIAN_FOODS: FoodItem[] = [
  {
    id: 'sys-poha',
    ownerId: 'system',
    name: 'Kanda Poha',
    brand: 'Homemade Indian',
    servingLabel: '1 bowl (150 g)',
    servingGrams: 150,
    calories: 250,
    protein: 6,
    carbs: 44,
    fat: 6,
    category: 'Breakfast',
    barcode: '890100100001',
  },
  {
    id: 'sys-eggs',
    ownerId: 'system',
    name: 'Boiled Eggs',
    brand: 'Whole',
    servingLabel: '2 large eggs (100 g)',
    servingGrams: 100,
    calories: 155,
    protein: 13,
    carbs: 1,
    fat: 11,
    category: 'Protein',
    barcode: '890100100002',
  },
  {
    id: 'sys-toor-dal',
    ownerId: 'system',
    name: 'Toor Dal Tadka',
    brand: 'Homemade',
    servingLabel: '1 bowl (200 g)',
    servingGrams: 200,
    calories: 220,
    protein: 12,
    carbs: 30,
    fat: 6,
    category: 'Dal & Legumes',
    barcode: '890100100003',
  },
  {
    id: 'sys-roti',
    ownerId: 'system',
    name: 'Whole Wheat Roti',
    brand: 'Phulka',
    servingLabel: '1 piece (35 g)',
    servingGrams: 35,
    calories: 105,
    protein: 3,
    carbs: 21,
    fat: 1,
    category: 'Breads',
    barcode: '890100100004',
  },
  {
    id: 'sys-paneer-bhurji',
    ownerId: 'system',
    name: 'Paneer Bhurji',
    brand: 'Low oil',
    servingLabel: '150 g serving',
    servingGrams: 150,
    calories: 310,
    protein: 22,
    carbs: 6,
    fat: 22,
    category: 'High Protein',
    barcode: '890100100005',
  },
  {
    id: 'sys-curd',
    ownerId: 'system',
    name: 'Homemade Curd (Dahi)',
    brand: 'Amul / Fresh',
    servingLabel: '1 katori (120 g)',
    servingGrams: 120,
    calories: 95,
    protein: 5,
    carbs: 6,
    fat: 5,
    category: 'Dairy',
    barcode: '890126201001',
  },
  {
    id: 'sys-rice',
    ownerId: 'system',
    name: 'Steamed Rice (Basmati)',
    brand: 'Cooked',
    servingLabel: '1 bowl (150 g)',
    servingGrams: 150,
    calories: 195,
    protein: 4,
    carbs: 42,
    fat: 1,
    category: 'Grains',
    barcode: '890100100006',
  },
  {
    id: 'sys-idli',
    ownerId: 'system',
    name: 'Steamed Idli & Sambar',
    brand: 'South Indian',
    servingLabel: '2 idlis + sambar',
    servingGrams: 220,
    calories: 240,
    protein: 8,
    carbs: 45,
    fat: 3,
    category: 'Breakfast',
    barcode: '890100100007',
  },
  {
    id: 'sys-sprouts',
    ownerId: 'system',
    name: 'Moong Sprouts Chaat',
    brand: 'Fresh',
    servingLabel: '1 cup (120 g)',
    servingGrams: 120,
    calories: 145,
    protein: 11,
    carbs: 22,
    fat: 1,
    category: 'Snack',
    barcode: '890100100008',
  },
  {
    id: 'sys-banana',
    ownerId: 'system',
    name: 'Banana (Medium)',
    brand: 'Fresh Fruit',
    servingLabel: '1 piece (115 g)',
    servingGrams: 115,
    calories: 105,
    protein: 1,
    carbs: 27,
    fat: 0,
    category: 'Fruit',
    barcode: '890100100009',
  },
  {
    id: 'sys-whey',
    ownerId: 'system',
    name: 'Whey Protein Isolate',
    brand: '1 scoop in water',
    servingLabel: '1 scoop (30 g)',
    servingGrams: 30,
    calories: 120,
    protein: 25,
    carbs: 2,
    fat: 1,
    category: 'Supplements',
    barcode: '890600100010',
  },
  {
    id: 'sys-chicken-curry',
    ownerId: 'system',
    name: 'Home Chicken Curry (Breast)',
    brand: 'Low oil',
    servingLabel: '180 g serving',
    servingGrams: 180,
    calories: 265,
    protein: 34,
    carbs: 6,
    fat: 11,
    category: 'High Protein',
    barcode: '890100100011',
  },
  {
    id: 'sys-oats-milk',
    ownerId: 'system',
    name: 'Rolled Oats & Toned Milk',
    brand: 'Quaker / Amul',
    servingLabel: '45 g oats + 200 ml milk',
    servingGrams: 245,
    calories: 295,
    protein: 13,
    carbs: 44,
    fat: 7,
    category: 'Breakfast',
    barcode: '890149110012',
  },
  {
    id: 'sys-peanut-butter',
    ownerId: 'system',
    name: 'Unsweetened Peanut Butter',
    brand: 'Pintola',
    servingLabel: '1 tbsp (16 g)',
    servingGrams: 16,
    calories: 95,
    protein: 5,
    carbs: 3,
    fat: 8,
    category: 'Fats',
    barcode: '890606001013',
  },
];

export const EXERCISE_LIBRARY: ExerciseDef[] = [
  {
    id: 'ex-bench-press',
    name: 'Bench press (barbell)',
    muscleGroup: 'Chest',
    secondaryMuscles: 'Triceps, Front Delts',
    equipment: 'Barbell & Flat Bench',
    instructions: [
      'Lie flat with eyes directly under the barbell and plant feet firmly on the floor.',
      'Grip the bar slightly wider than shoulder width and retract your shoulder blades.',
      'Lower the bar with control to mid-chest over 2 seconds, keeping elbows at ~45 degrees.',
      'Press forcefully back up until arms lock without bouncing off your chest.',
    ],
    commonMistakes: [
      'Flaring elbows out to 90 degrees, straining shoulders.',
      'Lifting hips off the bench during heavy reps.',
      'Bouncing the bar off the sternum.',
    ],
  },
  {
    id: 'ex-incline-db',
    name: 'Incline dumbbell press',
    muscleGroup: 'Chest',
    secondaryMuscles: 'Upper Chest, Front Delts',
    equipment: 'Dumbbells & 30° Incline Bench',
    instructions: [
      'Set the bench to 30 degrees and kick dumbbells safely into position.',
      'Lower dumbbells outside your upper chest until elbows sit slightly below torso height.',
      'Drive upward along a slight inward arc without clanking the weights.',
    ],
    commonMistakes: [
      'Setting the bench steeper than 45 degrees (shifts load onto shoulders).',
      'Cutting range of motion short at the bottom.',
    ],
  },
  {
    id: 'ex-lateral-raise',
    name: 'Cable lateral raise',
    muscleGroup: 'Shoulders',
    secondaryMuscles: 'Side Delts',
    equipment: 'Cable Machine',
    instructions: [
      'Stand sideways to a low pulley holding the D-handle across your body.',
      'Raise your arm smoothly out to shoulder height with a slight bend in the elbow.',
      'Pause 1 second at the top, then lower slowly over 3 seconds.',
    ],
    commonMistakes: [
      'Shrugging traps upward instead of leading with the elbow.',
      'Using momentum from the lower back.',
    ],
  },
  {
    id: 'ex-triceps-pushdown',
    name: 'Triceps rope pushdown',
    muscleGroup: 'Arms',
    secondaryMuscles: 'Triceps Lateral & Long Head',
    equipment: 'Cable Rope Attachment',
    instructions: [
      'Pin elbows firmly at your sides with a neutral torso.',
      'Press the rope downward and split the ends outward at full lockout.',
      'Control the return until forearms reach parallel to the floor.',
    ],
    commonMistakes: [
      'Letting elbows drift forward during the eccentric phase.',
      'Leaning torso over the rope using body weight.',
    ],
  },
  {
    id: 'ex-lat-pulldown',
    name: 'Lat pulldown (wide grip)',
    muscleGroup: 'Back',
    secondaryMuscles: 'Lats, Biceps, Rear Delts',
    equipment: 'Cable Pulldown',
    instructions: [
      'Secure knees under the thigh pad and grip bar just outside shoulder width.',
      'Pull elbows down toward your hips until the bar reaches upper chest.',
      'Stretch lats fully at the top without rounding your lower back.',
    ],
    commonMistakes: [
      'Leaning far back past 30 degrees into a row.',
      'Pulling with biceps instead of driving elbows down.',
    ],
  },
  {
    id: 'ex-seated-row',
    name: 'Seated cable row',
    muscleGroup: 'Back',
    secondaryMuscles: 'Mid-back, Rhomboids, Lats',
    equipment: 'Cable Row',
    instructions: [
      'Sit tall with neutral spine and knees slightly bent.',
      'Pull the handle to your lower ribcage, squeezing shoulder blades together.',
      'Extend arms slowly forward without slumping your torso.',
    ],
    commonMistakes: [
      'Swinging torso back and forth to initiate each rep.',
      'Elevating shoulders toward ears.',
    ],
  },
  {
    id: 'ex-barbell-squat',
    name: 'Barbell back squat',
    muscleGroup: 'Legs',
    secondaryMuscles: 'Quads, Glutes, Core',
    equipment: 'Barbell & Squat Rack',
    instructions: [
      'Brace core hard, rest barbell securely on upper traps, and step back evenly.',
      'Sit hips back and down until thighs reach at least parallel.',
      'Drive through mid-foot and keep knees tracking over toes to stand.',
    ],
    commonMistakes: [
      'Letting knees cave inward out of the bottom.',
      'Heels lifting off the floor due to forward weight shift.',
    ],
  },
  {
    id: 'ex-rdl',
    name: 'Romanian deadlift (dumbbell)',
    muscleGroup: 'Legs',
    secondaryMuscles: 'Hamstrings, Glutes, Lower Back',
    equipment: 'Dumbbells',
    instructions: [
      'Hold dumbbells in front of thighs with soft knees and braced spine.',
      'Push hips straight back while sliding weights close along shins until mid-shin.',
      'Snap hips forward to stand without hyperextending lower back.',
    ],
    commonMistakes: [
      'Rounding the upper or lower back at the bottom.',
      'Squatting downward instead of hinging hips backward.',
    ],
  },
];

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
