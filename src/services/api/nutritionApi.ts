import type { FoodHouseholdMeasure } from '../../types/calotrix.ts';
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
  per100g: { calories: number; protein: number; carbs: number; fat: number };
  householdMeasures: FoodHouseholdMeasure[];
}

export async function lookupBarcodeApi(
  cleanCode: string
): Promise<{ found: boolean; barcode?: string; product?: BarcodeProductLookup }> {
  return apiRequest(`/api/barcode/${encodeURIComponent(cleanCode)}`, {
    method: 'GET',
    authMode: 'required',
    timeoutMs: 10_000,
    fallbackError: 'Could not look up barcode.',
  });
}
