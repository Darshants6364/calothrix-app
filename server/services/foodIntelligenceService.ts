import crypto from 'node:crypto';
import { Type } from '@google/genai';
import {
  CATALOG_RECONCILIATION_STATS,
  VERIFIED_CANONICAL_FOODS_DATA,
  scaleFoodByGrams,
} from '../../src/data/indianFoods.ts';
import { isSupabaseConfigured } from '../../src/lib/supabaseAdmin.ts';
import {
  type FoodItem,
  type FoodQueryMatch,
  type FoodQueryResolution,
  type LabelScanResult,
  type MealLog,
  type Recipe,
} from '../../src/types/calotrix.ts';
import { buildPortionOptions } from '../../src/utils/foodPortionEngine.ts';
import {
  buildCandidateShortlistForAi,
  resolveFoodQueryDeterministic,
  searchCanonicalFoods,
} from '../../src/utils/foodQueryEngine.ts';
import { estimateFoodFiberG, inferPreparationState } from '../../src/utils/nutritionIntelligence.ts';
import type { AiProviderName } from '../ai/modelConfig.ts';
import {
  buildBarcodeOcrPrompt,
  buildFoodQueryResolvePrompt,
  buildLabelScanPrompt,
  buildMealTextVoicePrompt,
} from '../ai/prompts.ts';
import {
  executeJsonWithProviderFailover,
  getAiProviderHealth,
  transcribeAudioWithProviderFailover,
  type FailoverTransportOverrides,
} from '../ai/providerFailover.ts';
import {
  deleteTableRowsWhere,
  getTableRowByKey,
  insertTableRow,
  queryTableRows,
  updateTableRow,
  upsertTableRow,
} from '../config/supabaseStore.ts';
import { checkUserRateLimit } from './aiUsageService.ts';
import { analyzeMealPhoto, lookupBarcodeProduct } from './nutritionService.ts';

const CANONICAL_FOOD_MAP: ReadonlyMap<string, FoodItem> = new Map(
  VERIFIED_CANONICAL_FOODS_DATA.map((f) => [f.id, f])
);

export function getCanonicalFoodById(foodId: string): FoodItem | undefined {
  return CANONICAL_FOOD_MAP.get(foodId);
}

