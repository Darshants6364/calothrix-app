import { describe, expect, it } from 'vitest';
import { VERIFIED_CANONICAL_FOODS_DATA } from '../src/data/indianFoods.ts';
import { resolveFoodQueryDeterministic, type FoodQueryOptions } from '../src/utils/foodQueryEngine.ts';

interface EvalCase {
  query: string;
  expectedRegex: RegExp | null; // null => negative / nonsense query (must not false-positive)
  bucket:
    | 'english_exact'
    | 'english_typo'
    | 'kannada_phonetic'
    | 'hindi_phonetic'
    | 'tamil_phonetic'
    | 'telugu_phonetic'
    | 'unicode_script'
    | 'modifier_distinct'
    | 'negative_nonsense';
  options?: FoodQueryOptions;
}

const EVAL_DATASET: EvalCase[] = [
  // 1. Exact English canonical & synonyms
  { query: 'curd', expectedRegex: /^Curd$/i, bucket: 'english_exact' },
  { query: 'yogurt', expectedRegex: /curd|yogurt/i, bucket: 'english_exact' },
  { query: 'chapati', expectedRegex: /^Chapati$/i, bucket: 'english_exact' },
  { query: 'ragi ball', expectedRegex: /^Ragi ball$/i, bucket: 'english_exact' },
  { query: 'idli', expectedRegex: /idli/i, bucket: 'english_exact' },
  { query: 'paneer', expectedRegex: /paneer/i, bucket: 'english_exact' },
  { query: 'brown rice', expectedRegex: /brown rice/i, bucket: 'english_exact' },
  { query: 'grilled chicken breast', expectedRegex: /chicken breast/i, bucket: 'english_exact' },

  // 2. Common English misspellings & concatenated queries
  { query: 'chiken breast', expectedRegex: /chicken/i, bucket: 'english_typo' },
  { query: 'panner', expectedRegex: /paneer/i, bucket: 'english_typo' },
  { query: 'chappati', expectedRegex: /chapati|roti/i, bucket: 'english_typo' },
  { query: 'biriyani', expectedRegex: /biryani/i, bucket: 'english_typo' },
  { query: 'omelet', expectedRegex: /omelette|egg/i, bucket: 'english_typo' },
  { query: 'avacado', expectedRegex: /avocado/i, bucket: 'english_typo' },
  { query: 'masaladosa', expectedRegex: /masala dosa/i, bucket: 'english_typo' },

  // 3. Kannada phonetic transliterations
  { query: 'ragi mudde', expectedRegex: /^Ragi ball$/i, bucket: 'kannada_phonetic' },
  { query: 'ragi muddu', expectedRegex: /^Ragi ball$/i, bucket: 'kannada_phonetic' },
  { query: 'muddu', expectedRegex: /^Ragi ball$/i, bucket: 'kannada_phonetic', options: { recentQueries: ['saaru'] } },
  { query: 'mosaru', expectedRegex: /^Curd$/i, bucket: 'kannada_phonetic' },
  { query: 'jolada rotti', expectedRegex: /jowar|bhakri|roti/i, bucket: 'kannada_phonetic' },
  { query: 'akki rotti', expectedRegex: /rice|roti|akki/i, bucket: 'kannada_phonetic' },
  { query: 'uppittu', expectedRegex: /upma/i, bucket: 'kannada_phonetic' },
  { query: 'bisi bele bath', expectedRegex: /bisi bele|sambar rice/i, bucket: 'kannada_phonetic' },

  // 4. Hindi phonetic transliterations
  { query: 'dahi', expectedRegex: /^Curd$/i, bucket: 'hindi_phonetic' },
  { query: 'chaas', expectedRegex: /buttermilk|chaas/i, bucket: 'hindi_phonetic' },
  { query: 'roti', expectedRegex: /chapati|roti/i, bucket: 'hindi_phonetic' },
  { query: 'rajma', expectedRegex: /rajma|kidney bean/i, bucket: 'hindi_phonetic' },
  { query: 'bhindi', expectedRegex: /bhindi|okra|lady/i, bucket: 'hindi_phonetic' },
  { query: 'palak paneer', expectedRegex: /palak paneer/i, bucket: 'hindi_phonetic' },
  { query: 'moong dal', expectedRegex: /moong|green gram/i, bucket: 'hindi_phonetic' },
  { query: 'poha', expectedRegex: /poha|flattened rice/i, bucket: 'hindi_phonetic' },

  // 5. Tamil phonetic transliterations
  { query: 'thayir', expectedRegex: /^Curd$/i, bucket: 'tamil_phonetic' },
  { query: 'dosai', expectedRegex: /dosa/i, bucket: 'tamil_phonetic' },
  { query: 'thosai', expectedRegex: /dosa/i, bucket: 'tamil_phonetic' },
  { query: 'ven pongal', expectedRegex: /pongal/i, bucket: 'tamil_phonetic' },
  { query: 'sambhar', expectedRegex: /sambar/i, bucket: 'tamil_phonetic' },

  // 6. Telugu phonetic transliterations
  { query: 'perugu', expectedRegex: /^Curd$/i, bucket: 'telugu_phonetic' },
  { query: 'pesarattu', expectedRegex: /pesarattu/i, bucket: 'telugu_phonetic' },
  { query: 'pesaratu', expectedRegex: /pesarattu/i, bucket: 'telugu_phonetic' },

  // 7. Regional Unicode scripts
  { query: 'ರಾಗಿ ಮುದ್ದೆ', expectedRegex: /^Ragi ball$/i, bucket: 'unicode_script' },
  { query: 'ಮೊಸರು', expectedRegex: /^Curd$/i, bucket: 'unicode_script' },
  { query: 'दही', expectedRegex: /^Curd$/i, bucket: 'unicode_script' },
  { query: 'தயிர்', expectedRegex: /^Curd$/i, bucket: 'unicode_script' },
  { query: 'పెరుగు', expectedRegex: /^Curd$/i, bucket: 'unicode_script' },

  // 8. Dish modifier discrimination
  { query: 'masala dosa', expectedRegex: /^Masala dosa$/i, bucket: 'modifier_distinct' },
  { query: 'plain dosa', expectedRegex: /^Plain dosa$/i, bucket: 'modifier_distinct' },

  // 9. Nonsense negative queries (0 false positives!)
  { query: 'xyzqwkjh', expectedRegex: null, bucket: 'negative_nonsense' },
  { query: 'qwertyuiop99', expectedRegex: null, bucket: 'negative_nonsense' },
  { query: 'zzzzzzzzzz', expectedRegex: null, bucket: 'negative_nonsense' },
];

