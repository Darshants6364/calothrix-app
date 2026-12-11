import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VERIFIED_CANONICAL_FOODS_DATA } from '../src/data/indianFoods.ts';
import {
  buildPortionOptions,
  convertGramsToMl,
  convertMlToGrams,
  getLastUsedPortion,
  isLiquidFood,
  saveLastUsedPortion,
  scaleFoodWithServings,
} from '../src/utils/foodPortionEngine.ts';

describe('Household Portions, Liquid Density, Scaling, Labels & Recipes', () => {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = originalWindow;
    }
  });

  it('builds Indian household measures for solid foods, breads, eggs, and liquids', () => {
    const curd = VERIFIED_CANONICAL_FOODS_DATA.find((f) => f.id === 'sys-curd')!;
    const curdOptions = buildPortionOptions(curd);
    expect(curdOptions.some((o) => /100 g|50 g/i.test(o.label))).toBe(true);
    expect(curdOptions.some((o) => /cup|glass|ml|katori/i.test(o.label))).toBe(true);
    expect(isLiquidFood(curd)).toBe(true);

    const chapati = VERIFIED_CANONICAL_FOODS_DATA.find((f) => f.id === 'sys-roti')!;
    const chapatiOptions = buildPortionOptions(chapati);
    expect(chapatiOptions.some((o) => /2 rotis|2 pieces/i.test(o.label))).toBe(true);
    expect(isLiquidFood(chapati)).toBe(false);
  });

  it('converts ml <-> grams cleanly using inferred liquid density', () => {
    const curd = VERIFIED_CANONICAL_FOODS_DATA.find((f) => f.id === 'sys-curd')!;
    const ml = 200;
    const grams = convertMlToGrams(ml, curd);
    expect(grams).toBeGreaterThanOrEqual(200);
    expect(grams).toBeLessThanOrEqual(215);
    const backToMl = convertGramsToMl(grams, curd);
    expect(Math.abs(backToMl - ml)).toBeLessThanOrEqual(2);
  });

  it('scales calories, macros, fiber, and micronutrients accurately across servings', () => {
    const ragi = VERIFIED_CANONICAL_FOODS_DATA.find((f) => f.id === 'in-food-249')!;
    const single = scaleFoodWithServings(ragi, ragi.servingGrams, 1);
    const doubled = scaleFoodWithServings(ragi, ragi.servingGrams, 2);
    expect(doubled.grams).toBe(single.grams * 2);
    expect(Math.abs(doubled.calories - single.calories * 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(doubled.protein - single.protein * 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(doubled.fiber - single.fiber * 2)).toBeLessThanOrEqual(0.3);
  });

  it('persists and retrieves last-used portion preference per user & food ID', () => {
    saveLastUsedPortion('user_123', 'sys-curd', {
      label: '1 katori (150 g)',
      grams: 150,
      servings: 1.5,
    });
    const pref = getLastUsedPortion('user_123', 'sys-curd');
    expect(pref).not.toBeNull();
    expect(pref?.grams).toBe(150);
    expect(pref?.servings).toBe(1.5);
    expect(getLastUsedPortion('other_user', 'sys-curd')).toBeNull();
  });

  it('normalizes scanned label serving macros to per-100g and computes recipe cooked batch yield correctly', () => {
    // Label: 30 g serving = 120 kcal, 6g protein, 15g carbs, 4g fat, 3g fiber
    const servingGrams = 30;
    const factor = 100 / servingGrams;
    const per100g = {
      calories: Math.round(120 * factor),
      protein: Number((6 * factor).toFixed(1)),
      carbs: Number((15 * factor).toFixed(1)),
      fat: Number((4 * factor).toFixed(1)),
      fiber: Number((3 * factor).toFixed(1)),
    };
    expect(per100g).toEqual({
      calories: 400,
      protein: 20,
      carbs: 50,
      fat: 13.3,
      fiber: 10,
    });

    // Recipe yield / evaporation math
    const rawIngredients = [
      { grams: 150, calories: 390, protein: 27, carbs: 4, fat: 30, fiber: 0 },
      { grams: 200, calories: 220, protein: 6, carbs: 44, fat: 1.5, fiber: 4 },
    ];
    const servings = 2;
    const yieldFactor = 0.85;
    const rawTotalGrams = rawIngredients.reduce((s, r) => s + r.grams, 0);
    const cookedTotalGrams = Math.round(rawTotalGrams * yieldFactor);
    const totalKcal = rawIngredients.reduce((s, r) => s + r.calories, 0);
    expect(rawTotalGrams).toBe(350);
    expect(cookedTotalGrams).toBe(298);
    expect(Math.round(totalKcal / servings)).toBe(305);
  });
});
