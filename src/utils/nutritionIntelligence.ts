import { scaleFoodByGrams } from '../data/indianFoods.ts';
import type {
  BudgetPreference,
  DietMealSlotItem,
  DietPlan,
  DietaryPreference,
  FoodAllergenTag,
  FoodItem,
  FoodReliabilityLabel,
  MealLog,
  MealSlot,
  MealSubstitutionCandidate,
  NutritionIntelligenceInsight,
  NutritionIntelligenceReport,
  PreparationState,
  Recipe,
  SavedMeal,
  SmartMealRecommendation,
  TrainerEditPermission,
  UserProfile,
} from '../types/calotrix.ts';

export const ALL_FOOD_ALLERGENS: { id: FoodAllergenTag; label: string }[] = [
  { id: 'dairy', label: 'Dairy' },
  { id: 'peanuts', label: 'Peanuts' },
  { id: 'tree_nuts', label: 'Tree Nuts' },
  { id: 'soy', label: 'Soy' },
  { id: 'gluten', label: 'Wheat / Gluten' },
  { id: 'eggs', label: 'Eggs' },
  { id: 'fish', label: 'Fish' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'sesame', label: 'Sesame' },
];

export const COMMON_DIET_TYPES: { id: DietaryPreference; label: string }[] = [
  { id: 'mixed', label: 'Mixed / Balanced' },
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'eggetarian', label: 'Eggetarian' },
  { id: 'non_vegetarian', label: 'Non-Vegetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'jain', label: 'Jain Vegetarian' },
  { id: 'pescatarian', label: 'Pescatarian' },
];

export interface FoodIntelligenceMeta {
  dietaryFlags: {
    vegan: boolean;
    vegetarian: boolean;
    eggetarian: boolean;
    pescatarian: boolean;
    jain: boolean;
    containsMeatOrPoultry: boolean;
    containsSeafood: boolean;
    containsEgg: boolean;
    containsDairy: boolean;
    containsHoney: boolean;
  };
  allergens: FoodAllergenTag[];
  fiberPer100g: number;
  preparationState: PreparationState;
  affordabilityTier: 'budget' | 'moderate' | 'premium';
  estimatedCostInrPerServing: number;
  reliabilityLabel: FoodReliabilityLabel;
}

export interface UserNutritionPreferences {
  dietType?: string;
  foodAllergies?: string[];
  dislikedFoods?: string[];
  availableIngredients?: string[];
  budgetPreference?: BudgetPreference;
  dailyFoodBudgetInr?: number;
}

export function normalizeDietaryPreference(rawDiet?: string): DietaryPreference {
  const s = (rawDiet || 'mixed').toLowerCase().trim();
  if (s.includes('vegan')) return 'vegan';
  if (s.includes('jain')) return 'jain';
  if (s.includes('egg')) return 'eggetarian';
  if (s.includes('non-veg') || s.includes('non_veg') || s.includes('non veg') || s === 'nonveg') {
    return 'non_vegetarian';
  }
  if (s.includes('pesc')) return 'pescatarian';
  if (s.includes('veg')) return 'vegetarian';
  return 'mixed';
}

export function normalizeAllergenList(raw?: string[]): FoodAllergenTag[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<FoodAllergenTag>();
  for (const item of raw) {
    const k = String(item || '').toLowerCase().trim();
    if (!k) continue;
    if (k.includes('dairy') || k.includes('milk') || k.includes('lactose') || k.includes('paneer')) {
      out.add('dairy');
    } else if (k.includes('peanut') || k.includes('groundnut') || k.includes('moongfali')) {
      out.add('peanuts');
    } else if (
      k.includes('tree_nut') ||
      k.includes('tree nut') ||
      k === 'nuts' ||
      k.includes('almond') ||
      k.includes('cashew') ||
      k.includes('walnut') ||
      k.includes('pistachio') ||
      k.includes('hazelnut')
    ) {
      out.add('tree_nuts');
    } else if (k.includes('soy') || k.includes('soya') || k.includes('tofu')) {
      out.add('soy');
    } else if (k.includes('gluten') || k.includes('wheat') || k.includes('atta') || k.includes('maida')) {
      out.add('gluten');
    } else if (k.includes('egg')) {
      out.add('eggs');
    } else if (k.includes('shellfish') || k.includes('prawn') || k.includes('shrimp') || k.includes('crab')) {
      out.add('shellfish');
    } else if (k.includes('fish') || k.includes('salmon') || k.includes('tuna') || k.includes('rohu')) {
      out.add('fish');
    } else if (k.includes('sesame') || k.includes('til')) {
      out.add('sesame');
    }
  }
  return Array.from(out);
}

export function inferPreparationState(name: string, category?: string): PreparationState {
  const n = (name || '').toLowerCase();
  const c = (category || '').toLowerCase();
  if (/\b(dry|uncooked|flour|atta|besan|sattu|powder|granules|rolled oats|steel-cut|muesli|cornflakes)\b/.test(n)) {
    return 'dry';
  }
  if (/\b(raw|fresh|uncooked)\b/.test(n) && !/coconut chutney|salad/.test(n)) {
    return 'raw';
  }
  if (
    /\b(cooked|boiled|steamed|grilled|roasted|baked|fried|tawa|bhuna|tandoori|curry|masala|dal|khichdi|biryani|pulao|sabzi|omelette|bhurji|scrambled|poached|roti|chapati|paratha|dosa|idli|upma|poha)\b/.test(
      n
    ) ||
    /dal|curry|bread|rice|meal|sabzi|breakfast|egg/.test(c)
  ) {
    return 'cooked';
  }
  return 'ready';
}