export async function resolveFoodQueryWithAi(params: {
  uid: string;
  body: unknown;
  providerOrderOverride?: AiProviderName[];
  transportOverrides?: FailoverTransportOverrides;
  skipEnvKeyCheck?: boolean;
}) {
  const rate = checkUserRateLimit(`food_query_ai:${params.uid}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: { error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.` },
    };
  }

  const rawBody = (params.body && typeof params.body === 'object'
    ? params.body
    : {}) as Record<string, unknown>;
  const rawQuery = typeof rawBody.query === 'string' ? rawBody.query.trim().slice(0, 140) : '';
  const mealSlot = typeof rawBody.mealSlot === 'string' ? rawBody.mealSlot.trim().slice(0, 40) : undefined;
  const recentQueries = Array.isArray(rawBody.recentQueries)
    ? rawBody.recentQueries.filter((x): x is string => typeof x === 'string').slice(0, 5)
    : undefined;

  if (!rawQuery) {
    return { statusCode: 400, body: { error: 'query is required.' } };
  }

  // Layer 1-3 deterministic resolution first
  const t0 = Date.now();
  const det = resolveFoodQueryDeterministic(rawQuery, VERIFIED_CANONICAL_FOODS_DATA, {
    limit: 10,
    mealSlot,
    recentQueries,
  });

  if (det.bestMatch && det.confidence >= 0.88 && !det.needsClarification) {
    return {
      statusCode: 200,
      body: {
        ...det,
        aiInvoked: false,
      },
    };
  }

  const shortlist = buildCandidateShortlistForAi(rawQuery, VERIFIED_CANONICAL_FOODS_DATA, 36);
  const prompt = buildFoodQueryResolvePrompt({
    rawQuery,
    mealSlot,
    recentQueries,
    candidates: shortlist.map((f) => ({
      id: f.id,
      name: f.name,
      category: f.category,
      preparationState: f.preparationState,
    })),
  });

  try {
    const aiRes = await executeJsonWithProviderFailover({
      task: 'food_query_resolve',
      userPrompt: prompt.text,
      providerOrderOverride: params.providerOrderOverride,
      transportOverrides: params.transportOverrides,
      skipEnvKeyCheck: params.skipEnvKeyCheck,
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          canonicalEnglishMeaning: { type: Type.STRING },
          bestFoodId: { type: Type.STRING, nullable: true },
          confidence: { type: Type.NUMBER },
          needsClarification: { type: Type.BOOLEAN },
          clarificationPrompt: { type: Type.STRING },
          candidateFoodIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          reasoning: { type: Type.STRING },
        },
        required: ['canonicalEnglishMeaning', 'confidence', 'needsClarification', 'candidateFoodIds'],
      },
      validate: (rawParsed) => {
        if (!rawParsed || typeof rawParsed !== 'object') {
          return { ok: false, error: 'Invalid AI food query payload' };
        }
        const obj = rawParsed as Record<string, unknown>;
        return {
          ok: true,
          data: {
            canonicalEnglishMeaning:
              typeof obj.canonicalEnglishMeaning === 'string'
                ? obj.canonicalEnglishMeaning.slice(0, 120)
                : rawQuery,
            bestFoodId: typeof obj.bestFoodId === 'string' ? obj.bestFoodId.trim() : null,
            confidence: Math.max(0, Math.min(1, Number(obj.confidence) || 0)),
            needsClarification: Boolean(obj.needsClarification),
            clarificationPrompt:
              typeof obj.clarificationPrompt === 'string'
                ? obj.clarificationPrompt.slice(0, 180)
                : undefined,
            candidateFoodIds: Array.isArray(obj.candidateFoodIds)
              ? obj.candidateFoodIds.filter((x): x is string => typeof x === 'string').slice(0, 6)
              : [],
            reasoning: typeof obj.reasoning === 'string' ? obj.reasoning.slice(0, 220) : undefined,
          },
        };
      },
    });

    // Layer 5 — Strict Verified Catalog Resolution (reject any AI hallucinated IDs!)
    const verifiedMatches: FoodQueryMatch[] = [];
    const seen = new Set<string>();
    const candidateIdsOrdered = [
      ...(aiRes.data.bestFoodId ? [aiRes.data.bestFoodId] : []),
      ...aiRes.data.candidateFoodIds,
    ];

    for (const cid of candidateIdsOrdered) {
      const food = CANONICAL_FOOD_MAP.get(cid);
      if (food && !seen.has(food.id)) {
        seen.add(food.id);
        const score =
          food.id === aiRes.data.bestFoodId
            ? Math.max(0.7, Math.min(0.96, aiRes.data.confidence || 0.82))
            : Math.max(0.55, (aiRes.data.confidence || 0.75) - 0.12);
        verifiedMatches.push({
          food,
          score,
          layer: 'layer4_ai_semantic',
          matchedVia: aiRes.data.canonicalEnglishMeaning || rawQuery,
          reasons: [aiRes.data.reasoning || `AI matched to verified English food "${food.name}"`],
        });
      }
    }

    // Merge verified deterministic matches after verified AI choices
    for (const dm of det.matches) {
      if (!seen.has(dm.food.id) && verifiedMatches.length < 10) {
        seen.add(dm.food.id);
        verifiedMatches.push(dm);
      }
    }

    const bestMatch =
      !aiRes.data.needsClarification && verifiedMatches.length > 0 && verifiedMatches[0].score >= 0.6
        ? verifiedMatches[0]
        : (det.topMatch ?? null);

    const resolution: FoodQueryResolution = {
      rawQuery,
      normalizedQuery: det.normalizedQuery,
      canonicalEnglishInterpretation: aiRes.data.canonicalEnglishMeaning || det.canonicalEnglishInterpretation,
      resolutionLayer: verifiedMatches.some((m) => m.layer === 'layer4_ai_semantic')
        ? 'layer4_ai_semantic'
        : det.resolutionLayer,
      confidence: bestMatch ? bestMatch.score : (det.confidence ?? 0),
      needsClarification: Boolean(aiRes.data.needsClarification || (verifiedMatches.length > 1 && !bestMatch)),
      clarificationPrompt:
        aiRes.data.clarificationPrompt ||
        (verifiedMatches.length > 1 && !bestMatch
          ? `Multiple foods matched "${rawQuery}". Choose the exact verified food:`
          : undefined),
      topMatch: bestMatch || null,
      bestMatch: bestMatch || null,
      matches: verifiedMatches,
      ambiguous: Boolean(aiRes.data.needsClarification || (verifiedMatches.length > 1 && !bestMatch)),
      shouldInvokeAi: false,
      unresolved: verifiedMatches.length === 0,
      latencyMs: Date.now() - t0,
    };

    return {
      statusCode: 200,
      body: {
        ...resolution,
        aiInvoked: true,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
        rejectedHallucinatedIds: candidateIdsOrdered.filter((cid) => !CANONICAL_FOOD_MAP.has(cid)),
      },
    };
  } catch (err) {
    // Graceful fallback: never crash food search if AI providers are unavailable
    return {
      statusCode: 200,
      body: {
        ...det,
        aiInvoked: false,
        aiError: err instanceof Error ? err.message : 'AI resolver unavailable',
      },
    };
  }
}

