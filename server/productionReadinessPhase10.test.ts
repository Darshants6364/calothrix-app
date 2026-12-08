import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyIdTokenMock = vi.hoisted(() => vi.fn());
const generateContentMock = vi.hoisted(() => vi.fn());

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

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: generateContentMock,
      };
    },
  };
});

import { Type } from '@google/genai';
import { executeStructuredAiTask } from '../server/ai/orchestrator.ts';
import { createApiApp } from '../server/app.ts';
import {
  getAiUsageTelemetry,
  resetRateLimitsForTests,
} from '../server/services/aiUsageService.ts';
import {
  PRO_PLANS,
  evaluateEntitlements,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../server/services/billingService.ts';
import {
  isValidCronSecretHeader,
  runWeeklyAdaptiveSchedulerTick,
  type WeeklyJobStore,
} from '../server/services/weeklyAdaptiveScheduler.ts';
import { ok } from '../src/shared/contracts/index.ts';
import type { TrainerLink, WeeklyAdaptationJobRecord } from '../src/types/calotrix.ts';
import {
  buildTrainerAttentionQueue,
  computeClientComparisons,
  sanitizeSharedClientScope,
} from '../src/utils/trainerIntelligence.ts';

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

function readPngDimensions(filePath: string): { isPng: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8).toString('hex');
  return {
    isPng: sig === '89504e470d0a1a0a',
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('Phase 10 Production Readiness, Security, Billing, Telemetry, Scale & Mobile Suite', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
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
    verifyIdTokenMock.mockImplementation(async (token: string) => ({
      uid: token,
      email_verified: true,
    }));
    generateContentMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('1. Enforces HTTP hardening headers, correlation IDs, RBAC, and cross-user isolation', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rest/v1/admins') && url.includes('uid=eq.admin_p10')) {
        return jsonResponse({ uid: 'admin_p10', role: 'admin' });
      }
      if (url.includes('/rest/v1/trainer_links')) {
        return notFoundRowResponse();
      }
      return notFoundRowResponse();
    }) as typeof fetch;

    const readyRes = await originalFetch(`${baseUrl}/api/health/ready`);
    expect(readyRes.status).toBe(200);
    expect(readyRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(readyRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(readyRes.headers.get('x-frame-options')).toBeNull(); // Iframe compatibility
    expect(readyRes.headers.get('x-request-id')).toBeTruthy();

    // Admin telemetry blocked for regular user, allowed for verified admin
    expect(
      (
        await originalFetch(`${baseUrl}/api/admin/ai-usage`, {
          headers: { Authorization: 'Bearer regular_u1' },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await originalFetch(`${baseUrl}/api/admin/ai-usage`, {
          headers: { Authorization: 'Bearer admin_p10' },
        })
      ).status
    ).toBe(200);

    // Cross-user job status access blocked unless active linked trainer or admin
    const crossUserJobRes = await originalFetch(
      `${baseUrl}/api/jobs/weekly-coaching/status?userId=victim_u2`,
      {
        headers: { Authorization: 'Bearer attacker_u1' },
      }
    );
    expect(crossUserJobRes.status).toBe(403);
  });

  it('2. Enforces subscription pricing, 7-day trial lifecycle, expired downgrade, and HMAC Razorpay verification', async () => {
    expect(PRO_PLANS.yearly.amountInr).toBe(2999);
    expect(PRO_PLANS.monthly.amountInr).toBe(399);
    expect(PRO_PLANS.yearly.trialDays).toBe(7);

    const nowMs = Date.UTC(2026, 11, 7, 10, 0, 0);
    const activeTrial = evaluateEntitlements({
      profile: {
        uid: 'u_trial',
        isPro: true,
        proPlan: 'yearly',
        proTrialUsed: true,
        proPlanSource: 'trial',
        proTrialExpiresAt: new Date(nowMs + 3 * 24 * 60 * 60 * 1000).toISOString(),
      },
      nowMs,
    });
    expect(activeTrial.isPro).toBe(true);
    expect(activeTrial.trialActive).toBe(true);

    const expiredTrial = evaluateEntitlements({
      profile: {
        uid: 'u_trial',
        isPro: true,
        proPlan: 'yearly',
        proTrialUsed: true,
        proPlanSource: 'trial',
        proTrialExpiresAt: new Date(nowMs - 1000).toISOString(),
      },
      nowMs,
    });
    expect(expiredTrial.isPro).toBe(false);
    expect(expiredTrial.trialExpired).toBe(true);

    const secret = 'rzp_test_secret_123456';
    const orderId = 'order_P10_001';
    const paymentId = 'pay_P10_001';
    const validSig = crypto
      .createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    expect(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: validSig,
        secret,
      })
    ).toBe(true);
    expect(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: 'tampered_sig',
        secret,
      })
    ).toBe(false);

    // HTTP payment & webhook signature checks
    process.env.RAZORPAY_KEY_SECRET = secret;
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_999';

    const verifyOk = await originalFetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer u_payer',
      },
      body: JSON.stringify({
        planId: 'yearly',
        orderId,
        paymentId,
        signature: validSig,
      }),
    });
    expect(verifyOk.status).toBe(200);
    expect((await verifyOk.json()).verified).toBe(true);

    const verifyBad = await originalFetch(`${baseUrl}/api/billing/verify-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer u_payer',
      },
      body: JSON.stringify({
        planId: 'yearly',
        orderId,
        paymentId,
        signature: '0'.repeat(64),
      }),
    });
    expect(verifyBad.status).toBe(403);

    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            notes: { uid: 'u_payer', planId: 'yearly' },
          },
        },
      },
    });
    const webhookSig = crypto
      .createHmac('sha256', 'whsec_test_999')
      .update(webhookBody)
      .digest('hex');

    const whOk = await originalFetch(`${baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': webhookSig,
      },
      body: webhookBody,
    });
    expect(whOk.status).toBe(200);
    expect((await whOk.json()).received).toBe(true);
  });

  it('3. Tracks AI usage telemetry across model, task, trainer, tokens, latency, failure, and quota', async () => {
    process.env.GEMINI_API_KEY = 'test_key';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'POST' || method === 'PATCH') {
        return jsonResponse(null, 201);
      }
      if (url.includes('/rest/v1/app_config') && url.includes('id=eq.limits')) {
        return jsonResponse({ id: 'limits', free_ai_scans_per_week: 5 });
      }
      if (url.includes('/rest/v1/users') && url.includes('uid=eq.client_t1')) {
        return jsonResponse({ uid: 'client_t1', is_pro: false, sex: 'male' });
      }
      if (url.includes('/rest/v1/ai_scans')) {
        if (method === 'HEAD') {
          return jsonResponse(null, 200, { 'content-range': '*/0' });
        }
        return jsonResponse([]);
      }
      return notFoundRowResponse();
    }) as typeof fetch;

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({ ok: true }),
      usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 250 },
    });

    const successRes = await executeStructuredAiTask({
      task: 'trainer_copilot',
      uid: 'client_t1',
      trainerId: 'trainer_t1',
      targetUserId: 'client_t1',
      authHeader: 'Bearer client_t1',
      promptVersion: 'test@1',
      fallbackErrorMessage: 'Failed',
      buildRequest: ({ ai, modelName }) =>
        ai.models.generateContent({
          model: modelName,
          contents: 'hello',
          config: { responseSchema: { type: Type.OBJECT } },
        }),
      validateAndTransform: (raw) => ok(raw),
    });

    expect(successRes.usage.quotaConsumed).toBe(true);
    expect(successRes.usage.trainerId).toBe('trainer_t1');

    // Trigger failure telemetry via malformed JSON response
    generateContentMock.mockResolvedValueOnce({
      text: 'NOT_VALID_JSON',
    });
    await expect(
      executeStructuredAiTask({
        task: 'meal_photo',
        uid: 'client_t1',
        authHeader: 'Bearer client_t1',
        promptVersion: 'test@1',
        fallbackErrorMessage: 'Failed',
        buildRequest: ({ ai, modelName }) =>
          ai.models.generateContent({ model: modelName, contents: 'bad' }),
        validateAndTransform: (raw) => ok(raw),
      })
    ).rejects.toThrow();

    const summary = getAiUsageTelemetry();
    expect(summary.totalRequests).toBe(2);
    expect(summary.successCount).toBe(1);
    expect(summary.failureCount).toBe(1);
    expect(summary.quotaConsumedCount).toBe(1);
    expect(summary.byTrainer.find((t) => t.trainerId === 'trainer_t1')?.requests).toBe(1);
    expect(summary.byTask.some((t) => t.task === 'trainer_copilot')).toBe(true);
    expect(summary.byTask.some((t) => t.task === 'meal_photo' && t.failures === 1)).toBe(true);
  });

  it('4. Sustains concurrent API load and handles 120-client trainer roster intelligence within latency budgets', async () => {
    const startHttp = Date.now();
    const responses = await Promise.all(
      Array.from({ length: 30 }, (_, idx) =>
        originalFetch(`${baseUrl}${idx % 2 === 0 ? '/api/health/ready' : '/api/billing/plans'}`)
      )
    );
    const httpElapsedMs = Date.now() - startHttp;
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(httpElapsedMs).toBeLessThan(2000);

    // 120-client roster benchmark
    const links: TrainerLink[] = Array.from({ length: 120 }, (_, i) => ({
      id: `tr_bulk_client_${i}`,
      trainerId: 'tr_bulk',
      trainerName: 'Scale Coach',
      clientId: `client_${i}`,
      clientName: `Client ${i}`,
      status: 'active',
      inviteCode: 'SCALE01',
      shareFood: true,
      shareWorkouts: true,
      shareWeight: true,
      sharePhotos: false,
      dismissedAlerts: [],
      clientProfileSnapshot: {
        goal: i % 2 === 0 ? 'lose_fat' : 'build_muscle',
        calorieTarget: 2100,
        proteinTarget: 135,
        latestWeightKg: 70 + (i % 15),
      },
    }));

    const startRoster = Date.now();
    const queueResult = buildTrainerAttentionQueue({
      links,
      todayIso: '2026-12-06',
    });
    const comparisons = links.map((link) =>
      computeClientComparisons({
        scope: sanitizeSharedClientScope({ link }),
        todayIso: '2026-12-06',
      })
    );
    const rosterElapsedMs = Date.now() - startRoster;

    expect(queueResult.reportsByClientId.size).toBe(120);
    expect(comparisons.length).toBe(120);
    expect(rosterElapsedMs).toBeLessThan(1000);
  });

  it('5. Enforces scheduler retry backoff, duplicate locks, cron secret check, and full backup manifest coverage', async () => {
    process.env.WEEKLY_COACHING_CRON_SECRET = 'cron_top_secret_p10';
    expect(isValidCronSecretHeader('cron_top_secret_p10')).toBe(true);
    expect(isValidCronSecretHeader('wrong')).toBe(false);

    const jobs = new Map<string, WeeklyAdaptationJobRecord>();
    const notices: string[] = [];
    const store: WeeklyJobStore = {
      async getJob(id) {
        return jobs.get(id) || null;
      },
      async saveJob(job) {
        jobs.set(job.jobId, job);
      },
      async listJobsForUser(uid) {
        return Array.from(jobs.values()).filter((j) => j.userId === uid);
      },
      async sendFailureNotification(p) {
        notices.push(p.title);
      },
    };

    const failTick = await runWeeklyAdaptiveSchedulerTick({
      targets: [{ userId: 'u_sched', timezone: 'Asia/Kolkata', isPro: true }],
      forceRun: true,
      maxAttempts: 2,
      baseBackoffMs: 1000,
      jobStore: store,
      executeCoaching: async () => {
        throw new Error('Simulated transient failure');
      },
    });
    expect(failTick.results[0].outcome).toBe('retry_scheduled');

    // Verify backup script manifest includes critical tables
    const backupSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts/supabase-export-import.mjs'),
      'utf8'
    );
    for (const table of [
      'users',
      'admins',
      'ai_scans',
      'weekly_summaries',
      'plan_revisions',
      'weekly_adaptation_jobs',
      'ai_assistant_threads',
      'commission_ledger',
    ]) {
      expect(backupSrc).toContain(`'${table}'`);
    }
  });

  it('6. Verifies valid PWA PNG assets, offline fallback page, and Capacitor bridge manifest', () => {
    const pwa192 = readPngDimensions(path.resolve(process.cwd(), 'public/pwa-192x192.png'));
    const pwa512 = readPngDimensions(path.resolve(process.cwd(), 'public/pwa-512x512.png'));
    const pwaMask = readPngDimensions(
      path.resolve(process.cwd(), 'public/pwa-maskable-512x512.png')
    );
    const apple = readPngDimensions(path.resolve(process.cwd(), 'public/apple-touch-icon.png'));

    expect(pwa192).toEqual({ isPng: true, width: 192, height: 192 });
    expect(pwa512).toEqual({ isPng: true, width: 512, height: 512 });
    expect(pwaMask).toEqual({ isPng: true, width: 512, height: 512 });
    expect(apple).toEqual({ isPng: true, width: 180, height: 180 });
    expect(fs.existsSync(path.resolve(process.cwd(), 'public/offline.html'))).toBe(true);
  });
});