export function classifyFoodText(name: string, category?: string, brand?: string): {
  dietaryFlags: FoodIntelligenceMeta['dietaryFlags'];
  allergens: FoodAllergenTag[];
  preparationState: PreparationState;
  affordabilityTier: 'budget' | 'moderate' | 'premium';
} {
  const lower = `${name} ${category || ''} ${brand || ''}`.toLowerCase();

  const containsSeafoodFish =
    /\b(fish|rohu|katla|hilsa|surmai|pomfret|salmon|tuna|mackerel|sardine|bangda|basa|cod)\b/.test(lower);
  const containsShellfish = /\b(prawn|prawns|shrimp|crab|lobster|jhinga)\b/.test(lower);
  const containsSeafood = containsSeafoodFish || containsShellfish;
  const containsMeatOrPoultry =
    /\b(chicken|mutton|lamb|goat|keema|beef|pork|bacon|ham|turkey|duck|meat|salami|pepperoni|tandoori chicken|butter chicken|biryani chicken)\b/.test(
      lower
    );
  const isEggless = /\beggless\b/.test(lower);
  const containsEgg =
    !isEggless && /\b(egg|eggs|omelette|omelet|anda|egg white|egg whites|boiled egg|poached egg|egg bhurji)\b/.test(lower);

  // Careful dairy detection (do not confuse nut/plant milks or nut/peanut butters)
  const sanitizedForDairy = lower.replace(
    /\b(soy milk|soya milk|almond milk|oat milk|coconut milk|peanut butter|almond butter|cashew butter|coconut oil|coconut butter|tender coconut malai)\b/g,
    ' '
  );
  const hasExplicitDairyWords =
    /\b(paneer|milk|dahi|curd|yogurt|yoghurt|ghee|lassi|chaas|buttermilk|cheese|mozzarella|cheddar|cottage cheese|whey|casein|khoya|mawa|rasmalai|rasgulla|gulab jamun|kulfi|ice cream|peda|barfi|kheer|payasam|shrikhand|rabri|malai paneer|chhena|butter|cream|malai)\b/.test(
      sanitizedForDairy
    );
  const containsDairy =
    hasExplicitDairyWords && !/\b(plant protein|vegan|dairy-free|soy paneer|tofu)\b/.test(lower);

  const containsHoney = /\bhoney\b/.test(lower);
  const containsPeanuts = /\b(peanut|peanuts|groundnut|moongfali|singdana)\b/.test(lower);
  const containsTreeNuts =
    /\b(almond|almonds|badam|walnut|walnuts|akhrot|cashew|cashews|kaju|pistachio|pistachios|pista|hazelnut|pecan|pine nut|chilgoza|trail mix|kaju katli|dry fruit)\b/.test(
      lower
    );
  const containsSoy = /\b(soy|soya|tofu|edamame|tempeh)\b/.test(lower);
  const containsGluten =
    /\b(wheat|roti|chapati|phulka|paratha|naan|kulcha|puri|bhatura|bread|pav|toast|atta|maida|sooji|rava|semolina|vermicelli|semiya|dalia|oats|muesli|pasta|noodle|maggi|biscuit|rusk|samosa|kachori|seitan|gulab jamun|jalebi)\b/.test(
      lower
    ) && !/\b(gluten-free|ragi roti|jowar roti|bajra roti|makki roti|besan chilla|rice roti)\b/.test(lower);
  const containsSesame = /\b(sesame|til|tahini|til patti)\b/.test(lower);

  const allergens: FoodAllergenTag[] = [];
  if (containsDairy) allergens.push('dairy');
  if (containsPeanuts) allergens.push('peanuts');
  if (containsTreeNuts) allergens.push('tree_nuts');
  if (containsSoy) allergens.push('soy');
  if (containsGluten) allergens.push('gluten');
  if (containsEgg) allergens.push('eggs');
  if (containsSeafoodFish) allergens.push('fish');
  if (containsShellfish) allergens.push('shellfish');
  if (containsSesame) allergens.push('sesame');

  const vegetarian = !containsMeatOrPoultry && !containsSeafood && !containsEgg;
  const eggetarian = !containsMeatOrPoultry && !containsSeafood;
  const pescatarian = !containsMeatOrPoultry;
  const vegan = vegetarian && !containsDairy && !containsHoney;
  const isJainRestricted = /\b(onion|garlic|potato|aloo|carrot|gajar|beetroot|radish|mooli|kanda|lehsun|adrak|ginger)\b/.test(
    lower
  );
  const jain = vegetarian && !isJainRestricted;

  let affordabilityTier: 'budget' | 'moderate' | 'premium' = 'moderate';
  if (
    /\b(dal|chana|rajma|chole|moong|rice|poha|upma|idli|dosa|roti|chapati|oats|banana|curd|dahi|chaas|soya|egg|eggs|sattu|besan|peanut|khichdi|sprouts|milk|palak|sabzi|chilla|bhurji)\b/.test(
      lower
    )
  ) {
    affordabilityTier = 'budget';
  } else if (
    /\b(salmon|whey|casein|plant protein|almond butter|hazelnut|pine nut|blueberries|avocado|quinoa|chia|dark chocolate|prawn|mutton)\b/.test(
      lower
    )
  ) {
    affordabilityTier = 'premium';
  }

  return {
    dietaryFlags: {
      vegan,
      vegetarian,
      eggetarian,
      pescatarian,
      jain,
      containsMeatOrPoultry,
      containsSeafood,
      containsEgg,
      containsDairy,
      containsHoney,
    },
    allergens,
    preparationState: inferPreparationState(name, category),
    affordabilityTier,
  };
}

export function estimateFoodFiberG(food: Partial<FoodItem>, grams?: number): number {
  if (typeof food.fiber === 'number' && Number.isFinite(food.fiber) && !grams) {
    return Number(Math.max(0, food.fiber).toFixed(1));
  }
  if (food.per100g && typeof food.per100g.fiber === 'number' && Number.isFinite(food.per100g.fiber)) {
    const g = grams || food.servingGrams || 100;
    return Number(((food.per100g.fiber * g) / 100).toFixed(1));
  }
  const scaled = scaleFoodByGrams(
    {
      id: food.id || 'tmp',
      ownerId: food.ownerId || 'system',
      name: food.name || 'Food',
      servingLabel: food.servingLabel || '100 g',
      servingGrams: food.servingGrams || 100,
      calories: food.calories || 0,
      protein: food.protein || 0,
      carbs: food.carbs || 0,
      fat: food.fat || 0,
      fiber: food.fiber,
      per100g: food.per100g,
      category: food.category,
    },
    grams || food.servingGrams || 100
  );
  return scaled.fiber;
}

export function estimateCostInrPerServing(
  affordabilityTier: 'budget' | 'moderate' | 'premium',
  calories: number
): number {
  const base =
    affordabilityTier === 'budget' ? 18 : affordabilityTier === 'moderate' ? 42 : 95;
  const calFactor = Math.max(0.6, Math.min(2.4, (calories || 180) / 220));
  return Math.round(base * calFactor);
}

