import type { FoodHouseholdMeasure, FoodItem, FoodMicronutrients } from '../types/calotrix.ts';
import { scaleFoodByGrams } from '../data/indianFoods.ts';

export interface ResolvedPortionOption {
  label: string;
  grams: number;
  isVolumeMl?: boolean;
  mlAmount?: number;
  densityGPerMl?: number;
}

export interface ScaledFoodNutrition {
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  micronutrients?: FoodMicronutrients;
}

const LAST_PORTION_STORAGE_KEY = 'calothrix_last_portions_v1';

const LIQUID_DENSITY_RULES: Array<[RegExp, number]> = [
  [/\b(oil|ghee|mustard|olive oil|coconut oil)\b/i, 0.91],
  [/\bhoney\b/i, 1.42],
  [/\b(curd|dahi|yogurt|lassi|shrikhand)\b/i, 1.04],
  [/\b(milk|chaas|buttermilk|shake|smoothie)\b/i, 1.03],
  [/\b(sambar|rasam|dal|curry|soup|kadhi|coffee|tea|chai|juice|water|cola|soda)\b/i, 1.0],
];

export function inferFoodDensityGPerMl(food: Pick<FoodItem, 'name' | 'category'>): number | null {
  const hay = `${food.name} ${food.category || ''}`;
  for (const [pattern, density] of LIQUID_DENSITY_RULES) {
    if (pattern.test(hay)) return density;
  }
  return null;
}

export function isLiquidFood(food: Pick<FoodItem, 'name' | 'category' | 'servingLabel'>): boolean {
  if (inferFoodDensityGPerMl(food) !== null) return true;
  return /\bml\b|\bliter\b|\blitre\b/i.test(food.servingLabel || '');
}

export function buildPortionOptions(food: FoodItem): ResolvedPortionOption[] {
  const options: ResolvedPortionOption[] = [];
  const seen = new Set<string>();
  const density = inferFoodDensityGPerMl(food) ?? undefined;
  const liquid = isLiquidFood(food);

  const pushUnique = (label: string, grams: number, isVolumeMl?: boolean, mlAmount?: number) => {
    const cleanG = Math.max(1, Math.round(grams));
    const key = `${label.toLowerCase().trim()}__${cleanG}`;
    if (seen.has(key)) return;
    seen.add(key);
    options.push({
      label: label.trim(),
      grams: cleanG,
      ...(isVolumeMl ? { isVolumeMl: true, mlAmount: mlAmount ?? cleanG, densityGPerMl: density ?? 1 } : {}),
    });
  };

  // 1. Default serving first
  const defaultGrams = Math.max(1, Math.round(food.servingGrams || 100));
  pushUnique(food.servingLabel || `${defaultGrams} g`, defaultGrams);

  // 2. Existing household measures on food
  for (const m of food.householdMeasures || []) {
    pushUnique(m.label, m.grams);
  }

  // 3. Category & dish-aware standard Indian & international household measures
  const hay = `${food.name} ${food.category || ''}`.toLowerCase();
  const cat = (food.category || '').toLowerCase();

  if (/\b(roti|chapati|phulka|bhakri|paratha|naan|thepla|kulcha)\b/.test(hay) || cat.includes('bread')) {
    const unitG = defaultGrams <= 120 ? defaultGrams : 35;
    pushUnique(`1 roti / piece (${unitG} g)`, unitG);
    pushUnique(`2 rotis / pieces (${unitG * 2} g)`, unitG * 2);
    pushUnique(`3 rotis / pieces (${unitG * 3} g)`, unitG * 3);
  } else if (/\b(dosa|dose|pesarattu|uttapam|chilla|appam)\b/.test(hay)) {
    const unitG = defaultGrams <= 180 ? defaultGrams : 90;
    pushUnique(`1 dosa (${unitG} g)`, unitG);
    pushUnique(`2 dosas (${unitG * 2} g)`, unitG * 2);
  } else if (/\bidli\b/.test(hay)) {
    pushUnique('1 idli (55 g)', 55);
    pushUnique('2 idlis (110 g)', 110);
    pushUnique('3 idlis (165 g)', 165);
  } else if (/\b(egg|omelette)\b/.test(hay)) {
    pushUnique('1 egg (50 g)', 50);
    pushUnique('2 eggs (100 g)', 100);
    pushUnique('3 eggs (150 g)', 150);
  } else if (liquid || /\b(beverage|dairy|milk|chai|tea|coffee|juice|lassi|chaas|curd|yogurt)\b/.test(hay)) {
    const d = density ?? 1;
    pushUnique('1 cup (180 ml)', Math.round(180 * d), true, 180);
    pushUnique('1 glass (250 ml)', Math.round(250 * d), true, 250);
    pushUnique('100 ml', Math.round(100 * d), true, 100);
  } else if (/\b(dal|rice|pulao|biryani|khichdi|sabzi|curry|poha|upma|sambar|raita|salad|fruits?|vegetable)\b/.test(hay) || /dal|rice|curry|veg|south/.test(cat)) {
    pushUnique('1 small katori (100 g)', 100);
    pushUnique('1 katori (150 g)', 150);
    pushUnique('1 large katori (200 g)', 200);
    pushUnique('1 bowl (250 g)', 250);
  } else if (/\b(oil|ghee|butter|honey|sugar|chutney|jam|peanut butter|seeds?|nuts?)\b/.test(hay) || /oil|condiment|nut/.test(cat)) {
    pushUnique('1 tsp (5 g)', 5);
    pushUnique('1 tbsp (15 g)', 15);
    pushUnique('1 handful (28 g)', 28);
  } else {
    pushUnique('1 slice / piece (40 g)', 40);
    pushUnique('1 small katori (100 g)', 100);
    pushUnique('1 bowl (200 g)', 200);
  }

  // Always offer standard 50 g and 100 g
  pushUnique('50 g', 50);
  pushUnique('100 g', 100);

  return options.slice(0, 10);
}