export async function scanNutritionLabel(params: {
  uid: string;
  body: unknown;
  providerOrderOverride?: AiProviderName[];
  transportOverrides?: FailoverTransportOverrides;
  skipEnvKeyCheck?: boolean;
}) {
  const rate = checkUserRateLimit(`label_scan:${params.uid}`, 15, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: { error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.` },
    };
  }

  const rawBody = (params.body && typeof params.body === 'object'
    ? params.body
    : {}) as Record<string, unknown>;
  const imageBase64 = typeof rawBody.imageBase64 === 'string' ? rawBody.imageBase64.trim() : '';
  const mimeType = typeof rawBody.mimeType === 'string' ? rawBody.mimeType.trim() : 'image/jpeg';

  if (!imageBase64 || imageBase64.length < 32) {
    return { statusCode: 400, body: { error: 'Valid base64 label image is required.' } };
  }

  const prompt = buildLabelScanPrompt();

  try {
    const aiRes = await executeJsonWithProviderFailover<LabelScanResult>({
      task: 'label_scan',
      userPrompt: prompt.text,
      imageBase64,
      mimeType,
      providerOrderOverride: params.providerOrderOverride,
      transportOverrides: params.transportOverrides,
      skipEnvKeyCheck: params.skipEnvKeyCheck,
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          productName: { type: Type.STRING },
          brand: { type: Type.STRING },
          servingLabel: { type: Type.STRING },
          servingGrams: { type: Type.NUMBER },
          calories: { type: Type.NUMBER },
          protein: { type: Type.NUMBER },
          carbs: { type: Type.NUMBER },
          fat: { type: Type.NUMBER },
          fiber: { type: Type.NUMBER },
          confidence: { type: Type.NUMBER },
          notes: { type: Type.STRING },
        },
        required: ['productName', 'servingLabel', 'servingGrams', 'calories', 'protein', 'carbs', 'fat'],
      },
      validate: (rawParsed) => {
        if (!rawParsed || typeof rawParsed !== 'object') {
          return { ok: false, error: 'AI returned invalid nutrition label JSON.' };
        }
        const obj = rawParsed as Record<string, unknown>;
        const servingGrams = Math.max(1, Math.min(2000, Math.round(Number(obj.servingGrams) || 100)));
        const calories = Math.max(0, Math.min(2000, Math.round(Number(obj.calories) || 0)));
        const protein = Math.max(0, Math.min(200, Number((Number(obj.protein) || 0).toFixed(1))));
        const carbs = Math.max(0, Math.min(250, Number((Number(obj.carbs) || 0).toFixed(1))));
        const fat = Math.max(0, Math.min(150, Number((Number(obj.fat) || 0).toFixed(1))));
        const fiber = Math.max(0, Math.min(100, Number((Number(obj.fiber) || 0).toFixed(1))));
        const factor = 100 / servingGrams;

        return {
          ok: true,
          data: {
            productName: String(obj.productName || 'Scanned Packaged Food').trim().slice(0, 120),
            brand: typeof obj.brand === 'string' && obj.brand.trim() ? obj.brand.trim().slice(0, 80) : 'Packaged Food',
            servingLabel: String(obj.servingLabel || `${servingGrams} g`).trim().slice(0, 60),
            servingGrams,
            perServing: {
              calories,
              protein,
              carbs,
              fat,
              fiber,
            },
            per100g: {
              calories: Math.round(calories * factor),
              protein: Number((protein * factor).toFixed(1)),
              carbs: Number((carbs * factor).toFixed(1)),
              fat: Number((fat * factor).toFixed(1)),
              fiber: Number((fiber * factor).toFixed(1)),
            },
            confidence: Math.max(0.1, Math.min(1, Number(obj.confidence) || 0.8)),
            notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 200) : undefined,
          },
        };
      },
    });

    return {
      statusCode: 200,
      body: {
        ...aiRes.data,
        qualityStatus: 'user_generated',
        validationStatus: 'pending_validation',
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      },
    };
  } catch (err) {
    const statusCode = (err as { statusCode?: number })?.statusCode || 502;
    return {
      statusCode,
      body: { error: err instanceof Error ? err.message : 'Could not read nutrition label.' },
    };
  }
}

export async function readBarcodeFromImage(params: { uid: string; body: unknown }) {
  const rate = checkUserRateLimit(`barcode_ocr:${params.uid}`, 20, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: { found: false, error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.` },
    };
  }

  const rawBody = (params.body && typeof params.body === 'object'
    ? params.body
    : {}) as Record<string, unknown>;
  const imageBase64 = typeof rawBody.imageBase64 === 'string' ? rawBody.imageBase64.trim() : '';
  const mimeType = typeof rawBody.mimeType === 'string' ? rawBody.mimeType.trim() : 'image/jpeg';

  if (!imageBase64 || imageBase64.length < 32) {
    return { statusCode: 400, body: { found: false, error: 'Valid base64 barcode image is required.' } };
  }

  try {
    const prompt = buildBarcodeOcrPrompt();
    const aiRes = await executeJsonWithProviderFailover<{ barcode: string; confidence: number }>({
      task: 'barcode_ocr',
      userPrompt: prompt.text,
      imageBase64,
      mimeType,
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          barcode: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
        },
        required: ['barcode', 'confidence'],
      },
      validate: (rawParsed) => {
        if (!rawParsed || typeof rawParsed !== 'object') {
          return { ok: false, error: 'Invalid barcode OCR payload' };
        }
        const obj = rawParsed as Record<string, unknown>;
        const cleanDigits = String(obj.barcode || '').replace(/[^0-9]/g, '');
        return {
          ok: true,
          data: {
            barcode: cleanDigits,
            confidence: Math.max(0, Math.min(1, Number(obj.confidence) || 0)),
          },
        };
      },
    });

    if (!/^[0-9]{6,14}$/.test(aiRes.data.barcode)) {
      return {
        statusCode: 200,
        body: {
          found: false,
          barcode: '',
          confidence: aiRes.data.confidence,
          error: 'Could not read clear barcode digits from the photo.',
        },
      };
    }

    const lookup = await lookupBarcodeProduct({
      uid: params.uid,
      rawCode: aiRes.data.barcode,
    });
    return {
      statusCode: lookup.statusCode,
      body: {
        ...lookup.body,
        ocrBarcode: aiRes.data.barcode,
        providerUsed: aiRes.providerUsed,
      },
    };
  } catch (err) {
    const statusCode = (err as { statusCode?: number })?.statusCode || 502;
    return {
      statusCode,
      body: { found: false, error: err instanceof Error ? err.message : 'Barcode image OCR failed.' },
    };
  }
}