export function classifyFoodIntelligence(food: FoodItem): FoodIntelligenceMeta {
  const textMeta = classifyFoodText(food.name, food.category, food.brand);
  const servingG = Math.max(1, food.servingGrams || 100);
  const fiberServing = estimateFoodFiberG(food, servingG);
  const fiberPer100g = Number(((fiberServing * 100) / servingG).toFixed(1));
  const reliabilityLabel: FoodReliabilityLabel = food.reliabilityLabel
    ? food.reliabilityLabel
    : food.verified
      ? 'verified_catalog'
      : food.ownerId === 'system'
        ? 'deterministic_estimate'
        : 'ai_estimate';
  return {
    dietaryFlags: textMeta.dietaryFlags,
    allergens: textMeta.allergens,
    fiberPer100g,
    preparationState: food.preparationState || textMeta.preparationState,
    affordabilityTier: textMeta.affordabilityTier,
    estimatedCostInrPerServing: estimateCostInrPerServing(
      textMeta.affordabilityTier,
      food.calories
    ),
    reliabilityLabel,
  };
}

export function rawVsCookedConversion(params: {
  foodName: string;
  category?: string;
  grams: number;
  fromState: PreparationState;
  toState: PreparationState;
}): {
  convertedGrams: number;
  conversionFactor: number;
  explanation: string;
} {
  const safeGrams = Math.max(1, Math.round(params.grams));
  if (params.fromState === params.toState) {
    return {
      convertedGrams: safeGrams,
      conversionFactor: 1,
      explanation: `Weight stays ${safeGrams} g (${params.toState}).`,
    };
  }
  const n = `${params.foodName} ${params.category || ''}`.toLowerCase();
  let dryToCookedFactor = 1;
  if (/\b(rice|biryani|pulao|quinoa|oats|dalia|porridge|pasta)\b/.test(n)) {
    dryToCookedFactor = 2.75;
  } else if (/\b(dal|lentil|rajma|chole|chana|moong|masoor|urad|soya|soy chunks)\b/.test(n)) {
    dryToCookedFactor = 2.55;
  } else if (/\b(chicken|mutton|fish|prawn|beef|meat|paneer|tofu)\b/.test(n)) {
    dryToCookedFactor = 0.76; // Meat loses moisture when cooked
  }

  if (dryToCookedFactor === 1) {
    return {
      convertedGrams: safeGrams,
      conversionFactor: 1,
      explanation: `${params.foodName} weight changes minimally between ${params.fromState} and ${params.toState}.`,
    };
  }

  const fromDry = params.fromState === 'raw' || params.fromState === 'dry';
  const toDry = params.toState === 'raw' || params.toState === 'dry';
  if (fromDry && params.toState === 'cooked') {
    const convertedGrams = Math.max(1, Math.round(safeGrams * dryToCookedFactor));
    return {
      convertedGrams,
      conversionFactor: dryToCookedFactor,
      explanation: `${safeGrams} g ${params.fromState} yields ~${convertedGrams} g cooked.`,
    };
  }
  if (params.fromState === 'cooked' && toDry) {
    const inv = Number((1 / dryToCookedFactor).toFixed(2));
    const convertedGrams = Math.max(1, Math.round(safeGrams * inv));
    return {
      convertedGrams,
      conversionFactor: inv,
      explanation: `${safeGrams} g cooked equals ~${convertedGrams} g ${params.toState} before cooking.`,
    };
  }
  return {
    convertedGrams: safeGrams,
    conversionFactor: 1,
    explanation: `Approximate equivalent: ${safeGrams} g.`,
  };
}

export function isTextCompatibleWithDietAndAllergies(
  name: string,
  category: string | undefined,
  prefs: UserNutritionPreferences
): { compatible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const meta = classifyFoodText(name, category);
  const diet = normalizeDietaryPreference(prefs.dietType);
  const userAllergies = normalizeAllergenList(prefs.foodAllergies);
  const dislikes = (prefs.dislikedFoods || [])
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d.length >= 2);

  if (diet === 'vegan' && !meta.dietaryFlags.vegan) {
    reasons.push('Contains animal or dairy ingredients');
  } else if (diet === 'vegetarian' && !meta.dietaryFlags.vegetarian) {
    reasons.push('Not suitable for vegetarian preference');
  } else if (diet === 'jain' && !meta.dietaryFlags.jain) {
    reasons.push('Excluded by Jain vegetarian preference');
  } else if (diet === 'eggetarian' && !meta.dietaryFlags.eggetarian) {
    reasons.push('Contains meat or seafood');
  } else if (diet === 'pescatarian' && !meta.dietaryFlags.pescatarian) {
    reasons.push('Contains poultry or meat');
  }

  for (const allergen of userAllergies) {
    if (meta.allergens.includes(allergen)) {
      const label = ALL_FOOD_ALLERGENS.find((a) => a.id === allergen)?.label || allergen;
      reasons.push(`Contains allergen: ${label}`);
    }
  }

  const lowerName = name.toLowerCase();
  for (const dislike of dislikes) {
    if (lowerName.includes(dislike)) {
      reasons.push(`Matches disliked food (${dislike})`);
    }
  }

  return { compatible: reasons.length === 0, reasons };
}

export function isFoodCompatibleWithProfile(
  food: FoodItem,
  prefs: UserNutritionPreferences
): { compatible: boolean; reasons: string[] } {
  return isTextCompatibleWithDietAndAllergies(
    `${food.name}${food.brand ? ` ${food.brand}` : ''}`,
    food.category,
    prefs
  );
}

function getSlotSuitabilityScore(food: FoodItem, slot?: MealSlot): number {
  if (!slot) return 10;
  const s = slot.toLowerCase();
  const text = `${food.name} ${food.category || ''}`.toLowerCase();
  if (s === 'breakfast' || s === 'early_morning') {
    if (/poha|upma|idli|dosa|oats|egg|omelette|chilla|paratha|milk|banana|sprouts|whey|muesli|bread/.test(text)) {
      return 18;
    }
    if (/biryani|rajma|mutton curry|butter chicken/.test(text)) return -10;
  } else if (s === 'lunch' || s === 'dinner') {
    if (/dal|rice|roti|chapati|paneer|chicken|fish|rajma|chole|khichdi|sabzi|curd|tofu|soya|bhurji|salad/.test(text)) {
      return 18;
    }
    if (/whey|ice cream|mithai|gulab jamun|chai/.test(text)) return -8;
  } else if (s === 'snack' || s === 'mid_morning' || s === 'pre_workout' || s === 'post_workout') {
    if (/sprouts|chana|makhana|fruit|banana|apple|guava|curd|yogurt|whey|plant protein|buttermilk|sattu|almonds|peanuts|egg|paneer/.test(text)) {
      return 18;
    }
    if (/biryani|heavy|thali/.test(text)) return -10;
  }
  return 4;
}

