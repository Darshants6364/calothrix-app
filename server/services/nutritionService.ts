import { Type } from '@google/genai';
import { VERIFIED_INDIAN_FOODS, matchFoodInCatalog } from '../../src/data/catalog.ts';
import {
  fail,
  isPlainObject,
  ok,
  validateImportPlanRequest,
  validateMealPhotoRequest,
} from '../../src/shared/contracts/index.ts';
import { executeStructuredAiTask } from '../ai/orchestrator.ts';
import { buildMealPhotoPrompt, buildPlanImportPrompt } from '../ai/prompts.ts';
import { checkUserRateLimit } from './aiUsageService.ts';

export async function lookupBarcodeProduct(params: { uid: string; rawCode: string }) {
  const rate = checkUserRateLimit(`barcode:${params.uid}`, 25, 60_000);
  if (!rate.allowed) {
    return {
      statusCode: 429,
      retryAfterSec: rate.retryAfterSec,
      body: {
        found: false,
        error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      },
    };
  }

  const cleanCode = String(params.rawCode || '').trim().replace(/[^0-9]/g, '');
  if (!/^[0-9]{6,14}$/.test(cleanCode)) {
    return {
      statusCode: 400,
      body: { found: false, error: 'Enter a valid 6–14 digit barcode.' },
    };
  }

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${cleanCode}.json?fields=product_name,product_name_en,brands,serving_size,serving_quantity,nutriments,categories_tags_en`;
    const offRes = await fetch(url, {
      headers: { 'User-Agent': 'CalotrixNutritionApp/1.0 (https://calotrix.app)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!offRes.ok) {
      return { statusCode: 200, body: { found: false, barcode: cleanCode } };
    }

    const payload = (await offRes.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        nutriments?: Record<string, unknown>;
      };
    };

    const p = payload.product;
    const rawName = (p?.product_name_en || p?.product_name || '').trim();
    if (payload.status !== 1 || !p || !rawName) {
      return { statusCode: 200, body: { found: false, barcode: cleanCode } };
    }

    const nut = p.nutriments || {};
    const num = (k: string): number => {
      const v = Number(nut[k]);
      return Number.isFinite(v) && v >= 0 ? v : 0;
    };

    const kcal100 = Math.round(num('energy-kcal_100g') || num('energy-kcal_value'));
    const p100 = Number(num('proteins_100g').toFixed(1));
    const c100 = Number(num('carbohydrates_100g').toFixed(1));
    const f100 = Number(num('fat_100g').toFixed(1));

    const parsedServingG = Number(p.serving_quantity);
    const servingGrams =
      Number.isFinite(parsedServingG) && parsedServingG > 0 ? Math.round(parsedServingG) : 100;
    const servingLabel = (p.serving_size || `${servingGrams} g`).trim().slice(0, 60);

    const scale = servingGrams / 100;
    const calories = Math.round(
      num('energy-kcal_serving') > 0 ? num('energy-kcal_serving') : kcal100 * scale
    );
    const protein = Math.round(
      num('proteins_serving') > 0 ? num('proteins_serving') : p100 * scale
    );
    const carbs = Math.round(
      num('carbohydrates_serving') > 0 ? num('carbohydrates_serving') : c100 * scale
    );
    const fat = Math.round(num('fat_serving') > 0 ? num('fat_serving') : f100 * scale);

    return {
      statusCode: 200,
      body: {
        found: true,
        product: {
          barcode: cleanCode,
          verified: false,
          name: rawName.slice(0, 120),
          brand: (p.brands || 'Packaged Food').split(',')[0].trim().slice(0, 100),
          servingLabel,
          servingGrams,
          calories,
          protein,
          carbs,
          fat,
          per100g: { calories: kcal100, protein: p100, carbs: c100, fat: f100 },
          householdMeasures:
            servingGrams !== 100
              ? [
                  { label: servingLabel, grams: servingGrams },
                  { label: '100 g', grams: 100 },
                ]
              : [{ label: '100 g', grams: 100 }],
        },
      },
    };
  } catch (err) {
    console.warn('Open Food Facts lookup error:', err);
    return { statusCode: 200, body: { found: false, barcode: cleanCode } };
  }
}

export async function analyzeMealPhoto(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateMealPhotoRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }

  const prompt = buildMealPhotoPrompt({
    scanMode: reqVal.data.scanMode,
    mealSlot: reqVal.data.mealSlot,
  });

  const result = await executeStructuredAiTask({
    task: 'meal_photo',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: prompt.promptVersion,
    enforceWeeklyQuota: true,
    quotaExceededMessage: (limit) =>
      `Weekly free AI limit reached (${limit}/week). Upgrade to Pro for unlimited scans.`,
    fallbackErrorMessage: 'Failed to analyze meal photo.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: reqVal.data.mimeType,
                  data: reqVal.data.imageBase64,
                },
              },
              { text: prompt.text },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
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
                    quantity: { type: Type.NUMBER },
                    calories: { type: Type.NUMBER },
                    protein: { type: Type.NUMBER },
                    carbs: { type: Type.NUMBER },
                    fat: { type: Type.NUMBER },
                    xPercent: { type: Type.NUMBER },
                    yPercent: { type: Type.NUMBER },
                  },
                  required: [
                    'name',
                    'servingLabel',
                    'quantity',
                    'calories',
                    'protein',
                    'carbs',
                    'fat',
                    'xPercent',
                    'yPercent',
                  ],
                },
              },
            },
            required: ['mealSummary', 'items'],
          },
        },
      }),
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed) || !Array.isArray(rawParsed.items)) {
        return fail('AI returned an unexpected format. Please try another photo.');
      }
      const mappedItems = rawParsed.items.slice(0, 12).map((rawItem, idx) => {
        const item = isPlainObject(rawItem) ? rawItem : {};
        const rawName = String(item.name || `Food ${idx + 1}`).slice(0, 120);
        const match = matchFoodInCatalog(rawName, VERIFIED_INDIAN_FOODS);
        const isMatched = Boolean(match.food && match.confidence >= 0.7);
        return {
          id: `ai-${Date.now()}-${idx}`,
          name: rawName,
          servingLabel: String(item.servingLabel || '1 serving').slice(0, 60),
          quantity: Math.max(1, Math.min(10, Math.round(Number(item.quantity) || 1))),
          calories: Math.max(0, Math.round(Number(item.calories) || 0)),
          protein: Math.max(0, Math.round(Number(item.protein) || 0)),
          carbs: Math.max(0, Math.round(Number(item.carbs) || 0)),
          fat: Math.max(0, Math.round(Number(item.fat) || 0)),
          xPercent: Math.max(12, Math.min(88, Math.round(Number(item.xPercent) || 25 + idx * 15))),
          yPercent: Math.max(
            12,
            Math.min(88, Math.round(Number(item.yPercent) || 30 + (idx % 2) * 28))
          ),
          ...(match.food ? { matchedFoodId: match.food.id, matchedFoodName: match.food.name } : {}),
          isEstimate: !isMatched,
        };
      });

      const unmatchedFoods = mappedItems
        .filter((it) => !it.matchedFoodId)
        .map((it) => it.name)
        .slice(0, 20);

      return ok({
        mealSummary: String(rawParsed.mealSummary || 'Analyzed meal'),
        items: mappedItems,
        unmatchedFoods,
      });
    },
  });

  return {
    statusCode: 200,
    body: {
      ...result.data,
      usage: result.usage,
      limits: result.limits,
    },
  };
}

export async function importCoachPlan(params: {
  uid: string;
  authHeader?: string;
  body: unknown;
}) {
  const reqVal = validateImportPlanRequest(params.body);
  if (!reqVal.ok) {
    return { statusCode: 400, body: { error: reqVal.error } };
  }

  const parts: Array<Record<string, unknown>> = [];
  if (reqVal.data.fileBase64) {
    const base64Data = reqVal.data.fileBase64.includes(',')
      ? reqVal.data.fileBase64.split(',')[1]
      : reqVal.data.fileBase64;
    const cleanMime = reqVal.data.mimeType || 'application/pdf';
    parts.push({
      inlineData: {
        mimeType: cleanMime,
        data: base64Data,
      },
    });
  }

  const prompt = buildPlanImportPrompt({
    planType: reqVal.data.planType,
    rawText: reqVal.data.rawText,
  });
  parts.push({ text: prompt.text });

  const result = await executeStructuredAiTask({
    task: 'import_plan',
    uid: params.uid,
    authHeader: params.authHeader,
    promptVersion: prompt.promptVersion,
    enforceWeeklyQuota: false,
    fallbackErrorMessage: 'Failed to parse plan.',
    buildRequest: ({ ai, modelName }) =>
      ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedType: { type: Type.STRING },
              title: { type: Type.STRING },
              targetKcal: { type: Type.NUMBER },
              meals: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    slot: { type: Type.STRING },
                    timeLabel: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    calories: { type: Type.NUMBER },
                    protein: { type: Type.NUMBER },
                    carbs: { type: Type.NUMBER },
                    fat: { type: Type.NUMBER },
                    isUncertain: { type: Type.BOOLEAN },
                    uncertainReason: { type: Type.STRING },
                  },
                  required: [
                    'slot',
                    'timeLabel',
                    'summary',
                    'calories',
                    'protein',
                    'carbs',
                    'fat',
                    'isUncertain',
                  ],
                },
              },
              workoutDays: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayLabel: { type: Type.STRING },
                    focus: { type: Type.STRING },
                    durationMin: { type: Type.NUMBER },
                    exercises: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          sets: { type: Type.NUMBER },
                          reps: { type: Type.STRING },
                          restSec: { type: Type.NUMBER },
                          isUncertain: { type: Type.BOOLEAN },
                          uncertainReason: { type: Type.STRING },
                        },
                        required: ['name', 'sets', 'reps', 'restSec', 'isUncertain'],
                      },
                    },
                  },
                  required: ['dayLabel', 'focus', 'durationMin', 'exercises'],
                },
              },
            },
            required: ['detectedType', 'title', 'meals', 'workoutDays'],
          },
        },
      }),
    validateAndTransform: (rawParsed) => {
      if (!isPlainObject(rawParsed)) {
        return fail('AI returned an invalid plan draft.');
      }
      return ok({
        detectedType: rawParsed.detectedType === 'workout' ? ('workout' as const) : ('diet' as const),
        title: String(rawParsed.title || 'Imported Coach Plan').slice(0, 140),
        targetKcal: Math.max(1200, Math.round(Number(rawParsed.targetKcal) || 2000)),
        meals: Array.isArray(rawParsed.meals) ? rawParsed.meals : [],
        workoutDays: Array.isArray(rawParsed.workoutDays) ? rawParsed.workoutDays : [],
      });
    },
  });

  return {
    statusCode: 200,
    body: {
      ...result.data,
      usage: result.usage,
      limits: result.limits,
    },
  };
}
