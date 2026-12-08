import express from 'express';
import {
  validateInviteValidateRequest,
  type ShareScope,
} from '../../src/shared/contracts/index.ts';
import type { NotificationCategory } from '../../src/types/calotrix.ts';
import { optionalAuth } from '../../src/middleware/auth.ts';
import type { ApiRequestWithMeta } from '../app.ts';
import { AiServiceError, formatGeminiApiError } from '../ai/orchestrator.ts';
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
  analyzeMealPhoto,
  generateAiDietPlan,
  importCoachPlan,
  lookupBarcodeProduct,
} from '../services/nutritionService.ts';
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
    res.json({
      ok: true,
      status: aiConfigured ? 'ok' : 'degraded',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      integrations: {
        aiConfigured,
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

  return router;
}
