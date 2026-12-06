import express from 'express';
import {
  validateInviteValidateRequest,
  type ShareScope,
} from '../../src/shared/contracts/index.ts';
import type { NotificationCategory } from '../../src/types/calotrix.ts';
import { AiServiceError, formatGeminiApiError } from '../ai/orchestrator.ts';
import { getRecentAiErrors } from '../services/aiUsageService.ts';
import {
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../services/authPermissionsService.ts';
import { dispatchInAppNotificationRest } from '../services/notificationService.ts';
import {
  analyzeMealPhoto,
  importCoachPlan,
  lookupBarcodeProduct,
} from '../services/nutritionService.ts';
import { generateWeeklyProgressSummary } from '../services/progressService.ts';
import {
  acceptTrainerInvite,
  authorizeTrainerClientAccess,
  validateTrainerInvite,
} from '../services/trainerCoachingService.ts';
import { generateWeeklyWorkoutPlan } from '../services/workoutService.ts';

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

  return router;
}
