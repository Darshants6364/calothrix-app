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
    isSupabaseConfigured: () => true,
    verifySupabaseAccessToken: verifyIdTokenMock,
  };
});

import { callGeminiWithResilience, formatGeminiApiError } from '../server/ai/orchestrator.ts';
import { createApiApp } from '../server/app.ts';
import {
  checkUserRateLimit,
  estimateGeminiCost,
  getRecentAiErrors,
  logAiExecutionError,
  resetRateLimitsForTests,
} from '../server/services/aiUsageService.ts';
import {
  checkAdminDocWithCallerToken,
  verifyTrainerClientRelationship,
} from '../server/services/authPermissionsService.ts';
import { dispatchInAppNotificationRest } from '../server/services/notificationService.ts';
import { createRestWeeklyAdaptiveRepository } from '../server/services/weeklyAdaptiveService.ts';

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
  });
}

function notFoundRowResponse() {
  return jsonResponse(
    {
      code: 'PGRST116',
      details: 'The result contains 0 rows',
      hint: null,
      message: 'JSON object requested, multiple (or no) rows returned',
    },
    406
  );
}

describe('Phase 1 Backend Security, AI Resilience & API Routing', () => {
  const originalFetch = globalThis.fetch;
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
    resetRateLimitsForTests();
    verifyIdTokenMock.mockReset();
    verifyIdTokenMock.mockImplementation(async (token: string) => {
      if (token === 'invalid') throw new Error('Invalid token');
      return { uid: token, email_verified: true };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('enforces per-user rate limit windows, calculates token cost, and logs AI errors', () => {
    const a = checkUserRateLimit('ai:user_1', 2, 60_000);
    const b = checkUserRateLimit('ai:user_1', 2, 60_000);
    const c = checkUserRateLimit('ai:user_1', 2, 60_000);

    expect(a.allowed).toBe(true);
    expect(b.allowed).toBe(true);
    expect(c.allowed).toBe(false);
    expect(c.retryAfterSec).toBeGreaterThanOrEqual(1);

    const cost = estimateGeminiCost(
      { promptTokenCount: 1000, candidatesTokenCount: 500 },
      'gemini-4-hydrogen'
    );
    expect(cost.promptTokens).toBe(1000);
    expect(cost.outputTokens).toBe(500);
    expect(cost.estimatedCostUsd).toBeGreaterThan(0);
    expect(cost.estimatedCostInr).toBeGreaterThan(0);

    logAiExecutionError({
      task: 'workout_plan',
      uid: 'u1',
      model: 'gemini-4-hydrogen',
      promptVersion: 'workout_plan@2026.12.1',
      statusCode: 503,
      message: 'Overloaded',
    });
    expect(getRecentAiErrors()).toHaveLength(1);
    expect(getRecentAiErrors()[0].task).toBe('workout_plan');
  });

  it('retries transient 503 onto fallback Gemini model, times out at 504, and never retries 400', async () => {
    const triedModels: string[] = [];
    const res = await callGeminiWithResilience({
      primaryModel: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.1-flash-lite'],
      maxAttemptsPerModel: 1,
      baseBackoffMs: 5,
      timeoutMs: 1000,
      execute: async (modelName) => {
        triedModels.push(modelName);
        if (modelName === 'gemini-4-hydrogen') {
          throw new Error(
            JSON.stringify({
              error: { code: 503, message: 'High demand', status: 'UNAVAILABLE' },
            })
          );
        }
        return 'ok-fallback';
      },
    });
    expect(res).toEqual({ result: 'ok-fallback', model: 'gemini-3.1-flash-lite' });
    expect(triedModels).toEqual(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);

    // Non-transient 400 error stops immediately on first attempt
    let attempts = 0;
    await expect(
      callGeminiWithResilience({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-3.1-flash-lite'],
        maxAttemptsPerModel: 2,
        baseBackoffMs: 5,
        execute: async () => {
          attempts += 1;
          throw { status: 400, message: 'Invalid argument' };
        },
      })
    ).rejects.toBeDefined();
    expect(attempts).toBe(1);

    // Timeout surfaces 504 cleanly
    let timeoutErr: unknown;
    try {
      await callGeminiWithResilience({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: [],
        maxAttemptsPerModel: 1,
        timeoutMs: 15,
        execute: () => new Promise((resolve) => setTimeout(() => resolve('late'), 200)),
      });
    } catch (err) {
      timeoutErr = err;
    }
    const formatted = formatGeminiApiError(timeoutErr, 'fallback');
    expect(formatted.statusCode).toBe(504);
  });

  it('verifies trainer-client relationship and granular sharing flags on backend', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rest/v1/trainer_links') && url.includes('id=eq.trainer_1_client_1')) {
        return jsonResponse({
          id: 'trainer_1_client_1',
          trainer_id: 'trainer_1',
          client_id: 'client_1',
          status: 'active',
          share_food: true,
          share_workouts: false,
          share_weight: true,
          share_photos: false,
        });
      }
      if (url.includes('/rest/v1/trainer_links') && url.includes('id=eq.trainer_paused_client_1')) {
        return jsonResponse({
          id: 'trainer_paused_client_1',
          trainer_id: 'trainer_paused',
          client_id: 'client_1',
          status: 'paused',
          share_food: true,
          share_workouts: true,
          share_weight: true,
          share_photos: true,
        });
      }
      if (url.includes('/rest/v1/admins') && url.includes('uid=eq.admin_1')) {
        return jsonResponse({ uid: 'admin_1', role: 'admin' });
      }
      return notFoundRowResponse();
    }) as typeof fetch;

    const foodOk = await verifyTrainerClientRelationship({
      trainerId: 'trainer_1',
      clientId: 'client_1',
      requiredScope: 'food',
      authHeader: 'Bearer trainer_1',
    });
    expect(foodOk.allowed).toBe(true);

    const workoutsDenied = await verifyTrainerClientRelationship({
      trainerId: 'trainer_1',
      clientId: 'client_1',
      requiredScope: 'workouts',
      authHeader: 'Bearer trainer_1',
    });
    expect(workoutsDenied.allowed).toBe(false);
    expect(workoutsDenied.reason).toBe('sharing_disabled');

    const pausedDenied = await verifyTrainerClientRelationship({
      trainerId: 'trainer_paused',
      clientId: 'client_1',
      requiredScope: 'food',
      authHeader: 'Bearer trainer_paused',
    });
    expect(pausedDenied.allowed).toBe(false);
    expect(pausedDenied.reason).toBe('link_inactive');

    const unlinkedDenied = await verifyTrainerClientRelationship({
      trainerId: 'trainer_stranger',
      clientId: 'client_1',
      authHeader: 'Bearer trainer_stranger',
    });
    expect(unlinkedDenied.allowed).toBe(false);
    expect(unlinkedDenied.reason).toBe('not_linked');

    expect(await checkAdminDocWithCallerToken('admin_1', 'Bearer admin_1')).toBe(true);
    expect(await checkAdminDocWithCallerToken('regular_1', 'Bearer regular_1')).toBe(false);
  });

  it('enforces auth, admin RBAC, trainer access, notification dispatch, and AI quota via HTTP routes', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/admins') && url.includes('uid=eq.admin_1')) {
        return jsonResponse({ uid: 'admin_1', role: 'admin' });
      }
      if (url.includes('/rest/v1/trainer_links') && url.includes('id=eq.trainer_1_client_1')) {
        return jsonResponse({
          id: 'trainer_1_client_1',
          trainer_id: 'trainer_1',
          client_id: 'client_1',
          status: 'active',
          share_food: true,
          share_workouts: false,
          share_weight: true,
          share_photos: false,
        });
      }
      if (url.includes('/rest/v1/app_config') && url.includes('id=eq.limits')) {
        return jsonResponse({
          id: 'limits',
          free_ai_scans_per_week: 2,
        });
      }
      if (url.includes('/rest/v1/users') && url.includes('uid=eq.client_quota')) {
        return jsonResponse({
          uid: 'client_quota',
          is_pro: false,
          sex: 'male',
          timezone: 'Asia/Kolkata',
        });
      }
      if (url.includes('/rest/v1/ai_scans')) {
        if ((init?.method || 'GET').toUpperCase() === 'HEAD') {
          return jsonResponse(null, 200, { 'content-range': '0-1/2' });
        }
        return jsonResponse([
          { id: 'scan_1', scan_type: 'meal_photo' },
          { id: 'scan_2', scan_type: 'meal_photo' },
        ]);
      }
      return notFoundRowResponse();
    }) as typeof fetch;

    // 1. Health endpoint
    const healthRes = await originalFetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, service: 'calotrix-api' });

    // 2. Unauthenticated protected endpoints return 401
    expect((await originalFetch(`${baseUrl}/api/admin/session`)).status).toBe(401);
    expect(
      (
        await originalFetch(`${baseUrl}/api/ai/generate-workout-plan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status
    ).toBe(401);
    expect(
      (await originalFetch(`${baseUrl}/api/trainer/clients/client_1/access?scope=food`)).status
    ).toBe(401);

    // 3. Admin RBAC: non-admin -> 403, admin -> 200
    const nonAdminRes = await originalFetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer regular_user' },
    });
    expect(nonAdminRes.status).toBe(403);

    const adminRes = await originalFetch(`${baseUrl}/api/admin/session`, {
      headers: { Authorization: 'Bearer admin_1' },
    });
    expect(adminRes.status).toBe(200);
    expect(await adminRes.json()).toEqual({ ok: true, isAdmin: true, uid: 'admin_1' });

    // 4. Trainer granular scope enforcement endpoint
    const scopeOk = await originalFetch(
      `${baseUrl}/api/trainer/clients/client_1/access?scope=food`,
      { headers: { Authorization: 'Bearer trainer_1' } }
    );
    expect(scopeOk.status).toBe(200);

    const scopeDenied = await originalFetch(
      `${baseUrl}/api/trainer/clients/client_1/access?scope=workouts`,
      { headers: { Authorization: 'Bearer trainer_1' } }
    );
    expect(scopeDenied.status).toBe(403);
    const scopeDeniedJson = (await scopeDenied.json()) as { reason?: string };
    expect(scopeDeniedJson.reason).toBe('sharing_disabled');

    // 5. Notification dispatch rejects unlinked stranger with 403
    const unlinkedNotif = await originalFetch(`${baseUrl}/api/notifications/dispatch`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer stranger_user',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: 'client_1',
        category: 'alerts',
        title: 'Hello',
        body: 'Test',
      }),
    });
    expect(unlinkedNotif.status).toBe(403);

    // 6. Meal photo weekly free quota enforcement returns 429
    const quotaHit = await originalFetch(`${baseUrl}/api/ai/analyze-meal-photo`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer client_quota',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        scanMode: 'food',
      }),
    });
    expect(quotaHit.status).toBe(429);
    const quotaJson = (await quotaHit.json()) as { error?: string };
    expect(quotaJson.error).toContain('Weekly free AI limit reached');

    // 7. Scheduler tick cleanly returns 401 without cron secret or auth, and 403 for non-admin
    const unauthTick = await originalFetch(`${baseUrl}/api/jobs/weekly-coaching/tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: [] }),
    });
    expect(unauthTick.status).toBe(401);

    const nonAdminTick = await originalFetch(`${baseUrl}/api/jobs/weekly-coaching/tick`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer regular_user',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targets: [] }),
    });
    expect(nonAdminTick.status).toBe(403);
  });

  it('preserves notificationRateLimits windowStart and strips immutable keys on diet plan updates', async () => {
    const writes: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const activeWindowIso = new Date(Date.now() - 10_000).toISOString();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'POST' || method === 'PATCH') {
        const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        writes.push({ url, method, body: parsed });
        return jsonResponse(null, 201);
      }
      if (url.includes('/rest/v1/notification_rate_limits') && url.includes('sender_id=eq.u_notif')) {
        return jsonResponse({
          sender_id: 'u_notif',
          window_start: activeWindowIso,
          count: 2,
        });
      }
      if (url.includes('/rest/v1/users') && url.includes('uid=eq.u_notif')) {
        return jsonResponse({
          uid: 'u_notif',
        });
      }
      return notFoundRowResponse();
    }) as typeof fetch;

    const notifRes = await dispatchInAppNotificationRest({
      authHeader: 'Bearer tok_notif',
      input: {
        userId: 'u_notif',
        senderId: 'u_notif',
        category: 'plans',
        title: 'Plan update',
        body: 'Ready to review.',
      },
    });
    expect(notifRes.dispatched).toBe(true);
    const rateWrite = writes.find((w) => w.url.includes('/rest/v1/notification_rate_limits'));
    expect(rateWrite).toBeDefined();
    expect(rateWrite!.body.count).toBe(3);
    expect(rateWrite!.body.window_start).toBe(activeWindowIso);

    const repo = createRestWeeklyAdaptiveRepository();
    await repo.saveDietPlan(
      {
        ownerId: 'u_notif',
        title: 'Adapted Diet',
        targetKcal: 2100,
        isTemplate: false,
        status: 'active',
        days: [],
        id: 'diet_existing',
      } as never,
      'diet_existing',
      'Bearer tok_notif'
    );
    const dietWrite = writes.find((w) => w.url.includes('/rest/v1/diet_plans'));
    expect(dietWrite).toBeDefined();
    expect(dietWrite!.method).toBe('PATCH');
    expect(dietWrite!.body.id).toBeUndefined();
    expect(dietWrite!.body.title).toBe('Adapted Diet');
    expect(dietWrite!.body.created_at).toBeUndefined();
  });
});