export async function analyzeUnifiedMeal(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const rawBody = (params.body && typeof params.body === 'object'
    ? params.body
    : {}) as Record<string, unknown>;
  const mode =
    rawBody.mode === 'voice' || rawBody.mode === 'text' ? rawBody.mode : 'photo';

  if (mode === 'photo') {
    return analyzeMealPhoto(params);
  }

  const rate = checkUserRateLimit(`meal_text_voice:${params.uid}`, 20, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: { error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.` },
    };
  }

  const mealSlot = typeof rawBody.mealSlot === 'string' ? rawBody.mealSlot.slice(0, 40) : 'lunch';
  let transcript = typeof rawBody.text === 'string' ? rawBody.text.trim().slice(0, 1200) : '';
  let audioProviderUsed: string | undefined;

  if (mode === 'voice') {
    const audioBase64 = typeof rawBody.audioBase64 === 'string' ? rawBody.audioBase64.trim() : '';
    const mimeType = typeof rawBody.mimeType === 'string' ? rawBody.mimeType.trim() : 'audio/webm';
    if (!audioBase64 || audioBase64.length < 32) {
      return { statusCode: 400, body: { error: 'audioBase64 is required for voice mode.' } };
    }
    const transcribed = await transcribeAudioWithProviderFailover({ audioBase64, mimeType });
    transcript = transcribed.transcript;
    audioProviderUsed = `${transcribed.providerUsed}:${transcribed.modelUsed}`;
  }

  if (!transcript) {
    return { statusCode: 400, body: { error: 'Meal text description is required.' } };
  }

  const prompt = buildMealTextVoicePrompt({ text: transcript, mealSlot });
  const parsed = await executeJsonWithProviderFailover<{
    mealSummary: string;
    items: Array<{
      name: string;
      servingLabel: string;
      grams: number;
      quantity: number;
      calories: number;
      protein: number;
      carbs: number;
      fat: number;
      fiber: number;
    }>;
  }>({
    task: 'meal_text_voice',
    userPrompt: prompt.text,
    geminiSchema: {
      type: Type.OBJECT,
      properties: {
        mealSummary: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              servingLabel: { type: Type.STRING },
              grams: { type: Type.NUMBER },
              quantity: { type: Type.NUMBER },
              calories: { type: Type.NUMBER },
              protein: { type: Type.NUMBER },
              carbs: { type: Type.NUMBER },
              fat: { type: Type.NUMBER },
              fiber: { type: Type.NUMBER },
            },
            required: ['name', 'servingLabel', 'quantity', 'calories', 'protein', 'carbs', 'fat'],
          },
        },
      },
      required: ['mealSummary', 'items'],
    },
    validate: (raw) => {
      if (!raw || typeof raw !== 'object') {
        return { ok: false, error: 'AI returned invalid meal payload.' };
      }
      const obj = raw as Record<string, unknown>;
      const rawItems = Array.isArray(obj.items) ? obj.items : [];
      const items = rawItems.slice(0, 14).map((rawIt, idx) => {
        const it = (rawIt && typeof rawIt === 'object' ? rawIt : {}) as Record<string, unknown>;
        return {
          name: String(it.name || `Food ${idx + 1}`).slice(0, 120),
          servingLabel: String(it.servingLabel || '1 serving').slice(0, 60),
          grams: Math.max(10, Math.min(2000, Math.round(Number(it.grams) || 100))),
          quantity: Math.max(1, Math.min(12, Math.round(Number(it.quantity) || 1))),
          calories: Math.max(0, Math.round(Number(it.calories) || 0)),
          protein: Math.max(0, Math.round(Number(it.protein) || 0)),
          carbs: Math.max(0, Math.round(Number(it.carbs) || 0)),
          fat: Math.max(0, Math.min(400, Math.round(Number(it.fat) || 0))),
          fiber: Number(Math.max(0, Number(it.fiber) || 0).toFixed(1)),
        };
      });
      return {
        ok: true,
        data: {
          mealSummary: String(obj.mealSummary || transcript.slice(0, 120)),
          items,
        },
      };
    },
  });

  // Resolve each parsed dish against verified English canonical database!
  const enrichedItems = parsed.data.items.map((item, idx) => {
    const det = resolveFoodQueryDeterministic(item.name, VERIFIED_CANONICAL_FOODS_DATA, {
      limit: 3,
      mealSlot,
    });
    const matched = det.bestMatch && det.confidence >= 0.58 ? det.bestMatch.food : null;
    if (matched) {
      const scaled = scaleFoodByGrams(matched, item.grams || matched.servingGrams || 100);
      return {
        id: `ai-${Date.now()}-${idx}`,
        name: matched.name,
        originalTextName: item.name,
        servingLabel: item.servingLabel || matched.servingLabel,
        grams: item.grams || matched.servingGrams || 100,
        quantity: item.quantity,
        calories: scaled.calories,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        fiber: scaled.fiber,
        preparationState: matched.preparationState || inferPreparationState(matched.name, matched.category),
        reliabilityLabel: 'verified_catalog' as const,
        matchedFoodId: matched.id,
        matchedFoodName: matched.name,
        isEstimate: false,
        xPercent: 50,
        yPercent: 50,
      };
    }

    return {
      id: `ai-${Date.now()}-${idx}`,
      name: item.name,
      servingLabel: item.servingLabel,
      grams: item.grams,
      quantity: item.quantity,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
      fiber:
        item.fiber > 0
          ? item.fiber
          : estimateFoodFiberG({
              name: item.name,
              servingLabel: item.servingLabel,
              calories: item.calories,
              protein: item.protein,
              carbs: item.carbs,
              fat: item.fat,
            }),
      preparationState: inferPreparationState(item.name),
      reliabilityLabel: 'ai_estimate' as const,
      isEstimate: true,
      xPercent: 50,
      yPercent: 50,
    };
  });

  return {
    statusCode: 200,
    body: {
      mode,
      transcript,
      audioProviderUsed,
      providerUsed: parsed.providerUsed,
      modelUsed: parsed.modelUsed,
      mealSummary: parsed.data.mealSummary,
      items: enrichedItems,
      unmatchedFoods: enrichedItems.filter((i) => !i.matchedFoodId).map((i) => i.name),
    },
  };
}

// ============================================================================
// Verified REST Endpoints for Food Search, Portions, Custom Foods, Recipes, Logs
// ============================================================================

export async function searchFoodsServer(params: {
  uid: string;
  query: string;
  limit?: number;
  category?: string;
}) {
  const cleanQuery = params.query.trim();
  const limit = Math.max(1, Math.min(50, params.limit || 25));

  let userFoods: FoodItem[] = [];
  if (isSupabaseConfigured()) {
    try {
      const rows = await queryTableRows<FoodItem>('foods', [{ col: 'ownerId', val: params.uid }], 120);
      userFoods = rows.filter((f) => !f.deletedAt);
    } catch {
      userFoods = [];
    }
  }

  const combined = [...userFoods, ...VERIFIED_CANONICAL_FOODS_DATA];
  if (!cleanQuery) {
    const filtered = params.category
      ? combined.filter((f) => (f.category || '').toLowerCase() === params.category!.toLowerCase())
      : combined;
    return {
      statusCode: 200,
      body: {
        items: filtered.slice(0, limit),
        totalCatalogCount: VERIFIED_CANONICAL_FOODS_DATA.length,
        reconciliationStats: CATALOG_RECONCILIATION_STATS,
      },
    };
  }

  const resolution = resolveFoodQueryDeterministic(cleanQuery, combined, { limit });
  return {
    statusCode: 200,
    body: {
      ...resolution,
      items: resolution.matches.map((m) => m.food),
    },
  };
}

export async function getFoodByIdServer(params: { uid: string; foodId: string }) {
  const canonical = CANONICAL_FOOD_MAP.get(params.foodId);
  if (canonical) {
    return {
      statusCode: 200,
      body: {
        food: canonical,
        portions: buildPortionOptions(canonical),
      },
    };
  }
  if (isSupabaseConfigured()) {
    const row = await getTableRowByKey<FoodItem>('foods', params.foodId).catch(() => null);
    if (row && (row.ownerId === 'system' || row.ownerId === params.uid) && !row.deletedAt) {
      return {
        statusCode: 200,
        body: {
          food: row,
          portions: buildPortionOptions(row),
        },
      };
    }
  }
  return { statusCode: 404, body: { error: 'Food not found.' } };
}

export async function createOrUpdateCustomFoodServer(params: {
  uid: string;
  foodId?: string;
  body: unknown;
}) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const b = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';
  if (!name) return { statusCode: 400, body: { error: 'Food name is required.' } };

  const servingGrams = Math.max(1, Math.min(5000, Math.round(Number(b.servingGrams) || 100)));
  const calories = Math.max(0, Math.min(20000, Math.round(Number(b.calories) || 0)));
  const protein = Math.max(0, Math.min(2000, Number((Number(b.protein) || 0).toFixed(1))));
  const carbs = Math.max(0, Math.min(3000, Number((Number(b.carbs) || 0).toFixed(1))));
  const fat = Math.max(0, Math.min(1500, Number((Number(b.fat) || 0).toFixed(1))));
  const fiber = Math.max(0, Math.min(500, Number((Number(b.fiber) || 0).toFixed(1))));
  const factor = 100 / servingGrams;

  const per100g =
    b.per100g && typeof b.per100g === 'object'
      ? (b.per100g as FoodItem['per100g'])
      : {
          calories: Math.round(calories * factor),
          protein: Number((protein * factor).toFixed(1)),
          carbs: Number((carbs * factor).toFixed(1)),
          fat: Number((fat * factor).toFixed(1)),
          fiber: Number((fiber * factor).toFixed(1)),
        };

  if (params.foodId) {
    const existing = await getTableRowByKey<FoodItem>('foods', params.foodId).catch(() => null);
    if (!existing || existing.ownerId !== params.uid) {
      return { statusCode: 403, body: { error: 'You do not have permission to edit this food.' } };
    }
    await updateTableRow('foods', params.foodId, {
      name,
      description: typeof b.description === 'string' ? b.description.slice(0, 300) : existing.description,
      brand: typeof b.brand === 'string' ? b.brand.slice(0, 100) : existing.brand,
      category: typeof b.category === 'string' ? b.category.slice(0, 60) : existing.category,
      servingLabel: typeof b.servingLabel === 'string' ? b.servingLabel.slice(0, 60) : `${servingGrams} g`,
      servingGrams,
      calories,
      protein: Math.round(protein),
      carbs: Math.round(carbs),
      fat: Math.round(fat),
      fiber,
      per100g,
      updatedAt: new Date().toISOString(),
    });
    return { statusCode: 200, body: { ok: true, id: params.foodId } };
  }

  const id = `food_${crypto.randomUUID().replace(/-/g, '')}`;
  const doc = {
    id,
    ownerId: params.uid,
    name,
    description: typeof b.description === 'string' ? b.description.slice(0, 300) : undefined,
    brand: typeof b.brand === 'string' ? b.brand.slice(0, 100) : 'Custom',
    source: typeof b.source === 'string' ? b.source.slice(0, 60) : 'user_custom',
    qualityStatus: b.qualityStatus === 'pending_validation' ? 'pending_validation' : 'user_generated',
    defaultUnit: 'g',
    servingLabel: typeof b.servingLabel === 'string' ? b.servingLabel.slice(0, 60) : `${servingGrams} g`,
    servingGrams,
    calories,
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fat: Math.round(fat),
    fiber,
    per100g,
    verified: false,
    reliabilityLabel: 'deterministic_estimate',
    category: typeof b.category === 'string' ? b.category.slice(0, 60) : 'Custom',
    barcode: typeof b.barcode === 'string' ? b.barcode.slice(0, 64) : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await insertTableRow('foods', doc, id);
  return { statusCode: 201, body: { ok: true, id, food: doc } };
}

export async function softDeleteCustomFoodServer(params: { uid: string; foodId: string }) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const existing = await getTableRowByKey<FoodItem>('foods', params.foodId).catch(() => null);
  if (!existing || existing.ownerId !== params.uid) {
    return { statusCode: 403, body: { error: 'You do not have permission to delete this food.' } };
  }
  const nowIso = new Date().toISOString();
  await updateTableRow('foods', params.foodId, { deletedAt: nowIso, updatedAt: nowIso });
  return { statusCode: 200, body: { ok: true, id: params.foodId } };
}

export async function toggleFavoriteFoodServer(params: { uid: string; body: unknown }) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const b = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const foodId = typeof b.foodId === 'string' ? b.foodId.trim().slice(0, 128) : '';
  const isFavorite = b.isFavorite !== false;
  if (!foodId) return { statusCode: 400, body: { error: 'foodId is required.' } };

  const id = `${params.uid}_${foodId}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  if (isFavorite) {
    await upsertTableRow(
      'food_favorites',
      {
        id,
        userId: params.uid,
        foodId,
        preferredPortionLabel:
          typeof b.preferredPortionLabel === 'string' ? b.preferredPortionLabel.slice(0, 60) : undefined,
        preferredGrams:
          typeof b.preferredGrams === 'number' && Number.isFinite(b.preferredGrams)
            ? Math.max(1, Math.round(b.preferredGrams))
            : undefined,
        updatedAt: new Date().toISOString(),
      },
      id
    );
  } else {
    await deleteTableRowsWhere('food_favorites', [
      { col: 'userId', val: params.uid },
      { col: 'foodId', val: foodId },
    ]);
  }
  return { statusCode: 200, body: { ok: true, foodId, isFavorite } };
}

export async function listUserFavoritesAndRecentsServer(params: {
  uid: string;
  kind: 'favorites' | 'recents';
}) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 200, body: { items: [] } };
  }
  const table = params.kind === 'favorites' ? 'food_favorites' : 'food_recents';
  const rows = await queryTableRows(table, [{ col: 'userId', val: params.uid }], 120);
  return { statusCode: 200, body: { items: rows } };
}

