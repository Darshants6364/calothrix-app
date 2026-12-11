import type {
  FoodHouseholdMeasure,
  FoodItem,
  FoodQueryResolution,
  LabelScanResult,
} from '../../types/calotrix.ts';
import { apiRequest } from './apiClient.ts';

export interface BarcodeProductLookup {
  barcode: string;
  verified?: boolean;
  name: string;
  brand: string;
  servingLabel: string;
  servingGrams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  per100g: { calories: number; protein: number; carbs: number; fat: number; fiber?: number };
  householdMeasures: FoodHouseholdMeasure[];
}

export async function lookupBarcodeApi(
  cleanCode: string
): Promise<{ found: boolean; barcode?: string; cacheHit?: string; product?: BarcodeProductLookup }> {
  return apiRequest(`/api/foods/barcode/${encodeURIComponent(cleanCode)}`, {
    method: 'GET',
    authMode: 'required',
    timeoutMs: 12_000,
    fallbackError: 'Could not look up barcode.',
  });
}

export async function readBarcodeImageApi(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<{
  found: boolean;
  barcode?: string;
  ocrBarcode?: string;
  product?: BarcodeProductLookup;
  error?: string;
}> {
  return apiRequest('/api/foods/read-barcode-image', {
    method: 'POST',
    authMode: 'required',
    body: params,
    timeoutMs: 18_000,
    fallbackError: 'Could not read barcode digits from image.',
  });
}

export async function searchFoodsApi(params: {
  query: string;
  category?: string;
  limit?: number;
}): Promise<FoodQueryResolution & { items?: FoodItem[] }> {
  const qs = new URLSearchParams();
  qs.set('q', params.query);
  if (params.category) qs.set('category', params.category);
  if (params.limit) qs.set('limit', String(params.limit));
  return apiRequest(`/api/foods/search?${qs.toString()}`, {
    method: 'GET',
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Could not search foods.',
  });
}

export async function toggleFavoriteFoodApi(params: {
  foodId: string;
  isFavorite: boolean;
  preferredPortionLabel?: string;
  preferredGrams?: number;
}): Promise<{ ok: boolean; foodId: string; isFavorite: boolean }> {
  return apiRequest('/api/foods/favorites', {
    method: 'POST',
    authMode: 'required',
    body: params,
    timeoutMs: 10_000,
    fallbackError: 'Could not update favorite.',
  });
}

export async function scanNutritionLabelApi(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<
  LabelScanResult & {
    qualityStatus?: string;
    validationStatus?: string;
    providerUsed?: string;
    modelUsed?: string;
  }
> {
  return apiRequest('/api/ai/scan-label', {
    method: 'POST',
    authMode: 'required',
    body: params,
    timeoutMs: 25_000,
    fallbackError: 'Could not scan nutrition label.',
  });
}