describe('5-Layer Multilingual Food Query Understanding Evaluation', () => {
  it('achieves >=90% Top-1 & >=95% Top-3 accuracy, 0% false positives on nonsense, and <50ms p95 latency', () => {
    const positiveCases = EVAL_DATASET.filter((c) => c.expectedRegex !== null);
    const negativeCases = EVAL_DATASET.filter((c) => c.expectedRegex === null);

    let top1Hits = 0;
    let top3Hits = 0;
    let aiFallbackNeeded = 0;
    let falsePositives = 0;
    const latencies: number[] = [];
    const misses: string[] = [];

    for (const tc of positiveCases) {
      const t0 = performance.now();
      const res = resolveFoodQueryDeterministic(tc.query, VERIFIED_CANONICAL_FOODS_DATA, {
        limit: 10,
        ...(tc.options || {}),
      });
      latencies.push(performance.now() - t0);
      if (res.shouldInvokeAi) aiFallbackNeeded += 1;

      const top1Name = res.topMatch?.food.name || res.matches[0]?.food.name || '';
      const top3Names = res.matches.slice(0, 3).map((m) => m.food.name);

      if (tc.expectedRegex!.test(top1Name)) {
        top1Hits += 1;
      } else {
        misses.push(`[${tc.bucket}] "${tc.query}" -> got "${top1Name}" (top3: ${top3Names.join(', ')})`);
      }

      if (top3Names.some((n) => tc.expectedRegex!.test(n))) {
        top3Hits += 1;
      }
    }

    for (const nc of negativeCases) {
      const t0 = performance.now();
      const res = resolveFoodQueryDeterministic(nc.query, VERIFIED_CANONICAL_FOODS_DATA, {
        limit: 10,
      });
      latencies.push(performance.now() - t0);
      if (res.topMatch !== null || res.matches.length > 0) {
        falsePositives += 1;
      }
    }

    latencies.sort((a, b) => a - b);
    const p50Ms = latencies[Math.floor(latencies.length * 0.5)] || 0;
    const p95Ms = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] || 0;
    const top1AccuracyPct = (top1Hits / positiveCases.length) * 100;
    const top3AccuracyPct = (top3Hits / positiveCases.length) * 100;
    const falsePositivePct = (falsePositives / negativeCases.length) * 100;
    const aiFallbackRatePct = (aiFallbackNeeded / positiveCases.length) * 100;

    console.info(
      `[FoodQueryEval] N=${EVAL_DATASET.length} (pos=${positiveCases.length}, neg=${negativeCases.length}) | Top-1=${top1AccuracyPct.toFixed(1)}% | Top-3=${top3AccuracyPct.toFixed(1)}% | FP=${falsePositivePct.toFixed(1)}% | AI_Fallback=${aiFallbackRatePct.toFixed(1)}% | p50=${p50Ms.toFixed(2)}ms | p95=${p95Ms.toFixed(2)}ms`
    );
    if (misses.length > 0) {
      console.info('[FoodQueryEval Misses]', misses);
    }

    expect(top1AccuracyPct).toBeGreaterThanOrEqual(90);
    expect(top3AccuracyPct).toBeGreaterThanOrEqual(95);
    expect(falsePositivePct).toBe(0);
    expect(aiFallbackRatePct).toBeLessThanOrEqual(15);
    expect(p95Ms).toBeLessThan(50);
  });

  it('requires clarification for ambiguous bare "muddu" without context and disambiguates with South Indian meal context', () => {
    const bare = resolveFoodQueryDeterministic('muddu', VERIFIED_CANONICAL_FOODS_DATA);
    expect(bare.ambiguous).toBe(true);
    expect(bare.needsClarification).toBe(true);
    expect(bare.topMatch).toBeNull();
    expect(bare.matches[0]?.food.name).toBe('Ragi ball');

    const contextual = resolveFoodQueryDeterministic('muddu', VERIFIED_CANONICAL_FOODS_DATA, {
      recentQueries: ['saaru', 'mosaru'],
    });
    expect(contextual.needsClarification).toBe(false);
    expect(contextual.topMatch?.food.name).toBe('Ragi ball');
  });

  it('keeps learned user aliases strictly isolated and allows instant resolution override without touching canonical catalog', () => {
    const customResolved = resolveFoodQueryDeterministic('amma special breakfast', VERIFIED_CANONICAL_FOODS_DATA, {
      learnedAliases: { 'amma special breakfast': 'in-food-249' },
    });
    expect(customResolved.topMatch?.food.name).toBe('Ragi ball');
    expect(customResolved.topMatch?.layer).toBe('learned_alias');
  });
});