export async function saveOrUpdateRecipeServer(params: {
  uid: string;
  recipeId?: string;
  body: unknown;
}) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const b = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 140) : '';
  if (!title) return { statusCode: 400, body: { error: 'Recipe title is required.' } };

  if (params.recipeId) {
    const existing = await getTableRowByKey<Recipe>('recipes', params.recipeId).catch(() => null);
    if (!existing || existing.ownerId !== params.uid) {
      return { statusCode: 403, body: { error: 'You do not have permission to edit this recipe.' } };
    }
  }

  const id = params.recipeId || `rcp_${crypto.randomUUID().replace(/-/g, '')}`;
  const payload = {
    id,
    ownerId: params.uid,
    title,
    servings: Math.max(1, Math.min(100, Math.round(Number(b.servings) || 1))),
    prepMin: Math.max(0, Math.min(1440, Math.round(Number(b.prepMin) || 0))),
    cookMin: Math.max(0, Math.min(1440, Math.round(Number(b.cookMin) || 0))),
    mode: b.mode === 'calculated' ? 'calculated' : 'manual',
    yieldFactor: Number(Math.max(0.2, Math.min(5, Number(b.yieldFactor) || 1)).toFixed(2)),
    retentionMode: typeof b.retentionMode === 'string' ? b.retentionMode.slice(0, 20) : 'standard',
    cookedTotalGrams:
      typeof b.cookedTotalGrams === 'number' && Number.isFinite(b.cookedTotalGrams)
        ? Math.max(1, Math.round(b.cookedTotalGrams))
        : undefined,
    calories: Math.max(0, Math.min(20000, Math.round(Number(b.calories) || 0))),
    protein: Math.max(0, Math.min(2000, Math.round(Number(b.protein) || 0))),
    carbs: Math.max(0, Math.min(3000, Math.round(Number(b.carbs) || 0))),
    fat: Math.max(0, Math.min(1500, Math.round(Number(b.fat) || 0))),
    fiber: Number(Math.max(0, Math.min(500, Number(b.fiber) || 0)).toFixed(1)),
    isEstimatedNutrition: Boolean(b.isEstimatedNutrition ?? true),
    ingredients: Array.isArray(b.ingredients) ? b.ingredients.slice(0, 40) : [],
    ingredientItems: Array.isArray(b.ingredientItems) ? b.ingredientItems.slice(0, 40) : undefined,
    steps: Array.isArray(b.steps) ? b.steps.slice(0, 30) : [],
    tags: Array.isArray(b.tags) ? b.tags.slice(0, 10) : [],
    isPublic: Boolean(b.isPublic),
    updatedAt: new Date().toISOString(),
    ...(!params.recipeId ? { createdAt: new Date().toISOString() } : {}),
  };

  await upsertTableRow('recipes', payload, id);
  return { statusCode: params.recipeId ? 200 : 201, body: { ok: true, id, recipe: payload } };
}

