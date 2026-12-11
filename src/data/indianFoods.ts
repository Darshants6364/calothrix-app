import type { FoodHouseholdMeasure, FoodItem, FoodMicronutrients } from '../types/calotrix.ts';
import canonicalFoodsJson from './canonicalFoods.generated.json' with { type: 'json' };
import catalogStatsJson from './catalogStats.generated.json' with { type: 'json' };

export interface CatalogReconciliationSourceStats {
  imported: number;
  verified: number;
  pending_validation: number;
  needs_review: number;
  rejected: number;
  deduplicated: number;
  kept: number;
}

export interface CatalogReconciliationStats {
  generatedAt?: string;
  sources: Record<string, CatalogReconciliationSourceStats>;
  totals: {
    raw_imported: number;
    verified: number;
    pending_validation: number;
    needs_review: number;
    rejected: number;
    deduplicated: number;
    final_canonical_count: number;
    total_aliases: number;
  };
}

export const CATALOG_RECONCILIATION_STATS =
  catalogStatsJson as CatalogReconciliationStats;

export const VERIFIED_INDIAN_FOODS_DATA: FoodItem[] =
  (canonicalFoodsJson as unknown as FoodItem[]).map((item) => ({
    ...item,
    ownerId: item.ownerId || 'system',
    verified: Boolean(item.verified),
    servingLabel: item.servingLabel || '100 g',
    servingGrams: Math.max(1, Number(item.servingGrams) || 100),
    householdMeasures: Array.isArray(item.householdMeasures)
      ? (item.householdMeasures as FoodHouseholdMeasure[])
      : [{ label: item.servingLabel || '100 g', grams: item.servingGrams || 100 }],
  }));

export const VERIFIED_CANONICAL_FOODS_DATA: FoodItem[] = VERIFIED_INDIAN_FOODS_DATA;

function inferFiberPer100g(food: FoodItem): number {
  if (food.per100g?.fiber !== undefined && Number.isFinite(food.per100g.fiber)) {
    return Math.max(0, food.per100g.fiber);
  }
  if (food.fiber !== undefined && Number.isFinite(food.fiber)) {
    const baseGrams = Math.max(1, food.servingGrams || 100);
    return Number(((food.fiber * 100) / baseGrams).toFixed(1));
  }
  const cat = (food.category || '').toLowerCase();
  const name = food.name.toLowerCase();
  if (/chia|flax|alsi|sabja|psyllium/.test(name)) return 26;
  if (/nuts|seeds|badam|almond|walnut|peanut|moongfali/.test(cat + ' ' + name)) return 8.5;
  if (/dal|legume|rajma|chole|chana|lentil|moong|masoor|urad|sprout|soya|pulse/.test(cat + ' ' + name)) {
    return /dry|raw|flour|besan|sattu/.test(name) ? 12.5 : 4.8;
  }
  if (/oats|quinoa|muesli|millet|ragi|jowar|bajra|atta/.test(name)) {
    return /cooked|masala oats/.test(name) ? 2.4 : 9.2;
  }
  if (/vegetable|sabzi|palak|spinach|broccoli|bhindi|salad|cucumber|carrot|beans|leafy/.test(cat + ' ' + name)) {
    return 3.2;
  }
  if (/fruit|apple|guava|banana|pear|papaya|berries|orange|pomegranate/.test(cat + ' ' + name)) {
    return 2.8;
  }
  if (/bread|roti|chapati|bhakri|paratha|dosa|idli|poha|rice|khichdi|cereal/.test(cat + ' ' + name)) {
    return /brown|whole|wheat|roti|chapati|bhakri|millet|ragi/.test(name) ? 3.5 : 1.1;
  }
  return 0.3;
}

export function scaleFoodByGrams(
  food: FoodItem,
  grams: number
): {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  micronutrients?: FoodMicronutrients;
} {
  const safeGrams = Math.max(1, grams);
  const fiber100 = inferFiberPer100g(food);
  const scaleFactor = safeGrams / 100;

  let scaledMicros: FoodMicronutrients | undefined;
  if (food.micronutrients && Object.keys(food.micronutrients).length > 0) {
    scaledMicros = {};
    for (const [key, val] of Object.entries(food.micronutrients)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        (scaledMicros as Record<string, number>)[key] = Number((val * scaleFactor).toFixed(2));
      }
    }
  }

  if (food.per100g) {
    return {
      calories: Math.round((food.per100g.calories * safeGrams) / 100),
      protein: Math.round((food.per100g.protein * safeGrams) / 100),
      carbs: Math.round((food.per100g.carbs * safeGrams) / 100),
      fat: Math.round((food.per100g.fat * safeGrams) / 100),
      fiber: Number(((fiber100 * safeGrams) / 100).toFixed(1)),
      ...(scaledMicros ? { micronutrients: scaledMicros } : {}),
    };
  }
  const baseGrams = Math.max(1, food.servingGrams || 100);
  const ratio = safeGrams / baseGrams;
  return {
    calories: Math.round(food.calories * ratio),
    protein: Math.round(food.protein * ratio),
    carbs: Math.round(food.carbs * ratio),
    fat: Math.round(food.fat * ratio),
    fiber: Number(((fiber100 * safeGrams) / 100).toFixed(1)),
    ...(scaledMicros ? { micronutrients: scaledMicros } : {}),
  };
}
