import type { AddressInfo } from 'node:net';
import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyIdTokenMock = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/supabaseAdmin.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/supabaseAdmin.ts')>(
    '../src/lib/supabaseAdmin.ts'
  );
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    verifySupabaseAccessToken: verifyIdTokenMock,
  };
});

import {
  executeJsonWithProviderFailover,
  getAiProviderHealth,
  resetAiProviderCircuitBreakers,
} from '../server/ai/providerFailover.ts';
import { createApiApp } from '../server/app.ts';
import { resetRateLimitsForTests } from '../server/services/aiUsageService.ts';
import { resolveFoodQueryWithAi } from '../server/services/foodIntelligenceService.ts';
import { normalizeBarcodeCandidates } from '../server/services/nutritionService.ts';

describe('AI Failover (Groq -> OpenRouter -> Gemini), Circuit Breaker, Anti-Hallucination & Food APIs', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApiApp();
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  beforeEach(() => {
    resetAiProviderCircuitBreakers();
    resetRateLimitsForTests();
    verifyIdTokenMock.mockReset();
    verifyIdTokenMock.mockImplementation(async (token: string) => {
      if (token === 'invalid') throw new Error('Invalid token');
      return { uid: token, email_verified: true };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails over seamlessly across Groq -> OpenRouter -> Gemini and opens circuit after 3 failures', async () => {
    const calledProviders: string[] = [];
    const res1 = await executeJsonWithProviderFailover<{ ok: boolean }>({
      task: 'food_query_resolve',
      userPrompt: 'resolve mosaru',
      providerOrderOverride: ['groq', 'openrouter', 'gemini'],
      skipEnvKeyCheck: true,
      transportOverrides: {
        groq: async () => {
          calledProviders.push('groq');
          const err = new Error('Groq 429 rate limited') as Error & { status?: number };
          err.status = 429;
          throw err;
        },
        openrouter: async () => {
          calledProviders.push('openrouter');
          const err = new Error('OpenRouter 503 unavailable') as Error & { status?: number };
          err.status = 503;
          throw err;
        },
        gemini: async () => {
          calledProviders.push('gemini');
          return { text: '{"ok": true}' };
        },
      },
      validate: (raw) =>
        raw && typeof raw === 'object' && (raw as { ok?: boolean }).ok === true
          ? { ok: true, data: { ok: true } }
          : { ok: false, error: 'bad json' },
    });

    expect(res1.providerUsed).toBe('gemini');
    expect(res1.data.ok).toBe(true);
    expect(calledProviders).toContain('groq');
    expect(calledProviders).toContain('openrouter');
    expect(calledProviders).toContain('gemini');

    // Open Groq circuit after 3 consecutive provider failures
    for (let i = 0; i < 3; i++) {
      await executeJsonWithProviderFailover<{ ok: boolean }>({
        task: 'food_query_resolve',
        userPrompt: 'test circuit',
        providerOrderOverride: ['groq', 'gemini'],
        skipEnvKeyCheck: true,
        transportOverrides: {
          groq: async () => {
            throw new Error('Groq hard error');
          },
          gemini: async () => ({ text: '{"ok": true}' }),
        },
        validate: () => ({ ok: true, data: { ok: true } }),
      });
    }

    const health = getAiProviderHealth();
    expect(health.groq.circuitOpen).toBe(true);
    expect(health.groq.cooldownRemainingMs).toBeGreaterThan(0);

    // Next call must skip Groq while circuit is open and go straight to Gemini
    const afterOpenOrder: string[] = [];
    await executeJsonWithProviderFailover<{ ok: boolean }>({
      task: 'food_query_resolve',
      userPrompt: 'skip open circuit',
      providerOrderOverride: ['groq', 'gemini'],
      skipEnvKeyCheck: true,
      transportOverrides: {
        groq: async () => {
          afterOpenOrder.push('groq');
          return { text: '{"ok": true}' };
        },
        gemini: async () => {
          afterOpenOrder.push('gemini');
          return { text: '{"ok": true}' };
        },
      },
      validate: () => ({ ok: true, data: { ok: true } }),
    });
    expect(afterOpenOrder).toEqual(['gemini']);
  });

  it('rejects any AI hallucinated food IDs in Layer 5 and accepts only canonical catalog IDs', async () => {
    const result = await resolveFoodQueryWithAi({
      uid: 'u_ai_guard',
      body: { query: 'mysore festival homemade special' },
      providerOrderOverride: ['groq'],
      skipEnvKeyCheck: true,
      transportOverrides: {
        groq: async () => ({
          text: JSON.stringify({
            canonicalEnglishMeaning: 'Curd',
            bestFoodId: 'hallucinated-nonexistent-id-999',
            confidence: 0.91,
            needsClarification: false,
            candidateFoodIds: ['fake-id-2', 'sys-curd', 'in-food-249'],
            reasoning: 'Matched to curd and ragi ball',
          }),
        }),
      },
    });

    expect(result.statusCode).toBe(200);
    const body = result.body as {
      matches: Array<{ food: { id: string; name: string } }>;
      rejectedHallucinatedIds?: string[];
      providerUsed?: string;
    };
    expect(body.providerUsed).toBe('groq');
    expect(body.rejectedHallucinatedIds).toEqual(
      expect.arrayContaining(['hallucinated-nonexistent-id-999', 'fake-id-2'])
    );
    expect(body.matches.every((m) => !m.food.id.includes('hallucinated') && !m.food.id.includes('fake'))).toBe(
      true
    );
    expect(body.matches.some((m) => m.food.id === 'sys-curd')).toBe(true);
  });

  it('normalizes UPC-A 12-digit and EAN-13 leading-zero barcode candidates symmetrically', () => {
    expect(normalizeBarcodeCandidates('012345678905')).toEqual(['012345678905', '0012345678905']);
    expect(normalizeBarcodeCandidates('0012345678905')).toEqual(['0012345678905', '012345678905']);
    expect(normalizeBarcodeCandidates('8901058851234')).toEqual(['8901058851234']);
  });

  it('enforces auth (401), serves authenticated multilingual food search (200), validates label input (400), and rate limits (429)', async () => {
    const unauthSearch = await fetch(`${baseUrl}/api/foods/search?q=mosaru`);
    expect(unauthSearch.status).toBe(401);

    const authSearch = await fetch(`${baseUrl}/api/foods/search?q=mosaru`, {
      headers: { Authorization: 'Bearer user_test_1' },
    });
    expect(authSearch.status).toBe(200);
    const searchJson = (await authSearch.json()) as {
      topMatch?: { food: { name: string } };
      items?: Array<{ name: string }>;
    };
    expect(searchJson.topMatch?.food.name).toBe('Curd');
    expect(searchJson.items?.[0]?.name).toBe('Curd');

    const badLabel = await fetch(`${baseUrl}/api/ai/scan-label`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer user_test_1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ imageBase64: 'short', mimeType: 'image/jpeg' }),
    });
    expect(badLabel.status).toBe(400);

    // Exhaust label scan rate limit (15/min) cleanly on a dedicated user
    let hit429 = false;
    for (let i = 0; i < 16; i++) {
      const r = await fetch(`${baseUrl}/api/ai/scan-label`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer rate_limit_user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ imageBase64: '', mimeType: 'image/jpeg' }),
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