export async function deleteRecipeServer(params: { uid: string; recipeId: string }) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const existing = await getTableRowByKey<Recipe>('recipes', params.recipeId).catch(() => null);
  if (!existing || existing.ownerId !== params.uid) {
    return { statusCode: 403, body: { error: 'You do not have permission to delete this recipe.' } };
  }
  await deleteTableRowsWhere('recipes', [
    { col: 'id', val: params.recipeId },
    { col: 'ownerId', val: params.uid },
  ]);
  return { statusCode: 200, body: { ok: true, id: params.recipeId } };
}

export async function listRecipesServer(params: { uid: string }) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 200, body: { items: [] } };
  }
  const rows = await queryTableRows<Recipe>('recipes', [{ col: 'ownerId', val: params.uid }], 120);
  return { statusCode: 200, body: { items: rows } };
}

export async function createOrListFoodEntriesServer(params: {
  uid: string;
  method: 'GET' | 'POST';
  logDate?: string;
  body?: unknown;
}) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  if (params.method === 'GET') {
    const filters: Array<{ col: string; val: string }> = [{ col: 'userId', val: params.uid }];
    if (params.logDate) filters.push({ col: 'logDate', val: params.logDate });
    const rows = await queryTableRows<MealLog>('meal_logs', filters, 200);
    return { statusCode: 200, body: { items: rows } };
  }

  const b = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const foodName = typeof b.foodName === 'string' ? b.foodName.trim().slice(0, 150) : '';
  if (!foodName) return { statusCode: 400, body: { error: 'foodName is required.' } };

  const id = `meal_${crypto.randomUUID().replace(/-/g, '')}`;
  const payload = {
    id,
    userId: params.uid,
    logDate: typeof b.logDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.logDate)
      ? b.logDate
      : new Date().toISOString().slice(0, 10),
    mealSlot: typeof b.mealSlot === 'string' ? b.mealSlot.slice(0, 40) : 'lunch',
    foodName,
    servingLabel: typeof b.servingLabel === 'string' ? b.servingLabel.slice(0, 80) : '1 serving',
    grams:
      typeof b.grams === 'number' && Number.isFinite(b.grams)
        ? Math.max(1, Math.round(b.grams))
        : undefined,
    quantity: Math.max(0.1, Math.min(100, Number(b.quantity) || 1)),
    calories: Math.max(0, Math.min(20000, Math.round(Number(b.calories) || 0))),
    protein: Math.max(0, Math.min(2000, Math.round(Number(b.protein) || 0))),
    carbs: Math.max(0, Math.min(3000, Math.round(Number(b.carbs) || 0))),
    fat: Math.max(0, Math.min(1500, Math.round(Number(b.fat) || 0))),
    fiber: Number(Math.max(0, Number(b.fiber) || 0).toFixed(1)),
    matchedFoodId: typeof b.matchedFoodId === 'string' ? b.matchedFoodId.slice(0, 128) : undefined,
    clientRequestId: typeof b.clientRequestId === 'string' ? b.clientRequestId.slice(0, 128) : undefined,
    source: typeof b.source === 'string' ? b.source : 'manual',
    status: typeof b.status === 'string' ? b.status : 'logged',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await insertTableRow('meal_logs', payload, id);
  return { statusCode: 201, body: { ok: true, id, entry: payload } };
}

