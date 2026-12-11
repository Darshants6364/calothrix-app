import express from 'express';
import {
  validateInviteValidateRequest,
  type ShareScope,
} from '../../src/shared/contracts/index.ts';
import type { NotificationCategory } from '../../src/types/calotrix.ts';
import {
  isSupabaseConfigured,
  supabaseAdmin,
  SUPABASE_STORAGE_BUCKET,
} from '../../src/lib/supabaseAdmin.ts';
import { optionalAuth } from '../../src/middleware/auth.ts';
import type { ApiRequestWithMeta } from '../app.ts';
import { AiServiceError, formatGeminiApiError } from '../ai/orchestrator.ts';
import { deleteTableRowsWhere } from '../config/supabaseStore.ts';
import { getAiUsageTelemetry, getRecentAiErrors } from '../services/aiUsageService.ts';
import {
  checkAdminDocWithCallerToken,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../services/authPermissionsService.ts';
import {
  PRO_PLANS,
  createServerBillingOrder,
  isPaymentGatewayConfigured,
  processRazorpayWebhookEvent,
  readBillingStatusFromRest,
  startServerVerifiedTrial,
  verifyBillingPayment,
} from '../services/billingService.ts';
import { dispatchInAppNotificationRest } from '../services/notificationService.ts';
import {
  isValidDeviceToken,
  normalizePlatform,
  registerDeviceToken,
  unregisterDeviceToken,
} from '../services/pushService.ts';
import { processRevenueCatWebhook } from '../services/revenueCatService.ts';
import {
  analyzeMealPhoto,
  generateAiDietPlan,
  importCoachPlan,
  lookupBarcodeProduct,
} from '../services/nutritionService.ts';
import {
  analyzeUnifiedMeal,
  createOrListFoodEntriesServer,
  createOrUpdateCustomFoodServer,
  deleteRecipeServer,
  getAiProviderHealth,
  getFoodByIdServer,
  listRecipesServer,
  listUserFavoritesAndRecentsServer,
  readBarcodeFromImage,
  resolveFoodQueryWithAi,
  saveOrUpdateRecipeServer,
  scanNutritionLabel,
  searchFoodsServer,
  softDeleteCustomFoodServer,
  toggleFavoriteFoodServer,
  updateOrDeleteFoodEntryServer,
} from '../services/foodIntelligenceService.ts';
import { generateWeeklyProgressSummary } from '../services/progressService.ts';
import {
  acceptTrainerInvite,
  authorizeTrainerClientAccess,
  generateTrainerClientIntelligence,
  validateTrainerInvite,
} from '../services/trainerCoachingService.ts';
import { generateWeeklyWorkoutPlan } from '../services/workoutService.ts';
import { chatWithPersonalAssistant } from '../services/assistantService.ts';
import {
  generateBulkTrainerPlans,
  runTrainerCopilotTask,
} from '../services/trainerCopilotService.ts';
import {
  decideWeeklyAdaptiveCoaching,
  runWeeklyAdaptiveCoaching,
} from '../services/weeklyAdaptiveService.ts';
import {
  createRestWeeklyJobStore,
  isValidCronSecretHeader,
  runWeeklyAdaptiveSchedulerTick,
  type ScheduledUserTarget,
} from '../services/weeklyAdaptiveScheduler.ts';

const VALID_SCOPES: ReadonlySet<string> = new Set(['food', 'workouts', 'weight', 'photos']);
const VALID_NOTIFICATION_CATEGORIES: ReadonlySet<string> = new Set([
  'plans',
  'comments',
  'alerts',
  'checkins',
  'invites',
  'system',
]);

function handleAiError(res: express.Response, error: unknown, fallbackMessage: string): void {
  if (error instanceof AiServiceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  const formatted = formatGeminiApiError(error, fallbackMessage);
  res.status(formatted.statusCode).json({ error: formatted.message });
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'calotrix-api' });
  });

  router.get('/health/ready', (_req, res) => {
    const aiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    const razorpayConfigured = isPaymentGatewayConfigured();
    const weeklyCronSecretConfigured = Boolean(process.env.WEEKLY_COACHING_CRON_SECRET?.trim());
    const supabaseConfigured = isSupabaseConfigured();
    res.json({
      ok: true,
      status: aiConfigured ? 'ok' : 'degraded',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      integrations: {
        aiConfigured,
        supabaseConfigured,
        razorpayConfigured,
        weeklyCronSecretConfigured,
      },
    });
  });

  router.get('/admin/session', requireAuth, requireAdmin, (req: AuthRequest, res) => {
    res.json({
      ok: true,
      isAdmin: true,
      uid: req.user?.uid,
    });
  });

  router.get('/admin/ai-errors', requireAuth, requireAdmin, (_req: AuthRequest, res) => {
    res.json({
      ok: true,
      errors: getRecentAiErrors(),
    });
  });

  router.get('/admin/ai-usage', requireAuth, requireAdmin, (_req: AuthRequest, res) => {
    res.json({
      ok: true,
      telemetry: getAiUsageTelemetry(),
    });
  });

  router.get('/admin/system-health', requireAuth, requireAdmin, (_req: AuthRequest, res) => {
    const aiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    res.json({
      ok: true,
      status: aiConfigured ? 'ok' : 'degraded',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      aiConfigured,
      supabaseConfigured: isSupabaseConfigured(),
      razorpayConfigured: isPaymentGatewayConfigured(),
      weeklyCronSecretConfigured: Boolean(process.env.WEEKLY_COACHING_CRON_SECRET?.trim()),
      recentErrorCount: getRecentAiErrors().length,
    });
  });

  router.get('/billing/plans', optionalAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    const authHeader = req.headers.authorization;
    let entitlements;
    if (uid && authHeader) {
      const status = await readBillingStatusFromRest(uid, authHeader);
      entitlements = status.entitlements;
    }
    res.json({
      ok: true,
      gatewayConfigured: isPaymentGatewayConfigured(),
      plans: Object.values(PRO_PLANS),
      ...(entitlements ? { entitlements } : {}),
    });
  });

  router.get('/billing/status', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const status = await readBillingStatusFromRest(uid, req.headers.authorization);
    res.json({ ok: true, ...status });
  });

  router.post('/billing/start-trial', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const planId = typeof req.body?.planId === 'string' ? req.body.planId : undefined;
    const result = await startServerVerifiedTrial({
      uid,
      authHeader: req.headers.authorization,
      planId,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/billing/create-order', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const planId = typeof req.body?.planId === 'string' ? req.body.planId : undefined;
    const result = await createServerBillingOrder({ uid, planId });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/billing/verify-payment', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body || {}) as {
      planId?: string;
      orderId?: string;
      paymentId?: string;
      signature?: string;
    };
    const result = await verifyBillingPayment({
      uid,
      planId: body.planId,
      orderId: body.orderId,
      paymentId: body.paymentId,
      signature: body.signature,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/billing/webhook', async (req: ApiRequestWithMeta, res) => {
    const signatureHeader =
      typeof req.headers['x-razorpay-signature'] === 'string'
        ? req.headers['x-razorpay-signature']
        : undefined;
    const rawBody = req.rawBody ?? JSON.stringify(req.body || {});
    const result = await processRazorpayWebhookEvent({ rawBody, signatureHeader });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/billing/revenuecat-webhook', async (req, res) => {
    const result = await processRevenueCatWebhook({
      authorizationHeader:
        typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
      body: req.body,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/devices/register', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = req.body?.token;
    const platform = normalizePlatform(req.body?.platform);
    if (!isValidDeviceToken(token) || !platform) {
      res.status(400).json({ error: 'A valid device token and platform are required.' });
      return;
    }
    const appVersion = typeof req.body?.appVersion === 'string' ? req.body.appVersion : undefined;
    const result = await registerDeviceToken({ uid, token, platform, appVersion });
    if (!result.ok) {
      // table_missing means the device_tokens migration has not been applied yet.
      res.status(503).json({ ok: false, error: 'Push registration is unavailable.', reason: result.reason });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/devices/unregister', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = req.body?.token;
    if (!isValidDeviceToken(token)) {
      res.status(400).json({ error: 'A valid device token is required.' });
      return;
    }
    const result = await unregisterDeviceToken({ uid, token });
    res.json({ ok: result.ok, ...(result.reason ? { reason: result.reason } : {}) });
  });

  router.post('/invites/validate', async (req, res) => {
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      req.ip ||
      'unknown';
    const parsedReq = validateInviteValidateRequest(req.body);
    const body = parsedReq.ok ? parsedReq.data : {};

    try {
      const result = await validateTrainerInvite({ ip, body });
      if (result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      console.error('Invite validation error:', err);
      res.status(500).json({
        valid: false,
        errorCode: 'server_error',
        errorMessage: 'Unable to validate invitation right now. Please try again.',
        referralCode: '',
        trainerUid: '',
        trainerName: '',
      });
    }
  });

  router.post('/invites/accept', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    const authHeader = req.headers.authorization;
    if (!uid || !authHeader) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      const result = await acceptTrainerInvite({ uid, authHeader, body: req.body });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      console.error('Invite accept error:', err);
      res.status(500).json({ error: 'Could not finalize trainer invite connection.' });
    }
  });

  router.get('/trainer/clients/:clientId/access', requireAuth, async (req: AuthRequest, res) => {
    const trainerUid = req.user?.uid;
    const authHeader = req.headers.authorization;
    if (!trainerUid || !authHeader) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const clientId = String(req.params.clientId || '').trim();
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope.trim() : '';
    if (rawScope && !VALID_SCOPES.has(rawScope)) {
      res.status(400).json({ error: 'Invalid scope parameter.' });
      return;
    }

    try {
      const result = await authorizeTrainerClientAccess({
        trainerUid,
        clientId,
        scope: (rawScope || undefined) as ShareScope | undefined,
        authHeader,
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      console.error('Trainer client access check error:', err);
      res.status(500).json({ allowed: false, error: 'Failed to verify trainer-client access.' });
    }
  });

  router.post('/notifications/dispatch', requireAuth, async (req: AuthRequest, res) => {
    const senderUid = req.user?.uid;
    const authHeader = req.headers.authorization;
    if (!senderUid || !authHeader) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body || {}) as {
      userId?: unknown;
      category?: unknown;
      title?: unknown;
      body?: unknown;
      targetView?: unknown;
      relatedId?: unknown;
    };

    const rawCategory = typeof body.category === 'string' ? body.category : '';
    if (!VALID_NOTIFICATION_CATEGORIES.has(rawCategory)) {
      res.status(400).json({ error: 'Invalid notification category.' });
      return;
    }

    try {
      const result = await dispatchInAppNotificationRest({
        authHeader,
        input: {
          userId: typeof body.userId === 'string' ? body.userId : '',
          senderId: senderUid,
          category: rawCategory as NotificationCategory,
          title: typeof body.title === 'string' ? body.title : '',
          body: typeof body.body === 'string' ? body.body : '',
          targetView: typeof body.targetView === 'string' ? body.targetView : undefined,
          relatedId: typeof body.relatedId === 'string' ? body.relatedId : undefined,
        },
      });
      if (!result.dispatched) {
        const status =
          result.reason === 'not_linked'
            ? 403
            : result.reason === 'invalid_ids' || result.reason === 'empty_payload'
              ? 400
              : result.reason === 'commit_rejected'
                ? 502
                : 200;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Notification dispatch error:', err);
      res.status(500).json({ dispatched: false, error: 'Failed to dispatch notification.' });
    }
  });

  router.get('/barcode/:code', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid || 'anon';
    const result = await lookupBarcodeProduct({
      uid,
      rawCode: String(req.params.code || ''),
    });
    if (result.retryAfterSec) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
    }
    res.status(result.statusCode).json(result.body);
  });

  router.get('/foods/barcode/:barcode', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid || 'anon';
    const result = await lookupBarcodeProduct({
      uid,
      rawCode: String(req.params.barcode || ''),
    });
    if (result.retryAfterSec) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
    }
    res.status(result.statusCode).json(result.body);
  });

  router.post('/foods/read-barcode-image', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await readBarcodeFromImage({ uid, body: req.body });
      if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Could not read barcode from image.');
    }
  });

  router.get('/foods/search', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const result = await searchFoodsServer({ uid, query: q, category, limit });
    res.status(result.statusCode).json(result.body);
  });

  router.get('/foods/favorites', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await listUserFavoritesAndRecentsServer({ uid, kind: 'favorites' });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/foods/favorites', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await toggleFavoriteFoodServer({ uid, body: req.body });
    res.status(result.statusCode).json(result.body);
  });

  router.get('/foods/recents', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await listUserFavoritesAndRecentsServer({ uid, kind: 'recents' });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/foods/custom', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await createOrUpdateCustomFoodServer({ uid, body: req.body });
    res.status(result.statusCode).json(result.body);
  });

  router.put('/foods/custom/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await createOrUpdateCustomFoodServer({
      uid,
      foodId: String(req.params.id || ''),
      body: req.body,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.delete('/foods/custom/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await softDeleteCustomFoodServer({
      uid,
      foodId: String(req.params.id || ''),
    });
    res.status(result.statusCode).json(result.body);
  });

  router.get('/foods/:id/portions', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await getFoodByIdServer({ uid, foodId: String(req.params.id || '') });
    res.status(result.statusCode).json(
      result.statusCode === 200 ? { portions: result.body.portions, foodId: req.params.id } : result.body
    );
  });

  router.get('/foods/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await getFoodByIdServer({ uid, foodId: String(req.params.id || '') });
    res.status(result.statusCode).json(result.body);
  });

  router.get('/recipes', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await listRecipesServer({ uid });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/recipes', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await saveOrUpdateRecipeServer({ uid, body: req.body });
    res.status(result.statusCode).json(result.body);
  });

  router.put('/recipes/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await saveOrUpdateRecipeServer({
      uid,
      recipeId: String(req.params.id || ''),
      body: req.body,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.delete('/recipes/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await deleteRecipeServer({ uid, recipeId: String(req.params.id || '') });
    res.status(result.statusCode).json(result.body);
  });

  router.get('/food-entries', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const logDate = typeof req.query.logDate === 'string' ? req.query.logDate : undefined;
    const result = await createOrListFoodEntriesServer({ uid, method: 'GET', logDate });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/food-entries', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await createOrListFoodEntriesServer({ uid, method: 'POST', body: req.body });
    res.status(result.statusCode).json(result.body);
  });

  router.put('/food-entries/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await updateOrDeleteFoodEntryServer({
      uid,
      entryId: String(req.params.id || ''),
      method: 'PUT',
      body: req.body,
    });
    res.status(result.statusCode).json(result.body);
  });

  router.delete('/food-entries/:id', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await updateOrDeleteFoodEntryServer({
      uid,
      entryId: String(req.params.id || ''),
      method: 'DELETE',
    });
    res.status(result.statusCode).json(result.body);
  });

  router.post('/ai/food-query-resolve', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await resolveFoodQueryWithAi({ uid, body: req.body });
      if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Could not resolve food query.');
    }
  });

  router.post('/ai/scan-label', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await scanNutritionLabel({ uid, body: req.body });
      if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Could not scan nutrition label.');
    }
  });

  router.post('/ai/analyze-meal', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await analyzeUnifiedMeal({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      if ('retryAfterSec' in result && result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Could not analyze meal.');
    }
  });

  router.get('/ai/providers/health', requireAuth, (_req: AuthRequest, res) => {
    res.json({ providers: getAiProviderHealth() });
  });

  router.post('/ai/analyze-meal-photo', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await analyzeMealPhoto({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to analyze meal photo.');
    }
  });

  router.post('/ai/import-plan', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await importCoachPlan({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to parse plan.');
    }
  });

  router.post('/ai/weekly-summary', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await generateWeeklyProgressSummary({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to generate weekly summary.');
    }
  });

  router.post('/ai/generate-workout-plan', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await generateWeeklyWorkoutPlan({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to generate workout plan.');
    }
  });

  router.post('/ai/assistant', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await chatWithPersonalAssistant({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'AI Fitness Coach could not respond right now.');
    }
  });

  router.post('/ai/generate-diet-plan', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await generateAiDietPlan({
        uid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to generate AI diet plan.');
    }
  });

  router.post('/ai/trainer-client-intelligence', requireAuth, async (req: AuthRequest, res) => {
    const trainerUid = req.user?.uid;
    if (!trainerUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await generateTrainerClientIntelligence({
        trainerUid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to generate trainer client intelligence brief.');
    }
  });

  router.post('/ai/trainer-copilot', requireAuth, async (req: AuthRequest, res) => {
    const trainerUid = req.user?.uid;
    if (!trainerUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await runTrainerCopilotTask({
        trainerUid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Trainer AI Copilot could not respond right now.');
    }
  });

  router.post('/ai/trainer-bulk-plans', requireAuth, async (req: AuthRequest, res) => {
    const trainerUid = req.user?.uid;
    if (!trainerUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await generateBulkTrainerPlans({
        trainerUid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to generate bulk personalized plans.');
    }
  });

  router.post('/weekly-coaching/run', requireAuth, async (req: AuthRequest, res) => {
    const callerUid = req.user?.uid;
    if (!callerUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await runWeeklyAdaptiveCoaching({
        callerUid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to run weekly adaptive coaching.');
    }
  });

  router.post('/weekly-coaching/decide', requireAuth, async (req: AuthRequest, res) => {
    const callerUid = req.user?.uid;
    if (!callerUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const result = await decideWeeklyAdaptiveCoaching({
        callerUid,
        authHeader: req.headers.authorization,
        body: req.body,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      handleAiError(res, error, 'Failed to process weekly adaptive plan decision.');
    }
  });

  const requireCronOrAdmin: express.RequestHandler = (req: AuthRequest, res, next) => {
    const cronHeader =
      typeof req.headers['x-cron-secret'] === 'string'
        ? req.headers['x-cron-secret']
        : undefined;
    if (isValidCronSecretHeader(cronHeader)) {
      (req as AuthRequest & { cronAuthorized?: boolean }).cronAuthorized = true;
      next();
      return;
    }
    requireAuth(req, res, () => {
      requireAdmin(req, res, next);
    });
  };

  router.post(
    '/jobs/weekly-coaching/tick',
    requireCronOrAdmin,
    async (req: AuthRequest & { cronAuthorized?: boolean }, res) => {
      const cronAuthorized = Boolean(req.cronAuthorized);
      const body = (req.body || {}) as {
        targets?: ScheduledUserTarget[];
        forceRun?: boolean;
        nowIso?: string;
      };
      const targets = Array.isArray(body.targets) ? body.targets.slice(0, 100) : [];
      const now =
        body.nowIso && !Number.isNaN(Date.parse(body.nowIso)) ? new Date(body.nowIso) : new Date();
      try {
        const result = await runWeeklyAdaptiveSchedulerTick({
          targets,
          now,
          forceRun: Boolean(body.forceRun),
          lockOwner: cronAuthorized ? 'cloud_scheduler' : `admin_${req.user?.uid || 'manual'}`,
        });
        res.json(result);
      } catch (error) {
        handleAiError(res, error, 'Weekly coaching scheduler tick failed.');
      }
    }
  );

  router.get('/jobs/weekly-coaching/status', requireAuth, async (req: AuthRequest, res) => {
    const callerUid = req.user?.uid;
    const authHeader = req.headers.authorization;
    if (!callerUid || !authHeader) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const targetUserId =
      typeof req.query.userId === 'string' && req.query.userId.trim()
        ? req.query.userId.trim()
        : callerUid;

    if (targetUserId !== callerUid) {
      const [isCallerAdmin, trainerCheck] = await Promise.all([
        checkAdminDocWithCallerToken(callerUid, authHeader),
        authorizeTrainerClientAccess({
          trainerUid: callerUid,
          clientId: targetUserId,
          authHeader,
        }),
      ]);
      if (!isCallerAdmin && !trainerCheck.body.allowed) {
        res.status(403).json({
          ok: false,
          error: 'Forbidden: cannot read another user’s weekly adaptive job status.',
        });
        return;
      }
    }

    try {
      const store = createRestWeeklyJobStore();
      const jobs = await store.listJobsForUser(targetUserId, authHeader);
      res.json({ ok: true, userId: targetUserId, jobs });
    } catch {
      res.status(500).json({ ok: false, error: 'Failed to load weekly job status.' });
    }
  });

  router.post('/account/delete', requireAuth, async (req: AuthRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (!isSupabaseConfigured()) {
      res.status(503).json({ error: 'Account deletion service is not configured.' });
      return;
    }

    try {
      // 1. Delete user storage objects recursively under users/{uid}
      const pathsToRemove: string[] = [];
      const queue: string[] = [`users/${uid}`];
      while (queue.length > 0) {
        const prefix = queue.shift()!;
        const { data: entries } = await supabaseAdmin.storage
          .from(SUPABASE_STORAGE_BUCKET)
          .list(prefix, { limit: 500 });
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          const fullPath = `${prefix}/${entry.name}`;
          if (entry.id === null) {
            queue.push(fullPath);
          } else {
            pathsToRemove.push(fullPath);
          }
        }
      }
      for (let i = 0; i < pathsToRemove.length; i += 100) {
        const chunk = pathsToRemove.slice(i, i + 100);
        await supabaseAdmin.storage.from(SUPABASE_STORAGE_BUCKET).remove(chunk).catch(() => {});
      }

      // 2. Delete user-owned and coach/client records
      const singleKeyDeletions: Array<[string, string]> = [
        ['meal_logs', 'userId'],
        ['saved_meals', 'userId'],
        ['water_logs', 'userId'],
        ['progress_logs', 'userId'],
        ['weekly_check_ins', 'userId'],
        ['workout_sessions', 'userId'],
        ['daily_adherence', 'userId'],
        ['notifications', 'userId'],
        ['device_tokens', 'userId'],
        ['notification_rate_limits', 'senderId'],
        ['ai_scans', 'userId'],
        ['ai_assistant_messages', 'userId'],
        ['ai_assistant_threads', 'userId'],
        ['weekly_summaries', 'userId'],
        ['plan_revisions', 'userId'],
        ['weekly_adaptation_jobs', 'userId'],
        ['recipe_bookmarks', 'userId'],
        ['media', 'userId'],
        ['foods', 'ownerId'],
        ['food_favorites', 'userId'],
        ['food_recents', 'userId'],
        ['food_search_analytics', 'userId'],
        ['recipes', 'ownerId'],
        ['workout_plans', 'ownerId'],
        ['diet_plans', 'ownerId'],
        ['pending_invites', 'trainerId'],
        ['commission_ledger', 'trainerId'],
        ['trainer_codes', 'trainerUid'],
        ['invite_previews', 'trainerUid'],
        ['trainer_notes', 'trainerId'],
        ['trainer_notes', 'clientId'],
        ['chat_messages', 'trainerId'],
        ['chat_messages', 'clientId'],
        ['chat_threads', 'trainerId'],
        ['chat_threads', 'clientId'],
        ['trainer_links', 'clientId'],
        ['trainer_links', 'trainerId'],
        ['user_private_info', 'uid'],
        ['users', 'uid'],
      ];

      for (const [table, col] of singleKeyDeletions) {
        await deleteTableRowsWhere(table, [{ col, val: uid }]).catch(() => {});
      }

      // 3. Delete Auth user
      const { error: authDelError } = await supabaseAdmin.auth.admin.deleteUser(uid);
      if (authDelError) {
        console.error('Supabase auth admin.deleteUser error:', authDelError);
        res.status(502).json({ error: 'Account records cleared, but auth deletion failed.' });
        return;
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Account deletion failed:', err);
      res.status(500).json({ error: 'Could not complete account deletion.' });
    }
  });

  return router;
}
