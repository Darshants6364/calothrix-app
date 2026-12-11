import { supabase } from '../lib/supabase.ts';
import { normalizeEnglishFoodQuery } from '../utils/foodQueryEngine.ts';
import { makeClientRequestId } from './offlineFoodQueue.ts';

const LEARNED_ALIASES_KEY = 'calothrix_learned_query_aliases_v1';

export function getLearnedQueryAliases(userId?: string): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(`${LEARNED_ALIASES_KEY}_${userId || 'anon'}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLearnedQueryAlias(userId: string | undefined, rawQuery: string, canonicalFoodId: string): void {
  if (!rawQuery.trim() || !canonicalFoodId || typeof window === 'undefined' || !window.localStorage) return;
  const norm = normalizeEnglishFoodQuery(rawQuery);
  if (!norm || norm.length < 2) return;
  try {
    const key = `${LEARNED_ALIASES_KEY}_${userId || 'anon'}`;
    const current = getLearnedQueryAliases(userId);
    current[norm] = canonicalFoodId;
    window.localStorage.setItem(key, JSON.stringify(current));
  } catch {
    // Ignore quota errors
  }
}

export async function recordFoodSearchAnalytics(params: {
  userId?: string;
  rawQuery: string;
  resolvedFoodId?: string;
  resolutionLayer?: string;
  confidence?: number;
  wasAiFallback?: boolean;
  confirmedByUser?: boolean;
  latencyMs?: number;
}): Promise<void> {
  const norm = normalizeEnglishFoodQuery(params.rawQuery);
  if (params.confirmedByUser && params.resolvedFoodId) {
    saveLearnedQueryAlias(params.userId, params.rawQuery, params.resolvedFoodId);
  }
  if (!params.userId || !norm) return;
  try {
    await supabase.from('food_search_analytics').insert({
      id: makeClientRequestId('fsa'),
      user_id: params.userId,
      raw_query: params.rawQuery.slice(0, 160),
      normalized_query: norm.slice(0, 160),
      resolved_food_id: params.resolvedFoodId || null,
      resolution_layer: params.resolutionLayer || null,
      confidence: typeof params.confidence === 'number' ? params.confidence : null,
      was_ai_fallback: Boolean(params.wasAiFallback),
      confirmed_by_user: Boolean(params.confirmedByUser),
      latency_ms: typeof params.latencyMs === 'number' ? Math.max(0, Math.round(params.latencyMs)) : null,
    });
  } catch {
    // Best-effort analytics; never block user flow
  }
}