export async function updateOrDeleteFoodEntryServer(params: {
  uid: string;
  entryId: string;
  method: 'PUT' | 'DELETE';
  body?: unknown;
}) {
  if (!isSupabaseConfigured()) {
    return { statusCode: 503, body: { error: 'Database is not configured.' } };
  }
  const existing = await getTableRowByKey<MealLog>('meal_logs', params.entryId).catch(() => null);
  if (!existing || existing.userId !== params.uid) {
    return { statusCode: 403, body: { error: 'You do not have permission to modify this entry.' } };
  }
  if (params.method === 'DELETE') {
    await deleteTableRowsWhere('meal_logs', [
      { col: 'id', val: params.entryId },
      { col: 'userId', val: params.uid },
    ]);
    return { statusCode: 200, body: { ok: true, id: params.entryId } };
  }
  const b = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  await updateTableRow('meal_logs', params.entryId, {
    ...(typeof b.servingLabel === 'string' ? { servingLabel: b.servingLabel.slice(0, 80) } : {}),
    ...(typeof b.grams === 'number' ? { grams: Math.max(1, Math.round(b.grams)) } : {}),
    ...(typeof b.calories === 'number' ? { calories: Math.max(0, Math.round(b.calories)) } : {}),
    ...(typeof b.protein === 'number' ? { protein: Math.max(0, Math.round(b.protein)) } : {}),
    ...(typeof b.carbs === 'number' ? { carbs: Math.max(0, Math.round(b.carbs)) } : {}),
    ...(typeof b.fat === 'number' ? { fat: Math.max(0, Math.round(b.fat)) } : {}),
    updatedAt: new Date().toISOString(),
  });
  return { statusCode: 200, body: { ok: true, id: params.entryId } };
}

export { getAiProviderHealth };