export function scaleFoodWithServings(
  food: FoodItem,
  gramsPerUnit: number,
  servings = 1
): ScaledFoodNutrition {
  const totalGrams = Math.max(1, Math.round(gramsPerUnit * Math.max(0.1, servings)));
  const scaled = scaleFoodByGrams(food, totalGrams);
  return {
    grams: totalGrams,
    ...scaled,
  };
}

export function convertMlToGrams(ml: number, food: Pick<FoodItem, 'name' | 'category'>): number {
  const density = inferFoodDensityGPerMl(food) ?? 1.0;
  return Math.max(1, Math.round(Math.max(1, ml) * density));
}

export function convertGramsToMl(grams: number, food: Pick<FoodItem, 'name' | 'category'>): number {
  const density = inferFoodDensityGPerMl(food) ?? 1.0;
  return Math.max(1, Math.round(Math.max(1, grams) / density));
}

// ============================================================================
// Last-Used Portion Persistence (Per User + Per Food)
// ============================================================================

export interface SavedPortionPreference {
  label: string;
  grams: number;
  servings?: number;
  updatedAt: string;
}

function readAllPortionPrefs(): Record<string, SavedPortionPreference> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(LAST_PORTION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getLastUsedPortion(userId: string | undefined, foodId: string): SavedPortionPreference | null {
  if (!userId || !foodId) return null;
  const map = readAllPortionPrefs();
  return map[`${userId}:${foodId}`] || null;
}

export function saveLastUsedPortion(
  userId: string | undefined,
  foodId: string,
  pref: { label: string; grams: number; servings?: number }
): void {
  if (!userId || !foodId || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const map = readAllPortionPrefs();
    map[`${userId}:${foodId}`] = {
      label: pref.label,
      grams: Math.max(1, Math.round(pref.grams)),
      servings: pref.servings ?? 1,
      updatedAt: new Date().toISOString(),
    };
    // Keep cache bounded to 400 entries
    const keys = Object.keys(map);
    if (keys.length > 400) {
      keys
        .sort((a, b) => (map[a].updatedAt < map[b].updatedAt ? -1 : 1))
        .slice(0, keys.length - 350)
        .forEach((k) => delete map[k]);
    }
    window.localStorage.setItem(LAST_PORTION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatHouseholdMeasuresSummary(measures?: FoodHouseholdMeasure[]): string {
  if (!measures?.length) return '100 g';
  return measures.slice(0, 3).map((m) => m.label).join(' · ');
}
