import { describe, expect, it } from 'vitest';
import canonicalFoodsJson from '../src/data/canonicalFoods.generated.json' with { type: 'json' };
import foodAliasesJson from '../src/data/foodAliases.generated.json' with { type: 'json' };
import {
  CATALOG_RECONCILIATION_STATS,
  VERIFIED_CANONICAL_FOODS_DATA,
} from '../src/data/indianFoods.ts';

// Any Indic script, Arabic, Cyrillic, CJK, Hangul, Thai block characters are strictly forbidden in canonical English DB rows
const NON_ENGLISH_SCRIPT_RE =
  /[\u0400-\u04FF\u0600-\u06FF\u0900-\u0DFF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

describe('Canonical English-Only Food Catalog Integrity', () => {
  it('contains all 2,180 reconciled English food records with unique IDs and matches generated stats', () => {
    expect(VERIFIED_CANONICAL_FOODS_DATA.length).toBe(2180);
    expect(canonicalFoodsJson.length).toBe(2180);
    expect(CATALOG_RECONCILIATION_STATS.totals.final_canonical_count).toBe(2180);
    expect(CATALOG_RECONCILIATION_STATS.totals.raw_imported).toBeGreaterThanOrEqual(2180);
    expect(CATALOG_RECONCILIATION_STATS.totals.deduplicated).toBeGreaterThan(0);

    const uniqueIds = new Set(VERIFIED_CANONICAL_FOODS_DATA.map((f) => f.id));
    expect(uniqueIds.size).toBe(VERIFIED_CANONICAL_FOODS_DATA.length);
  });

  it('enforces 100% English-only canonical names, descriptions, and categories with zero regional-script records', () => {
    const violations: string[] = [];
    for (const food of VERIFIED_CANONICAL_FOODS_DATA) {
      if (!food.name || !food.name.trim()) {
        violations.push(`${food.id}: empty name`);
      }
      if (NON_ENGLISH_SCRIPT_RE.test(food.name)) {
        violations.push(`${food.id}: non-English script in name (${food.name})`);
      }
      if (food.description && NON_ENGLISH_SCRIPT_RE.test(food.description)) {
        violations.push(`${food.id}: non-English script in description`);
      }
      if (food.category && NON_ENGLISH_SCRIPT_RE.test(food.category)) {
        violations.push(`${food.id}: non-English script in category`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('maintains standardized core English canonical rows without regional duplicate records', () => {
    const names = new Set(VERIFIED_CANONICAL_FOODS_DATA.map((f) => f.name.toLowerCase().trim()));
    expect(names.has('ragi ball')).toBe(true);
    expect(names.has('curd')).toBe(true);
    expect(names.has('chapati')).toBe(true);
    expect(names.has('idli')).toBe(true);
    expect(names.has('plain dosa')).toBe(true);
    expect(names.has('masala dosa')).toBe(true);

    // Must not create duplicate regional-language canonical entries
    expect(names.has('ragi mudde')).toBe(false);
    expect(names.has('mosaru')).toBe(false);
    expect(names.has('thayir')).toBe(false);
    expect(names.has('perugu')).toBe(false);
  });

  it('isolates multilingual/regional aliases in foodAliases.generated.json referencing valid canonical foodIds', () => {
    const validIds = new Set(VERIFIED_CANONICAL_FOODS_DATA.map((f) => f.id));
    expect(Array.isArray(foodAliasesJson)).toBe(true);
    expect(foodAliasesJson.length).toBeGreaterThanOrEqual(1000);

    const brokenRefs = foodAliasesJson.filter((a) => !validIds.has(a.foodId));
    expect(brokenRefs).toEqual([]);
  });

  it('satisfies macro & micronutrient plausibility bounds across every canonical row', () => {
    const invalidMacros: string[] = [];
    for (const food of VERIFIED_CANONICAL_FOODS_DATA) {
      const kcal = food.per100g?.calories ?? food.calories;
      const p = food.per100g?.protein ?? food.protein;
      const c = food.per100g?.carbs ?? food.carbs;
      const f = food.per100g?.fat ?? food.fat;
      if (kcal < 0 || kcal > 950 || p < 0 || c < 0 || f < 0 || p + c + f > 110) {
        invalidMacros.push(`${food.id}:${food.name} (${kcal}kcal, P${p}/C${c}/F${f})`);
      }
      if (!food.householdMeasures || food.householdMeasures.length === 0) {
        invalidMacros.push(`${food.id}: missing householdMeasures`);
      }
    }
    expect(invalidMacros).toEqual([]);
  });
});