function computeBudgetBonus(
  tier: 'budget' | 'moderate' | 'premium',
  costInr: number,
  budgetPref?: BudgetPreference,
  dailyFoodBudgetInr?: number
): { bonus: number; reason?: string } {
  if (budgetPref === 'budget_friendly' || (dailyFoodBudgetInr && dailyFoodBudgetInr <= 250)) {
    if (tier === 'budget') return { bonus: 18, reason: `Budget-friendly (~₹${costInr})` };
    if (tier === 'moderate') return { bonus: 4 };
    return { bonus: -18 };
  }
  if (budgetPref === 'balanced') {
    if (tier === 'budget') return { bonus: 8, reason: `Good value (~₹${costInr})` };
    if (tier === 'moderate') return { bonus: 6 };
    return { bonus: -4 };
  }
  return { bonus: 0 };
}

export function generateSmartMealRecommendations(params: {
  remainingCalories: number;
  remainingProtein: number;
  remainingCarbs: number;
  remainingFat: number;
  remainingFiber: number;
  slot?: MealSlot;
  catalogFoods: FoodItem[];
  savedMeals?: SavedMeal[];
  recipes?: Recipe[];
  mealHistory?: MealLog[];
  activeDietPlan?: DietPlan | null;
  preferences: UserNutritionPreferences;
  limit?: number;
}): SmartMealRecommendation[] {
  const limit = Math.max(1, Math.min(20, params.limit ?? 6));
  const remKcal = Math.max(120, Math.round(params.remainingCalories || 450));
  const remProt = Math.max(0, Math.round(params.remainingProtein || 25));
  const remFiber = Math.max(0, Math.round(params.remainingFiber || 6));

  const recentCounts = new Map<string, number>();
  for (const m of params.mealHistory || []) {
    const key = m.foodName.toLowerCase();
    recentCounts.set(key, (recentCounts.get(key) || 0) + 1);
  }

  const activePlanTexts = (params.activeDietPlan?.days || [])
    .flatMap((d) => d.meals)
    .filter((m) => !params.slot || m.slot === params.slot)
    .map((m) => m.summary.toLowerCase());

  const pantryTokens = (params.preferences.availableIngredients || [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);

  const candidates: SmartMealRecommendation[] = [];

  // 1. Saved Meals & Recipes that are diet/allergy-safe
  for (const sm of params.savedMeals || []) {
    const itemsSafe = (sm.items || []).every(
      (it) => isTextCompatibleWithDietAndAllergies(it.foodName, undefined, params.preferences).compatible
    );
    if (!itemsSafe) continue;
    const fiber = Number(
      (
        sm.totalFiber ??
        (sm.items || []).reduce(
          (sum, it) =>
            sum +
            (it.fiber ??
              estimateFoodFiberG({
                name: it.foodName,
                servingLabel: it.servingLabel,
                servingGrams: it.grams || 100,
                calories: it.calories,
                protein: it.protein,
                carbs: it.carbs,
                fat: it.fat,
              })),
          0
        )
      ).toFixed(1)
    );
    const ratioPenalty = Math.abs(sm.totalCalories - Math.min(remKcal, 600)) / Math.max(200, remKcal);
    const proteinHelp = remProt > 0 ? Math.min(25, (sm.totalProtein / remProt) * 20) : 5;
    const fiberHelp = remFiber > 0 ? Math.min(12, (fiber / remFiber) * 10) : 2;
    const slotBonus = params.slot && sm.defaultSlot === params.slot ? 28 : 8;
    const usesPantry = pantryTokens.some(
      (tok) =>
        sm.name.toLowerCase().includes(tok) ||
        (sm.items || []).some((it) => it.foodName.toLowerCase().includes(tok))
    );
    const pantryBoost = usesPantry ? 18 : 0;
    const score = Math.round(78 + proteinHelp + fiberHelp + slotBonus + pantryBoost - ratioPenalty * 20);
    const reasons: string[] = ['Your saved meal preset'];
    if (usesPantry) reasons.push('Uses ingredients you have');
    if (sm.totalProtein >= 18 && remProt >= 15) reasons.push(`Closes ${Math.min(sm.totalProtein, remProt)}g protein gap`);
    if (fiber >= 4 && remFiber >= 4) reasons.push(`Adds ${fiber}g fiber`);

    candidates.push({
      id: `rec-saved-${sm.id}`,
      kind: 'saved_meal',
      savedMealId: sm.id,
      name: sm.name,
      servingLabel: `${sm.items.length} item${sm.items.length > 1 ? 's' : ''}`,
      calories: sm.totalCalories,
      protein: sm.totalProtein,
      carbs: sm.totalCarbs,
      fat: sm.totalFat,
      fiber,
      preparationState: 'cooked',
      reliabilityLabel: 'deterministic_estimate',
      verified: false,
      isEstimate: false,
      affordabilityTier: 'moderate',
      score,
      reasons: reasons.slice(0, 3),
      usesAvailableIngredients: usesPantry,
    });
  }

  for (const r of params.recipes || []) {
    const safeCheck = isTextCompatibleWithDietAndAllergies(
      `${r.title} ${(r.ingredients || []).join(' ')}`,
      (r.tags || []).join(' '),
      params.preferences
    );
    if (!safeCheck.compatible) continue;
    const fiber = estimateFoodFiberG({
      name: r.title,
      servingLabel: '1 serving',
      servingGrams: 250,
      calories: r.calories,
      protein: r.protein,
      carbs: r.carbs,
      fat: r.fat,
    });
    const ratioPenalty = Math.abs(r.calories - Math.min(remKcal, 550)) / Math.max(200, remKcal);
    const proteinHelp = remProt > 0 ? Math.min(24, (r.protein / remProt) * 20) : 6;
    const score = Math.round(54 + proteinHelp - ratioPenalty * 22);
    candidates.push({
      id: `rec-recipe-${r.id}`,
      kind: 'recipe',
      recipeId: r.id,
      name: r.title,
      servingLabel: `1 serving`,
      calories: r.calories,
      protein: r.protein,
      carbs: r.carbs,
      fat: r.fat,
      fiber,
      preparationState: 'cooked',
      reliabilityLabel: 'deterministic_estimate',
      verified: false,
      isEstimate: false,
      affordabilityTier: 'moderate',
      score,
      reasons: [
        'Recipe library match',
        ...(r.protein >= 18 ? [`High protein (${r.protein}g)`] : []),
      ],
    });
  }

  // 2. Catalog foods with deterministic portion scaling to remaining macros
  for (const food of params.catalogFoods) {
    if (food.calories <= 15 && food.protein < 3) continue; // skip zero-calorie drinks/spices as standalone meal picks
    if ((food.category || '').toLowerCase().includes('oil') || (food.category || '').toLowerCase() === 'sweets') {
      continue;
    }
    const safe = isFoodCompatibleWithProfile(food, params.preferences);
    if (!safe.compatible) continue;

    const meta = classifyFoodIntelligence(food);
    // Smartly scale between 0.75x and 1.75x of base serving to fit remaining calories sensibly
    const desiredKcal = Math.max(120, Math.min(remKcal, 520));
    const baseServingG = Math.max(15, food.servingGrams || 100);
    const rawRatio = desiredKcal / Math.max(40, food.calories);
    const clampedRatio = Math.max(0.75, Math.min(1.75, Math.round(rawRatio * 4) / 4));
    const targetGrams = Math.max(15, Math.round(baseServingG * clampedRatio));
    const scaled = scaleFoodByGrams(food, targetGrams);

    if (scaled.calories > remKcal + 120 && remKcal >= 180) continue;

    const slotScore = getSlotSuitabilityScore(food, params.slot);
    if (slotScore < 0) continue;

    const proteinScore =
      remProt >= 12
        ? Math.min(28, (scaled.protein / remProt) * 24)
        : Math.min(14, scaled.protein * 0.7);
    const fiberScore =
      remFiber >= 4
        ? Math.min(16, (scaled.fiber / remFiber) * 14)
        : Math.min(6, scaled.fiber);
    const calFit = Math.max(
      0,
      20 - Math.round((Math.abs(scaled.calories - desiredKcal) / Math.max(150, desiredKcal)) * 20)
    );

    const isPantryMatch = pantryTokens.some((tok) => food.name.toLowerCase().includes(tok));
    const pantryBonus = isPantryMatch ? 18 : 0;

    const histHits = recentCounts.get(food.name.toLowerCase()) || 0;
    const historyBonus = (food.isFavorite ? 8 : 0) + Math.min(8, histHits * 2);

    const matchesDietPlan = activePlanTexts.some(
      (pt) =>
        pt.includes(food.name.toLowerCase().split('(')[0].trim()) ||
        food.name.toLowerCase().includes(pt.split('+')[0].trim())
    );
    const planBonus = matchesDietPlan ? 14 : 0;
    const verifiedBonus = food.verified ? 6 : 2;
    const budgetCheck = computeBudgetBonus(
      meta.affordabilityTier,
      meta.estimatedCostInrPerServing,
      params.preferences.budgetPreference,
      params.preferences.dailyFoodBudgetInr
    );

    const score = Math.round(
      24 +
        slotScore +
        proteinScore +
        fiberScore +
        calFit +
        pantryBonus +
        historyBonus +
        planBonus +
        verifiedBonus +
        budgetCheck.bonus
    );

    const reasons: string[] = [];
    if (matchesDietPlan) reasons.push('Aligned with active diet plan');
    if (isPantryMatch) reasons.push('Uses ingredients you have');
    if (scaled.protein >= 15 && remProt >= 12) reasons.push(`+${scaled.protein}g protein`);
    if (scaled.fiber >= 4 && remFiber >= 4) reasons.push(`+${scaled.fiber}g fiber`);
    if (budgetCheck.reason) reasons.push(budgetCheck.reason);
    if (reasons.length === 0) {
      reasons.push(food.verified ? 'Verified catalog nutrition' : 'Fits remaining macros');
    }

    const servingLabel =
      clampedRatio === 1
        ? food.servingLabel
        : `${targetGrams} g (${meta.preparationState})`;

    candidates.push({
      id: `rec-food-${food.id}`,
      kind: 'catalog_food',
      foodId: food.id,
      name: food.name,
      servingLabel,
      grams: targetGrams,
      calories: scaled.calories,
      protein: scaled.protein,
      carbs: scaled.carbs,
      fat: scaled.fat,
      fiber: scaled.fiber,
      preparationState: meta.preparationState,
      reliabilityLabel: meta.reliabilityLabel,
      verified: Boolean(food.verified),
      isEstimate: !food.verified,
      affordabilityTier: meta.affordabilityTier,
      estimatedCostInr: meta.estimatedCostInrPerServing,
      score,
      reasons: reasons.slice(0, 3),
      matchesDietPlan,
      usesAvailableIngredients: isPantryMatch,
    });
  }

  // Deduplicate by lowercase name and take highest-scoring options
  const seen = new Set<string>();
  const sorted = candidates
    .sort((a, b) => b.score - a.score)
    .filter((c) => {
      const k = c.name.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  return sorted.slice(0, limit);
}

export function findSmartMealSubstitutions(params: {
  sourceName: string;
  targetCalories: number;
  targetProtein: number;
  targetCarbs?: number;
  targetFat?: number;
  targetFiber?: number;
  slot?: MealSlot;
  catalogFoods: FoodItem[];
  preferences: UserNutritionPreferences;
  limit?: number;
}): MealSubstitutionCandidate[] {
  const limit = Math.max(1, Math.min(12, params.limit ?? 5));
  const targetKcal = Math.max(60, Math.round(params.targetCalories || 300));
  const targetProtein = Math.max(0, Math.round(params.targetProtein || 15));
  const targetCarbs = Math.max(0, Math.round(params.targetCarbs ?? targetKcal * 0.45 / 4));
  const targetFat = Math.max(0, Math.round(params.targetFat ?? targetKcal * 0.25 / 9));
  const targetFiber = Math.max(0, Math.round(params.targetFiber ?? 4));
  const srcLower = params.sourceName.trim().toLowerCase();

  const results: MealSubstitutionCandidate[] = [];

  for (const food of params.catalogFoods) {
    if (food.name.toLowerCase() === srcLower) continue;
    if (food.calories <= 20) continue;
    if ((food.category || '').toLowerCase().includes('oil')) continue;

    const safe = isFoodCompatibleWithProfile(food, params.preferences);
    if (!safe.compatible) continue;

    const meta = classifyFoodIntelligence(food);
    const baseG = Math.max(15, food.servingGrams || 100);
    // Scale portion so calories closely match targetCalories within realistic range (0.5x to 2.25x)
    const idealRatio = targetKcal / Math.max(40, food.calories);
    const clampedRatio = Math.max(0.5, Math.min(2.25, Math.round(idealRatio * 4) / 4));
    const grams = Math.max(15, Math.round(baseG * clampedRatio));
    const scaled = scaleFoodByGrams(food, grams);

    const calDiffPct = Math.abs(scaled.calories - targetKcal) / Math.max(80, targetKcal);
    const protDiffPct = Math.abs(scaled.protein - targetProtein) / Math.max(8, targetProtein);
    const carbDiffPct = Math.abs(scaled.carbs - targetCarbs) / Math.max(15, targetCarbs);
    const fatDiffPct = Math.abs(scaled.fat - targetFat) / Math.max(6, targetFat);
    const fiberDiffPct = Math.abs(scaled.fiber - targetFiber) / Math.max(4, targetFiber);

    // Weighted similarity score (calories & protein weigh highest)
    const rawPenalty =
      calDiffPct * 38 +
      protDiffPct * 34 +
      carbDiffPct * 12 +
      fatDiffPct * 10 +
      fiberDiffPct * 6;

    const slotAdj = params.slot ? getSlotSuitabilityScore(food, params.slot) * 0.35 : 0;
    const budgetCheck = computeBudgetBonus(
      meta.affordabilityTier,
      meta.estimatedCostInrPerServing,
      params.preferences.budgetPreference,
      params.preferences.dailyFoodBudgetInr
    );
    const verifiedBoost = food.verified ? 4 : 0;
    const similarityScore = Math.max(
      10,
      Math.min(99, Math.round(96 - rawPenalty + slotAdj + budgetCheck.bonus * 0.4 + verifiedBoost))
    );

    const pDelta = Math.round(scaled.protein - targetProtein);
    const cDelta = Math.round(scaled.calories - targetKcal);
    const fDelta = Number((scaled.fiber - targetFiber).toFixed(1));
    const macroDeltaSummary = `${cDelta >= 0 ? '+' : ''}${cDelta} kcal · ${pDelta >= 0 ? '+' : ''}${pDelta}g protein · ${fDelta >= 0 ? '+' : ''}${fDelta}g fiber`;

    const reasons: string[] = [];
    if (Math.abs(pDelta) <= 4) reasons.push('Close protein match');
    else if (pDelta > 4) reasons.push(`+${pDelta}g higher protein`);
    if (Math.abs(cDelta) <= 45) reasons.push('Comparable calories');
    if (scaled.fiber >= Math.max(3, targetFiber)) reasons.push(`Strong fiber (${scaled.fiber}g)`);
    if (budgetCheck.reason) reasons.push(budgetCheck.reason);

    results.push({
      id: `sub-${food.id}`,
      foodId: food.id,
      name: food.name,
      servingLabel: clampedRatio === 1 ? food.servingLabel : `${grams} g (${meta.preparationState})`,
      grams,
      calories: scaled.calories,
      protein: scaled.protein,
      carbs: scaled.carbs,
      fat: scaled.fat,
      fiber: scaled.fiber,
      similarityScore,
      macroDeltaSummary,
      affordabilityTier: meta.affordabilityTier,
      estimatedCostInr: meta.estimatedCostInrPerServing,
      preparationState: meta.preparationState,
      reliabilityLabel: meta.reliabilityLabel,
      verified: Boolean(food.verified),
      isEstimate: !food.verified,
      reasons: reasons.slice(0, 3),
    });
  }

  return results
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, limit);
}

export function substituteSavedMeal(params: {
  savedMeal: SavedMeal;
  catalogFoods: FoodItem[];
  preferences: UserNutritionPreferences;
}): {
  compatibleOriginal: boolean;
  replacedCount: number;
  items: {
    originalName: string;
    replacementName: string;
    wasReplaced: boolean;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    grams?: number;
    servingLabel: string;
    foodId?: string;
  }[];
  totalCalories: number;
  totalProtein: number;
  totalCarbs: number;
  totalFat: number;
  totalFiber: number;
} {
  let replacedCount = 0;
  const items = params.savedMeal.items.map((item) => {
    const check = isTextCompatibleWithDietAndAllergies(
      item.foodName,
      undefined,
      params.preferences
    );
    const origFiber =
      item.fiber ??
      estimateFoodFiberG({
        name: item.foodName,
        servingLabel: item.servingLabel,
        servingGrams: item.grams || 100,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
      });

    if (check.compatible) {
      return {
        originalName: item.foodName,
        replacementName: item.foodName,
        wasReplaced: false,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        fiber: origFiber,
        grams: item.grams,
        servingLabel: item.servingLabel,
        foodId: item.foodId,
      };
    }

    const subs = findSmartMealSubstitutions({
      sourceName: item.foodName,
      targetCalories: item.calories,
      targetProtein: item.protein,
      targetCarbs: item.carbs,
      targetFat: item.fat,
      targetFiber: origFiber,
      slot: params.savedMeal.defaultSlot,
      catalogFoods: params.catalogFoods,
      preferences: params.preferences,
      limit: 1,
    });
    if (subs[0]) {
      replacedCount += 1;
      return {
        originalName: item.foodName,
        replacementName: subs[0].name,
        wasReplaced: true,
        calories: subs[0].calories,
        protein: subs[0].protein,
        carbs: subs[0].carbs,
        fat: subs[0].fat,
        fiber: subs[0].fiber,
        grams: subs[0].grams,
        servingLabel: subs[0].servingLabel,
        foodId: subs[0].foodId,
      };
    }

    return {
      originalName: item.foodName,
      replacementName: item.foodName,
      wasReplaced: false,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
      fiber: origFiber,
      grams: item.grams,
      servingLabel: item.servingLabel,
      foodId: item.foodId,
    };
  });

  return {
    compatibleOriginal: replacedCount === 0,
    replacedCount,
    items,
    totalCalories: items.reduce((s, i) => s + i.calories, 0),
    totalProtein: items.reduce((s, i) => s + i.protein, 0),
    totalCarbs: items.reduce((s, i) => s + i.carbs, 0),
    totalFat: items.reduce((s, i) => s + i.fat, 0),
    totalFiber: Number(items.reduce((s, i) => s + i.fiber, 0).toFixed(1)),
  };
}

export function analyzeNutritionIntelligence(params: {
  mealLogs: MealLog[];
  profile: Partial<UserProfile>;
  activeDietPlan?: DietPlan | null;
  referenceDates?: string[];
  windowDays?: number;
}): NutritionIntelligenceReport {
  const windowDays = Math.max(3, Math.min(30, params.windowDays ?? 7));
  const calTarget = Math.max(1000, params.profile.calorieTarget || 2000);
  const protTarget = Math.max(40, params.profile.proteinTarget || 120);
  const fiberTarget = Math.max(15, params.profile.fiberTargetG || 28);

  const dates =
    params.referenceDates && params.referenceDates.length > 0
      ? params.referenceDates.slice(0, windowDays)
      : Array.from(new Set(params.mealLogs.map((l) => l.logDate))).sort().slice(-windowDays);

  const activeLogs = params.mealLogs.filter((l) => l.status !== 'skipped');

  interface DayStat {
    date: string;
    kcal: number;
    protein: number;
    fiber: number;
    slots: Set<string>;
    itemCount: number;
    estimateCount: number;
    eveningKcal: number;
    morningLogged: boolean;
    swappedCount: number;
  }

  const dayMap = new Map<string, DayStat>();
  for (const d of dates) {
    dayMap.set(d, {
      date: d,
      kcal: 0,
      protein: 0,
      fiber: 0,
      slots: new Set<string>(),
      itemCount: 0,
      estimateCount: 0,
      eveningKcal: 0,
      morningLogged: false,
      swappedCount: 0,
    });
  }

  for (const log of activeLogs) {
    if (dates.length > 0 && !dayMap.has(log.logDate)) continue;
    const stat = dayMap.get(log.logDate) || {
      date: log.logDate,
      kcal: 0,
      protein: 0,
      fiber: 0,
      slots: new Set<string>(),
      itemCount: 0,
      estimateCount: 0,
      eveningKcal: 0,
      morningLogged: false,
      swappedCount: 0,
    };
    stat.kcal += Number(log.calories) || 0;
    stat.protein += Number(log.protein) || 0;
    stat.fiber +=
      typeof log.fiber === 'number'
        ? log.fiber
        : estimateFoodFiberG({
            name: log.foodName,
            servingLabel: log.servingLabel,
            calories: log.calories,
            protein: log.protein,
            carbs: log.carbs,
            fat: log.fat,
          });
    stat.slots.add(log.mealSlot);
    stat.itemCount += 1;
    if (log.isEstimate) stat.estimateCount += 1;
    if (log.status === 'swapped') stat.swappedCount += 1;
    if (log.mealSlot === 'dinner' || log.mealSlot === 'bedtime') {
      stat.eveningKcal += Number(log.calories) || 0;
    }
    if (log.mealSlot === 'breakfast' || log.mealSlot === 'early_morning') {
      stat.morningLogged = true;
    }
    dayMap.set(log.logDate, stat);
  }

  const dayStats = Array.from(dayMap.values());
  const analyzedDays = Math.max(dates.length, dayStats.length);

  // Key distinction: incomplete/sparse days vs complete/well-logged days
  // A day is well-logged ONLY if user logged >=2 distinct meal slots AND >=45% of calorieTarget (or >=3 slots).
  const wellLogged: DayStat[] = [];
  const sparseLogged: DayStat[] = [];
  let unloggedDays = 0;

  for (const d of dayStats) {
    if (d.itemCount === 0) {
      unloggedDays += 1;
    } else if ((d.slots.size >= 2 && d.kcal >= calTarget * 0.45) || d.slots.size >= 3) {
      wellLogged.push(d);
    } else {
      sparseLogged.push(d);
    }
  }

  const loggingReliability: 'high' | 'moderate' | 'sparse' =
    wellLogged.length >= Math.max(4, Math.ceil(analyzedDays * 0.6))
      ? 'high'
      : wellLogged.length >= 2
        ? 'moderate'
        : 'sparse';

  const avgCaloriesCompleteDays =
    wellLogged.length > 0
      ? Math.round(wellLogged.reduce((s, d) => s + d.kcal, 0) / wellLogged.length)
      : 0;
  const avgProteinCompleteDays =
    wellLogged.length > 0
      ? Math.round(wellLogged.reduce((s, d) => s + d.protein, 0) / wellLogged.length)
      : 0;
  const avgFiberCompleteDays =
    wellLogged.length > 0
      ? Number((wellLogged.reduce((s, d) => s + d.fiber, 0) / wellLogged.length).toFixed(1))
      : 0;

  let calorieVariancePct = 0;
  if (wellLogged.length >= 2 && avgCaloriesCompleteDays > 0) {
    const variance =
      wellLogged.reduce((s, d) => s + Math.pow(d.kcal - avgCaloriesCompleteDays, 2), 0) /
      wellLogged.length;
    calorieVariancePct = Math.round((Math.sqrt(variance) / avgCaloriesCompleteDays) * 100);
  }

  // Diet plan adherence check
  let adherenceRatePct: number | null = null;
  let deviationDaysCount = 0;
  if (params.activeDietPlan && params.activeDietPlan.days.length > 0 && wellLogged.length > 0) {
    const planTarget = params.activeDietPlan.targetKcal || calTarget;
    const withinRangeDays = wellLogged.filter(
      (d) => Math.abs(d.kcal - planTarget) <= planTarget * 0.2 && d.swappedCount <= 1
    ).length;
    deviationDaysCount = wellLogged.filter(
      (d) => Math.abs(d.kcal - planTarget) > planTarget * 0.25 || d.swappedCount >= 2
    ).length;
    adherenceRatePct = Math.round((withinRangeDays / wellLogged.length) * 100);
  }

  const insights: NutritionIntelligenceInsight[] = [];

  if (sparseLogged.length > 0 || unloggedDays >= Math.ceil(analyzedDays * 0.5)) {
    insights.push({
      id: 'insight-incomplete-logging',
      category: 'incomplete_logging',
      severity: 'info',
      title: `Incomplete food logging on ${sparseLogged.length + unloggedDays} of ${analyzedDays} day${analyzedDays === 1 ? '' : 's'}`,
      detail:
        sparseLogged.length > 0
          ? `${sparseLogged.length} day${sparseLogged.length > 1 ? 's have' : ' has'} only partial entries (<2 meals or <45% calories). Apparent low calories/protein on those days reflect missing logs rather than true undereating.`
          : 'Too few complete logged days yet to evaluate true calorie or protein trends accurately.',
      actionHint: 'Log all main meals for 3+ full days or use Quick Add for recurring staples.',
      isLoggingArtifact: true,
    });
  }

  // Only diagnose real nutritional deficits from well-logged days!
  if (wellLogged.length >= 2) {
    const lowProteinDays = wellLogged.filter((d) => d.protein < protTarget * 0.78).length;
    if (lowProteinDays >= Math.ceil(wellLogged.length * 0.5)) {
      insights.push({
        id: 'insight-low-protein',
        category: 'low_protein',
        severity: 'warning',
        title: `Repeatedly low protein on full logged days (${avgProteinCompleteDays}g vs ${protTarget}g target)`,
        detail: `${lowProteinDays} of ${wellLogged.length} completely logged days fell below 78% of your ${protTarget}g protein goal.`,
        actionHint: 'Add paneer/tofu, dal + soya/egg whites, curd, or a whey/plant shake to Lunch or Snack.',
        isLoggingArtifact: false,
      });
    }

    const lowFiberDays = wellLogged.filter((d) => d.fiber < fiberTarget * 0.7).length;
    if (lowFiberDays >= Math.ceil(wellLogged.length * 0.5)) {
      insights.push({
        id: 'insight-low-fiber',
        category: 'low_fiber',
        severity: 'warning',
        title: `Low fiber intake (${avgFiberCompleteDays}g vs ${fiberTarget}g target)`,
        detail: `Across well-logged days, fiber averaged ${avgFiberCompleteDays}g/day — increasing veggies, dals, seeds, or whole grains helps satiety and digestion.`,
        actionHint: 'Include 1 tbsp chia/flax, whole-wheat roti/millet, sprouts, or sabzi daily.',
        isLoggingArtifact: false,
      });
    }

    if (calorieVariancePct >= 22) {
      insights.push({
        id: 'insight-inconsistent-calories',
        category: 'inconsistent_calories',
        severity: 'warning',
        title: `Inconsistent daily calories (${calorieVariancePct}% day-to-day swing)`,
        detail: `Even across completely logged days, calorie intake swung notably around ${avgCaloriesCompleteDays} kcal.`,
        actionHint: 'Standardize 1–2 anchor meals (like breakfast & snack) to steady weekly intake.',
        isLoggingArtifact: false,
      });
    }

    if (adherenceRatePct !== null && adherenceRatePct < 60) {
      insights.push({
        id: 'insight-poor-adherence',
        category: 'poor_adherence',
        severity: 'warning',
        title: `Low diet plan adherence (${adherenceRatePct}% on-target days)`,
        detail: `${deviationDaysCount} logged day${deviationDaysCount === 1 ? '' : 's'} deviated significantly from your active plan calories or required multiple swaps.`,
        actionHint: 'Use Smart Substitutions on meals that feel hard to follow or ask your coach to adjust.',
        isLoggingArtifact: false,
      });
    } else if (deviationDaysCount >= 2) {
      insights.push({
        id: 'insight-excessive-deviation',
        category: 'excessive_deviation',
        severity: 'warning',
        title: `${deviationDaysCount} high-deviation day${deviationDaysCount === 1 ? '' : 's'} detected`,
        detail: `Several full days differed by more than 25% from your prescribed plan target.`,
        actionHint: 'Plan realistic swaps beforehand when dining out or short on prep time.',
        isLoggingArtifact: false,
      });
    }

    const breakfastSkippedDays = wellLogged.filter((d) => !d.morningLogged).length;
    const lateHeavyDays = wellLogged.filter((d) => d.eveningKcal >= d.kcal * 0.55).length;
    if (breakfastSkippedDays >= Math.ceil(wellLogged.length * 0.6) && lateHeavyDays >= 1) {
      insights.push({
        id: 'insight-logging-pattern',
        category: 'logging_pattern',
        severity: 'info',
        title: 'Evening-heavy eating pattern detected',
        detail: `Most calories are concentrated at dinner (${lateHeavyDays} days >=55% at night) while breakfast is skipped.`,
        actionHint: 'Shift 20–25g protein earlier in the day to curb late-evening hunger.',
        isLoggingArtifact: false,
      });
    }
  }

  if (insights.length === 0 && wellLogged.length >= 2) {
    insights.push({
      id: 'insight-on-track',
      category: 'on_track',
      severity: 'positive',
      title: 'Nutrition & logging consistency look solid',
      detail: `Well-logged days average ${avgCaloriesCompleteDays} kcal, ${avgProteinCompleteDays}g protein, and ${avgFiberCompleteDays}g fiber.`,
      actionHint: 'Keep logging complete days consistently for accurate weekly calibration.',
      isLoggingArtifact: false,
    });
  }

  return {
    analyzedDays,
    wellLoggedDays: wellLogged.length,
    sparseLoggedDays: sparseLogged.length,
    unloggedDays,
    loggingReliability,
    avgCaloriesCompleteDays,
    avgProteinCompleteDays,
    avgFiberCompleteDays,
    calorieVariancePct,
    adherenceRatePct,
    deviationDaysCount,
    insights,
  };
}

export function isTrainerAssignedDietPlan(plan: DietPlan, userId?: string): boolean {
  if (plan.isTemplate) return false;
  if (plan.versionMeta?.source === 'trainer') return true;
  if (plan.trainerId && plan.trainerId !== '' && (!userId || plan.trainerId !== userId || plan.clientId === userId)) {
    return plan.trainerId !== plan.ownerId || (Boolean(userId) && plan.clientId === userId && plan.trainerId !== userId);
  }
  return false;
}

export function resolveEffectiveDietPlan(
  dietPlans: DietPlan[],
  userId?: string
): {
  activePlan: DietPlan | null;
  isTrainerAssigned: boolean;
  editPermission: TrainerEditPermission;
  trainerOverrodeIndividualPlans: boolean;
  individualPlans: DietPlan[];
} {
  const nonTemplateActive = dietPlans.filter((d) => !d.isTemplate && d.status === 'active');
  const trainerActive = nonTemplateActive.find((d) => isTrainerAssignedDietPlan(d, userId));
  const individualActive = nonTemplateActive.filter((d) => !isTrainerAssignedDietPlan(d, userId));

  if (trainerActive) {
    return {
      activePlan: trainerActive,
      isTrainerAssigned: true,
      editPermission: trainerActive.trainerPermissions?.clientCanEdit || 'swaps_only',
      trainerOverrodeIndividualPlans: individualActive.length > 0,
      individualPlans: individualActive,
    };
  }

  const firstIndividual = individualActive[0] || null;
  return {
    activePlan: firstIndividual,
    isTrainerAssigned: false,
    editPermission: 'editable',
    trainerOverrodeIndividualPlans: false,
    individualPlans: individualActive,
  };
}
