import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { VERIFIED_INDIAN_FOODS, matchFoodInCatalog } from './src/data/catalog.ts';
import { SAFETY_CALORIE_FLOORS, type BiologicalSex } from './src/types/calotrix.ts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId;
const FIREBASE_DATABASE_ID =
  process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
  process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
  firebaseConfig.firestoreDatabaseId ||
  '(default)';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '8mb' }));

interface AppLimitsPayload {
  freeAiScansPerWeek: number | null;
  freeHistoryDays: number | null;
  freePlanCount: number | null;
}

const DEFAULT_LIMITS: AppLimitsPayload = {
  freeAiScansPerWeek: null,
  freeHistoryDays: null,
  freePlanCount: null,
};

function parseFirestoreInt(field: Record<string, unknown> | undefined): number | null {
  if (!field) return null;
  if (typeof field.integerValue === 'string') return Number(field.integerValue);
  if (typeof field.doubleValue === 'number') return field.doubleValue;
  return null;
}

function parseFirestoreBool(field: Record<string, unknown> | undefined): boolean | null {
  if (!field) return null;
  if (typeof field.booleanValue === 'boolean') return field.booleanValue;
  return null;
}

function parseFirestoreString(field: Record<string, unknown> | undefined): string {
  if (!field) return '';
  return typeof field.stringValue === 'string' ? field.stringValue : '';
}

function firestoreDocBase(): string {
  return `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents`;
}

async function readAppLimitsWithCallerToken(authHeader?: string): Promise<AppLimitsPayload> {
  if (!authHeader) return DEFAULT_LIMITS;
  try {
    const res = await fetch(`${firestoreDocBase()}/appConfig/limits`, {
      headers: { Authorization: authHeader },
    });
    if (!res.ok) return DEFAULT_LIMITS;
    const body = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const fields = body.fields || {};
    return {
      freeAiScansPerWeek: parseFirestoreInt(fields.freeAiScansPerWeek),
      freeHistoryDays: parseFirestoreInt(fields.freeHistoryDays),
      freePlanCount: parseFirestoreInt(fields.freePlanCount),
    };
  } catch {
    return DEFAULT_LIMITS;
  }
}

async function readCallerSafetyProfile(uid: string, authHeader?: string): Promise<{
  isPro: boolean;
  sex: BiologicalSex;
  birthYear: number | null;
  calorieTarget: number | null;
  timezone: string;
}> {
  const defaults = {
    isPro: false,
    sex: 'other' as BiologicalSex,
    birthYear: null,
    calorieTarget: null,
    timezone: 'Asia/Kolkata',
  };
  if (!authHeader || !uid) return defaults;
  try {
    const res = await fetch(`${firestoreDocBase()}/users/${encodeURIComponent(uid)}`, {
      headers: { Authorization: authHeader },
    });
    if (!res.ok) return defaults;
    const body = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const f = body.fields || {};
    const rawSex = parseFirestoreString(f.sex);
    const sex: BiologicalSex =
      rawSex === 'male' || rawSex === 'female' || rawSex === 'other' ? rawSex : 'other';
    return {
      isPro: parseFirestoreBool(f.isPro) === true,
      sex,
      birthYear: parseFirestoreInt(f.birthYear),
      calorieTarget: parseFirestoreInt(f.calorieTarget),
      timezone: parseFirestoreString(f.timezone) || 'Asia/Kolkata',
    };
  } catch {
    return defaults;
  }
}

async function countRecentWeeklyAiScans(uid: string, authHeader?: string): Promise<number> {
  if (!authHeader || !uid) return 0;
  try {
    const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const res = await fetch(`${firestoreDocBase()}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'ai_scans' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'userId' },
                    op: 'EQUAL',
                    value: { stringValue: uid },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'createdAt' },
                    op: 'GREATER_THAN_OR_EQUAL',
                    value: { timestampValue: cutoffIso },
                  },
                },
              ],
            },
          },
          limit: 50,
        },
      }),
    });
    if (!res.ok) return 0;
    const rows = (await res.json()) as Array<{ document?: unknown }>;
    return rows.filter((r) => Boolean(r.document)).length;
  } catch {
    return 0;
  }
}

async function enforceFreeAiQuota(
  uid: string,
  authHeader: string | undefined,
  limits: AppLimitsPayload,
  isPro: boolean
): Promise<{ allowed: boolean; used: number; limit: number | null }> {
  const limit = limits.freeAiScansPerWeek;
  if (isPro || typeof limit !== 'number' || limit <= 0) {
    return { allowed: true, used: 0, limit };
  }
  const used = await countRecentWeeklyAiScans(uid, authHeader);
  return { allowed: used < limit, used, limit };
}

async function checkAdminDocWithCallerToken(uid: string, authHeader?: string): Promise<boolean> {
  if (!uid || !authHeader) return false;
  try {
    const res = await fetch(`${firestoreDocBase()}/admins/${encodeURIComponent(uid)}`, {
      headers: { Authorization: authHeader },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function requireAdmin(
  req: AuthRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const isAdmin = await checkAdminDocWithCallerToken(uid, req.headers.authorization);
  if (!isAdmin) {
    res.status(403).json({ error: 'Admin access denied. Requires an admins/{uid} document.' });
    return;
  }
  next();
}

function estimateGeminiCost(usageMeta?: { promptTokenCount?: number; candidatesTokenCount?: number }) {
  const promptTokens = Number(usageMeta?.promptTokenCount || 0);
  const outputTokens = Number(usageMeta?.candidatesTokenCount || 0);
  // Conservative Gemini Flash blended estimate: $0.15/1M input + $0.60/1M output
  const usd = Number(((promptTokens * 0.15 + outputTokens * 0.6) / 1_000_000).toFixed(6));
  const inr = Number((usd * 85).toFixed(4));
  return { promptTokens, outputTokens, estimatedCostUsd: usd, estimatedCostInr: inr };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Sliding-window in-memory rate limiters per authenticated uid
const rateBuckets = new Map<string, number[]>();

function checkUserRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateBuckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  rateBuckets.set(bucketKey, existing);
  return { allowed: true, retryAfterSec: 0 };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'calotrix-api' });
});

app.get('/api/admin/session', requireAuth, requireAdmin, (req: AuthRequest, res) => {
  res.json({
    ok: true,
    isAdmin: true,
    uid: req.user?.uid,
  });
});

function todayIsoUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function serverParseInviteInput(rawInput?: string, explicitInviteId?: string, explicitCode?: string): {
  inviteId: string;
  code: string;
  rawToken: string;
} {
  const trimmed = String(rawInput || '').trim();
  let inviteId = String(explicitInviteId || '').trim();
  let code = String(explicitCode || '').trim().toUpperCase();

  if (trimmed && (!inviteId || !code)) {
    if (trimmed.includes('invite=') || trimmed.includes('coach=') || trimmed.includes('://') || trimmed.startsWith('/?')) {
      try {
        const normalizedUrl = trimmed.startsWith('http')
          ? trimmed
          : trimmed.startsWith('/')
            ? `https://calotrix.app${trimmed}`
            : `https://calotrix.app/?${trimmed.replace(/^\?/, '')}`;
        const url = new URL(normalizedUrl);
        if (!inviteId) inviteId = (url.searchParams.get('invite') || '').trim();
        if (!code) code = (url.searchParams.get('coach') || '').trim().toUpperCase();
      } catch {
        const invMatch = trimmed.match(/invite=([a-zA-Z0-9_\-]+)/);
        const coachMatch = trimmed.match(/coach=([a-zA-Z0-9_\-]+)/i);
        if (!inviteId && invMatch) inviteId = invMatch[1].trim();
        if (!code && coachMatch) code = coachMatch[1].trim().toUpperCase();
      }
    } else if (!code) {
      code = trimmed.toUpperCase();
    }
  }

  return { inviteId, code, rawToken: trimmed };
}

function isSafeDocId(val: string): boolean {
  return /^[a-zA-Z0-9_\-]{3,128}$/.test(val);
}

async function fetchFirestoreDocRest(
  collectionPath: string,
  docId: string,
  authHeader?: string
): Promise<{ exists: boolean; fields: Record<string, Record<string, unknown>> }> {
  const headers: Record<string, string> = {};
  if (authHeader) headers.Authorization = authHeader;
  const res = await fetch(
    `${firestoreDocBase()}/${collectionPath}/${encodeURIComponent(docId)}`,
    { headers }
  );
  if (res.status === 404) {
    return { exists: false, fields: {} };
  }
  if (!res.ok) {
    throw new Error(`Firestore REST GET ${collectionPath}/${docId} failed (${res.status})`);
  }
  const body = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  return { exists: true, fields: body.fields || {} };
}

function firestoreDocResourceName(docPath: string): string {
  return `projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents/${docPath}`;
}

app.post('/api/invites/validate', async (req, res) => {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : '') ||
    req.ip ||
    'unknown';
  const rate = checkUserRateLimit(`invite_validate:${ip}`, 25, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      valid: false,
      errorCode: 'rate_limited',
      errorMessage: `Too many validation attempts. Try again in ${rate.retryAfterSec}s.`,
      referralCode: '',
      trainerUid: '',
      trainerName: '',
    });
    return;
  }

  try {
    const body = (req.body || {}) as { rawInput?: string; inviteId?: string; code?: string };
    const parsed = serverParseInviteInput(body.rawInput, body.inviteId, body.code);
    const candidates = Array.from(
      new Set([parsed.inviteId, parsed.rawToken, parsed.code].filter((v) => isSafeDocId(v)))
    );

    for (const candidateId of candidates) {
      const preview = await fetchFirestoreDocRest('invitePreviews', candidateId).catch(() => ({
        exists: false,
        fields: {} as Record<string, Record<string, unknown>>,
      }));
      if (preview.exists) {
        const f = preview.fields;
        const status = parseFirestoreString(f.status) || 'pending';
        const expiresAt = parseFirestoreString(f.expiresAt) || undefined;
        const trainerUid = parseFirestoreString(f.trainerUid);
        const trainerName = parseFirestoreString(f.trainerName) || 'Your Trainer';
        const trainerPhotoUrl = parseFirestoreString(f.trainerPhotoUrl) || undefined;
        const specialty = parseFirestoreString(f.specialty) || undefined;
        const referralCode = parseFirestoreString(f.referralCode) || parsed.code;
        const inviteId = parseFirestoreString(f.inviteId) || candidateId;

        if (status === 'accepted') {
          res.status(409).json({
            valid: false,
            errorCode: 'already_accepted',
            errorMessage: 'This invitation has already been accepted. Sign in with your account to continue.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          });
          return;
        }
        if (status === 'cancelled') {
          res.status(400).json({
            valid: false,
            errorCode: 'cancelled',
            errorMessage: 'This invitation was cancelled by the trainer.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          });
          return;
        }
        if (status === 'expired' || (expiresAt && expiresAt < todayIsoUtc())) {
          res.status(410).json({
            valid: false,
            errorCode: 'expired',
            errorMessage: 'This invitation has expired. Ask your trainer for a new invitation.',
            type: 'personal_invite',
            inviteId,
            referralCode,
            trainerUid,
            trainerName,
            trainerPhotoUrl,
            specialty,
            expiresAt,
          });
          return;
        }

        res.json({
          valid: true,
          type: 'personal_invite',
          inviteId,
          referralCode,
          trainerUid,
          trainerName,
          trainerPhotoUrl,
          specialty,
          expiresAt,
        });
        return;
      }
    }

    if (parsed.code && /^[A-Z0-9_\-]{3,32}$/.test(parsed.code)) {
      const codeDoc = await fetchFirestoreDocRest('trainerCodes', parsed.code).catch(() => ({
        exists: false,
        fields: {} as Record<string, Record<string, unknown>>,
      }));
      if (codeDoc.exists) {
        const f = codeDoc.fields;
        res.json({
          valid: true,
          type: 'trainer_code',
          referralCode: parseFirestoreString(f.code) || parsed.code,
          trainerUid: parseFirestoreString(f.trainerUid),
          trainerName: parseFirestoreString(f.trainerName) || 'Your Trainer',
          trainerPhotoUrl: parseFirestoreString(f.trainerPhotoUrl) || undefined,
          specialty: parseFirestoreString(f.specialty) || undefined,
        });
        return;
      }
    }

    res.status(404).json({
      valid: false,
      errorCode: 'invalid',
      errorMessage: 'This invitation code is invalid. Please check with your trainer.',
      referralCode: parsed.code,
      trainerUid: '',
      trainerName: '',
    });
  } catch (error) {
    console.error('Invite validate error:', error);
    res.status(500).json({
      valid: false,
      errorCode: 'invalid',
      errorMessage: 'Could not validate invitation right now. Please try again.',
      referralCode: '',
      trainerUid: '',
      trainerName: '',
    });
  }
});

app.post('/api/invites/accept', requireAuth, async (req: AuthRequest, res) => {
  const uid = req.user?.uid;
  const authHeader = req.headers.authorization;
  if (!uid || !authHeader) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  try {
    const body = (req.body || {}) as {
      code?: string;
      inviteId?: string;
      clientName?: string;
      clientGoal?: string;
      sharing?: {
        shareFood?: boolean;
        shareWorkouts?: boolean;
        shareWeight?: boolean;
        sharePhotos?: boolean;
      };
    };

    let inviteId = String(body.inviteId || '').trim();
    let referralCode = String(body.code || '').trim().toUpperCase();
    let trainerUid = '';
    let trainerName = 'Trainer';
    let inviteToken = '';
    let alreadyAcceptedByMe = false;

    if (inviteId && isSafeDocId(inviteId)) {
      const invDoc = await fetchFirestoreDocRest('pendingInvites', inviteId, authHeader);
      if (invDoc.exists) {
        const f = invDoc.fields;
        trainerUid = parseFirestoreString(f.trainerId);
        trainerName = parseFirestoreString(f.trainerName) || 'Trainer';
        referralCode = parseFirestoreString(f.referralCode) || referralCode;
        inviteToken = parseFirestoreString(f.inviteToken);
        const status = parseFirestoreString(f.status) || 'pending';
        const expiresAt = parseFirestoreString(f.expiresAt);
        const acceptedBy = parseFirestoreString(f.acceptedBy);

        if (trainerUid === uid) {
          res.status(400).json({ error: 'You cannot accept your own trainer invitation code.', code: 'self_referral' });
          return;
        }
        if (status === 'cancelled') {
          res.status(400).json({ error: 'This invitation was cancelled by the trainer.', code: 'cancelled' });
          return;
        }
        if (status === 'expired' || (expiresAt && expiresAt < todayIsoUtc())) {
          res.status(410).json({ error: 'This invitation has expired. Ask your trainer for a new invitation.', code: 'expired' });
          return;
        }
        if (status === 'accepted') {
          if (acceptedBy === uid) {
            alreadyAcceptedByMe = true;
          } else {
            res.status(409).json({ error: 'This invitation has already been accepted.', code: 'already_accepted' });
            return;
          }
        }
      }
    }

    if (!trainerUid && referralCode && /^[A-Z0-9_\-]{3,32}$/.test(referralCode)) {
      const codeDoc = await fetchFirestoreDocRest('trainerCodes', referralCode, authHeader);
      if (codeDoc.exists) {
        trainerUid = parseFirestoreString(codeDoc.fields.trainerUid);
        trainerName = parseFirestoreString(codeDoc.fields.trainerName) || 'Trainer';
      }
    }

    if (!trainerUid) {
      res.status(404).json({ error: 'This invitation code is invalid. Please check with your trainer.', code: 'invalid' });
      return;
    }

    if (trainerUid === uid) {
      res.status(400).json({ error: 'You cannot accept your own trainer invitation code.', code: 'self_referral' });
      return;
    }

    const linkId = `${trainerUid}_${uid}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
    const clientName = String(body.clientName || 'Calotrix Client').trim().slice(0, 100) || 'Calotrix Client';
    const clientGoal = String(body.clientGoal || 'General fitness').trim().slice(0, 100) || 'General fitness';
    const shareFood = body.sharing?.shareFood ?? true;
    const shareWorkouts = body.sharing?.shareWorkouts ?? true;
    const shareWeight = body.sharing?.shareWeight ?? true;
    const sharePhotos = body.sharing?.sharePhotos ?? false;

    const [existingLink, existingUser] = await Promise.all([
      fetchFirestoreDocRest('trainerLinks', linkId, authHeader).catch(() => ({
        exists: false,
        fields: {} as Record<string, Record<string, unknown>>,
      })),
      fetchFirestoreDocRest('users', uid, authHeader),
    ]);

    if (!existingUser.exists) {
      res.status(400).json({ error: 'User profile must exist before accepting an invitation.' });
      return;
    }

    const existingRefTrainer = parseFirestoreString(existingUser.fields.referralTrainerId);
    const writes: Array<Record<string, unknown>> = [];

    if (existingLink.exists) {
      writes.push({
        update: {
          name: firestoreDocResourceName(`trainerLinks/${linkId}`),
          fields: {
            trainerId: { stringValue: trainerUid },
            clientId: { stringValue: uid },
            clientName: { stringValue: clientName },
            trainerName: { stringValue: trainerName },
            clientGoal: { stringValue: clientGoal },
            status: { stringValue: 'active' },
            shareFood: { booleanValue: shareFood },
            shareWorkouts: { booleanValue: shareWorkouts },
            shareWeight: { booleanValue: shareWeight },
            sharePhotos: { booleanValue: sharePhotos },
          },
        },
        updateMask: {
          fieldPaths: ['status', 'shareFood', 'shareWorkouts', 'shareWeight', 'sharePhotos', 'clientName', 'clientGoal'],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      });
    } else {
      writes.push({
        update: {
          name: firestoreDocResourceName(`trainerLinks/${linkId}`),
          fields: {
            trainerId: { stringValue: trainerUid },
            clientId: { stringValue: uid },
            clientName: { stringValue: clientName },
            trainerName: { stringValue: trainerName },
            clientGoal: { stringValue: clientGoal },
            status: { stringValue: 'active' },
            shareFood: { booleanValue: shareFood },
            shareWorkouts: { booleanValue: shareWorkouts },
            shareWeight: { booleanValue: shareWeight },
            sharePhotos: { booleanValue: sharePhotos },
            attentionStatus: { stringValue: 'none' },
            attentionReason: { stringValue: '' },
          },
        },
        updateMask: {
          fieldPaths: [
            'trainerId',
            'clientId',
            'clientName',
            'trainerName',
            'clientGoal',
            'status',
            'shareFood',
            'shareWorkouts',
            'shareWeight',
            'sharePhotos',
            'attentionStatus',
            'attentionReason',
          ],
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      });
    }

    const userFields: Record<string, unknown> = {
      activeTrainerId: { stringValue: trainerUid },
      onboardingCompleted: { booleanValue: true },
      onboardingSource: { stringValue: 'trainer_assigned' },
    };
    const userFieldPaths = ['activeTrainerId', 'onboardingCompleted', 'onboardingSource'];
    if (!existingRefTrainer) {
      userFields.referralTrainerId = { stringValue: trainerUid };
      userFieldPaths.push('referralTrainerId');
    }
    if (inviteId) {
      userFields.acceptedInviteId = { stringValue: inviteId };
      userFieldPaths.push('acceptedInviteId');
    }

    writes.push({
      update: {
        name: firestoreDocResourceName(`users/${uid}`),
        fields: userFields,
      },
      updateMask: { fieldPaths: userFieldPaths },
      updateTransforms: [
        { fieldPath: 'trainerAcceptedAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
      currentDocument: { exists: true },
    });

    if (inviteId && isSafeDocId(inviteId) && !alreadyAcceptedByMe) {
      writes.push({
        update: {
          name: firestoreDocResourceName(`pendingInvites/${inviteId}`),
          fields: {
            status: { stringValue: 'accepted' },
            acceptedBy: { stringValue: uid },
          },
        },
        updateMask: { fieldPaths: ['status', 'acceptedBy'] },
        updateTransforms: [{ fieldPath: 'acceptedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      });

      const previewCandidates = [inviteId, inviteToken].filter((v) => v && isSafeDocId(v));
      for (const pid of previewCandidates) {
        const pDoc = await fetchFirestoreDocRest('invitePreviews', pid, authHeader).catch(() => ({
          exists: false,
          fields: {} as Record<string, Record<string, unknown>>,
        }));
        if (pDoc.exists && parseFirestoreString(pDoc.fields.status) === 'pending') {
          writes.push({
            update: {
              name: firestoreDocResourceName(`invitePreviews/${pid}`),
              fields: {
                status: { stringValue: 'accepted' },
              },
            },
            updateMask: { fieldPaths: ['status'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          });
        }
      }
    }

    const commitRes = await fetch(`${firestoreDocBase()}:commit`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });

    if (!commitRes.ok) {
      const errText = await commitRes.text().catch(() => '');
      console.error('Firestore commit in /api/invites/accept failed:', commitRes.status, errText);
      res.status(502).json({ error: 'Could not finalize trainer invite connection.' });
      return;
    }

    res.json({
      ok: true,
      trainerUid,
      trainerName,
      inviteId: inviteId || undefined,
      trainerLink: {
        id: linkId,
        trainerId: trainerUid,
        clientId: uid,
        clientName,
        trainerName,
        clientGoal,
        status: 'active',
        shareFood,
        shareWorkouts,
        shareWeight,
        sharePhotos,
      },
    });
  } catch (error) {
    console.error('Invite accept error:', error);
    res.status(500).json({ error: 'Could not accept invitation.' });
  }
});

app.get('/api/barcode/:code', requireAuth, async (req: AuthRequest, res) => {
  const uid = req.user?.uid || 'anon';
  const rate = checkUserRateLimit(`barcode:${uid}`, 25, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      found: false,
      error: `Rate limit reached. Try again in ${rate.retryAfterSec}s.`,
    });
    return;
  }

  const rawCode = String(req.params.code || '').trim();
  const cleanCode = rawCode.replace(/[^0-9]/g, '');
  if (!/^[0-9]{6,14}$/.test(cleanCode)) {
    res.status(400).json({ found: false, error: 'Enter a valid 6–14 digit barcode.' });
    return;
  }

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${cleanCode}.json?fields=product_name,product_name_en,brands,serving_size,serving_quantity,nutriments,categories_tags_en`;
    const offRes = await fetch(url, {
      headers: { 'User-Agent': 'CalotrixNutritionApp/1.0 (https://calotrix.app)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!offRes.ok) {
      res.json({ found: false, barcode: cleanCode });
      return;
    }

    const payload = (await offRes.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        nutriments?: Record<string, unknown>;
      };
    };

    const p = payload.product;
    const rawName = (p?.product_name_en || p?.product_name || '').trim();
    if (payload.status !== 1 || !p || !rawName) {
      res.json({ found: false, barcode: cleanCode });
      return;
    }

    const nut = p.nutriments || {};
    const num = (k: string): number => {
      const v = Number(nut[k]);
      return Number.isFinite(v) && v >= 0 ? v : 0;
    };

    const kcal100 = Math.round(num('energy-kcal_100g') || num('energy-kcal_value'));
    const p100 = Number(num('proteins_100g').toFixed(1));
    const c100 = Number(num('carbohydrates_100g').toFixed(1));
    const f100 = Number(num('fat_100g').toFixed(1));

    const parsedServingG = Number(p.serving_quantity);
    const servingGrams = Number.isFinite(parsedServingG) && parsedServingG > 0 ? Math.round(parsedServingG) : 100;
    const servingLabel = (p.serving_size || `${servingGrams} g`).trim().slice(0, 60);

    const scale = servingGrams / 100;
    const calories = Math.round(
      num('energy-kcal_serving') > 0 ? num('energy-kcal_serving') : kcal100 * scale
    );
    const protein = Math.round(
      num('proteins_serving') > 0 ? num('proteins_serving') : p100 * scale
    );
    const carbs = Math.round(
      num('carbohydrates_serving') > 0 ? num('carbohydrates_serving') : c100 * scale
    );
    const fat = Math.round(
      num('fat_serving') > 0 ? num('fat_serving') : f100 * scale
    );

    res.json({
      found: true,
      product: {
        barcode: cleanCode,
        verified: false,
        name: rawName.slice(0, 120),
        brand: (p.brands || 'Packaged Food').split(',')[0].trim().slice(0, 100),
        servingLabel,
        servingGrams,
        calories,
        protein,
        carbs,
        fat,
        per100g: { calories: kcal100, protein: p100, carbs: c100, fat: f100 },
        householdMeasures:
          servingGrams !== 100
            ? [
                { label: servingLabel, grams: servingGrams },
                { label: '100 g', grams: 100 },
              ]
            : [{ label: '100 g', grams: 100 }],
      },
    });
  } catch (err) {
    console.warn('Open Food Facts lookup error:', err);
    res.json({ found: false, barcode: cleanCode });
  }
});

app.post('/api/ai/analyze-meal-photo', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { imageBase64, mimeType, mealSlot, scanMode } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      mealSlot?: string;
      scanMode?: 'food' | 'label';
    };

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      res.status(400).json({ error: 'Please provide an image to analyze.' });
      return;
    }

    const cleanMime = typeof mimeType === 'string' && mimeType.startsWith('image/')
      ? mimeType
      : 'image/jpeg';
    const base64Data = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    if (!base64Data || base64Data.length > 6_000_000) {
      res.status(400).json({ error: 'Image is empty or exceeds 4 MB limit.' });
      return;
    }

    const [limits, callerProfile] = await Promise.all([
      readAppLimitsWithCallerToken(req.headers.authorization),
      readCallerSafetyProfile(req.user?.uid || '', req.headers.authorization),
    ]);
    const quota = await enforceFreeAiQuota(
      req.user?.uid || '',
      req.headers.authorization,
      limits,
      callerProfile.isPro
    );
    if (!quota.allowed) {
      res.status(429).json({
        error: `Weekly free AI limit reached (${quota.limit}/week). Upgrade to Pro for unlimited scans.`,
      });
      return;
    }

    const ai = getGeminiClient();
    const model = 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: base64Data,
              },
            },
            {
              text:
                scanMode === 'label'
                  ? `Read this packaged food Nutrition Facts / Nutritional Information label carefully. Extract the product name (or "Packaged Food Label" if brand/name isn't visible), exact serving size (e.g., "30 g", "1 bar", "200 ml"), quantity 1, calories (kcal), protein (g), carbs (g), fat (g) for one serving, and place xPercent: 50, yPercent: 50. Return a single item in items and a concise mealSummary.`
                  : `Analyze this ${mealSlot || 'meal'} food photo (focus on Indian and global dishes). Identify each distinct food item on the plate/thali/bowl. For each item, estimate a realistic portion description (e.g., "150 g", "2 pieces", "1 katori"), integer quantity multiplier (usually 1 or 2), calories (kcal), protein (g), carbs (g), fat (g), and approximate xPercent (15-85) and yPercent (15-85) center location on the image so numbered markers match the plate.`,
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            mealSummary: { type: Type.STRING },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  servingLabel: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  calories: { type: Type.NUMBER },
                  protein: { type: Type.NUMBER },
                  carbs: { type: Type.NUMBER },
                  fat: { type: Type.NUMBER },
                  xPercent: { type: Type.NUMBER },
                  yPercent: { type: Type.NUMBER },
                },
                required: ['name', 'servingLabel', 'quantity', 'calories', 'protein', 'carbs', 'fat', 'xPercent', 'yPercent'],
              },
            },
          },
          required: ['mealSummary', 'items'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    if (!Array.isArray(parsed.items)) {
      res.status(502).json({ error: 'AI returned an unexpected format. Please try another photo.' });
      return;
    }

    const usage = { model, ...estimateGeminiCost(response.usageMetadata) };

    const mappedItems = parsed.items.slice(0, 12).map((item: Record<string, unknown>, idx: number) => {
      const rawName = String(item.name || `Food ${idx + 1}`).slice(0, 120);
      const match = matchFoodInCatalog(rawName, VERIFIED_INDIAN_FOODS);
      const isMatched = Boolean(match.food && match.confidence >= 0.7);
      return {
        id: `ai-${Date.now()}-${idx}`,
        name: rawName,
        servingLabel: String(item.servingLabel || '1 serving').slice(0, 60),
        quantity: Math.max(1, Math.min(10, Math.round(Number(item.quantity) || 1))),
        calories: Math.max(0, Math.round(Number(item.calories) || 0)),
        protein: Math.max(0, Math.round(Number(item.protein) || 0)),
        carbs: Math.max(0, Math.round(Number(item.carbs) || 0)),
        fat: Math.max(0, Math.round(Number(item.fat) || 0)),
        xPercent: Math.max(12, Math.min(88, Math.round(Number(item.xPercent) || 25 + idx * 15))),
        yPercent: Math.max(12, Math.min(88, Math.round(Number(item.yPercent) || 30 + (idx % 2) * 28))),
        ...(match.food ? { matchedFoodId: match.food.id, matchedFoodName: match.food.name } : {}),
        isEstimate: !isMatched,
      };
    });

    const unmatchedFoods = mappedItems
      .filter((it: { matchedFoodId?: string; name: string }) => !it.matchedFoodId)
      .map((it: { name: string }) => it.name)
      .slice(0, 20);

    res.json({
      mealSummary: String(parsed.mealSummary || 'Analyzed meal'),
      items: mappedItems,
      unmatchedFoods,
      usage,
      limits,
    });
  } catch (error) {
    console.error('AI meal photo error:', error);
    const message = error instanceof Error ? error.message : 'Failed to analyze meal photo.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/ai/import-plan', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { rawText, fileBase64, mimeType, planType } = req.body as {
      rawText?: string;
      fileBase64?: string;
      mimeType?: string;
      planType?: 'auto' | 'diet' | 'workout';
    };

    if ((!rawText || !rawText.trim()) && !fileBase64) {
      res.status(400).json({ error: 'Paste a plan text or upload a file to import.' });
      return;
    }

    const ai = getGeminiClient();
    const parts: Array<Record<string, unknown>> = [];

    if (fileBase64 && typeof fileBase64 === 'string') {
      const base64Data = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
      const cleanMime = typeof mimeType === 'string' && mimeType.length > 0 ? mimeType : 'application/pdf';
      parts.push({
        inlineData: {
          mimeType: cleanMime,
          data: base64Data,
        },
      });
    }

    parts.push({
      text: `Convert the provided fitness/nutrition coach plan into a clean, structured editable Calotrix plan (${planType === 'workout' ? 'workout plan' : planType === 'diet' ? 'diet plan' : 'auto-detect diet or workout'}).
If quantities are vague (like "1 bowl", "some paneer", "a handful", "less oil"), set isUncertain: true and explain briefly in uncertainReason (e.g. "Check bowl size", "Check paneer weight").
${rawText ? `\nPlan text:\n${rawText.slice(0, 12000)}` : ''}`,
    });

    const limits = await readAppLimitsWithCallerToken(req.headers.authorization);
    const model = 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedType: { type: Type.STRING },
            title: { type: Type.STRING },
            targetKcal: { type: Type.NUMBER },
            meals: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slot: { type: Type.STRING },
                  timeLabel: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  calories: { type: Type.NUMBER },
                  protein: { type: Type.NUMBER },
                  carbs: { type: Type.NUMBER },
                  fat: { type: Type.NUMBER },
                  isUncertain: { type: Type.BOOLEAN },
                  uncertainReason: { type: Type.STRING },
                },
                required: ['slot', 'timeLabel', 'summary', 'calories', 'protein', 'carbs', 'fat', 'isUncertain'],
              },
            },
            workoutDays: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dayLabel: { type: Type.STRING },
                  focus: { type: Type.STRING },
                  durationMin: { type: Type.NUMBER },
                  exercises: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        sets: { type: Type.NUMBER },
                        reps: { type: Type.STRING },
                        restSec: { type: Type.NUMBER },
                        isUncertain: { type: Type.BOOLEAN },
                        uncertainReason: { type: Type.STRING },
                      },
                      required: ['name', 'sets', 'reps', 'restSec', 'isUncertain'],
                    },
                  },
                },
                required: ['dayLabel', 'focus', 'durationMin', 'exercises'],
              },
            },
          },
          required: ['detectedType', 'title', 'meals', 'workoutDays'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    const usage = { model, ...estimateGeminiCost(response.usageMetadata) };
    res.json({
      detectedType: parsed.detectedType === 'workout' ? 'workout' : 'diet',
      title: String(parsed.title || 'Imported Coach Plan').slice(0, 140),
      targetKcal: Math.max(1200, Math.round(Number(parsed.targetKcal) || 2000)),
      meals: Array.isArray(parsed.meals) ? parsed.meals : [],
      workoutDays: Array.isArray(parsed.workoutDays) ? parsed.workoutDays : [],
      usage,
      limits,
    });
  } catch (error) {
    console.error('AI import plan error:', error);
    const message = error instanceof Error ? error.message : 'Failed to parse plan.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/ai/weekly-summary', requireAuth, async (req: AuthRequest, res) => {
  const uid = req.user?.uid || 'anon';
  const rate = checkUserRateLimit(`weekly_ai:${uid}`, 10, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Please wait ${rate.retryAfterSec}s before requesting another weekly summary.`,
    });
    return;
  }

  try {
    const body = (req.body || {}) as {
      weekStart?: string;
      weekEnd?: string;
      goal?: string;
      calorieTarget?: number;
      proteinTarget?: number;
      avgCalories?: number;
      avgProtein?: number;
      workoutsCompleted?: number;
      foodDaysLogged?: number;
      proteinHitDays?: number;
      latestWeightKg?: number;
      weightDeltaKg?: number;
      checkInNotes?: string;
    };

    const weekStart = String(body.weekStart || '').slice(0, 20);
    const weekEnd = String(body.weekEnd || '').slice(0, 20);
    const [limits, callerProfile] = await Promise.all([
      readAppLimitsWithCallerToken(req.headers.authorization),
      readCallerSafetyProfile(uid, req.headers.authorization),
    ]);

    const quota = await enforceFreeAiQuota(
      uid,
      req.headers.authorization,
      limits,
      callerProfile.isPro
    );
    if (!quota.allowed) {
      res.status(429).json({
        error: `Weekly free AI limit reached (${quota.limit}/week). Upgrade to Pro for unlimited weekly summaries.`,
      });
      return;
    }

    const currentYear = new Date().getFullYear();
    const age = callerProfile.birthYear ? currentYear - callerProfile.birthYear : null;
    const isMinor = age !== null && age < 18;
    const baseFloor = SAFETY_CALORIE_FLOORS[callerProfile.sex] ?? SAFETY_CALORIE_FLOORS.other;
    const calorieFloorApplied = isMinor ? Math.max(baseFloor, 1600) : baseFloor;
    const requestedCalTarget = Math.round(
      Number(body.calorieTarget) || callerProfile.calorieTarget || 2000
    );
    const safeCalorieTarget = Math.max(calorieFloorApplied, requestedCalTarget);

    const ai = getGeminiClient();
    const model = 'gemini-4-hydrogen';

    const safetyRules = isMinor
      ? `IMPORTANT SAFETY RULES (UNDER-18 USER):
- Do NOT suggest weight loss, calorie deficits, skipping meals, fasting, or targets below ${calorieFloorApplied} kcal/day.
- Focus exclusively on balanced nutrition, adequate protein, energy for sports/growth, and regular meal habits.
- Never make medical claims, diagnose conditions, or prescribe supplements/medications.`
      : `IMPORTANT SAFETY RULES:
- Never suggest targets below the low-calorie warning threshold of ${calorieFloorApplied} kcal/day (note: this threshold is a warning guardrail, not a guaranteed safe minimum) or rapid/extreme weight loss.
- Never make medical claims, diagnose any health condition, or recommend prescription drugs/supplements.
- Keep recommendations general-wellness only ("AI-generated, not medical advice").`;

    const prompt = `You are a concise, practical Indian fitness & nutrition progress summarizer.
${safetyRules}

Summarize this user's last 7 days (${weekStart} to ${weekEnd}) honestly and constructively:
- Goal: ${isMinor && body.goal === 'lose_fat' ? 'healthy strength & energy (under-18 deficit blocked)' : String(body.goal || 'fitness').slice(0, 40)}
- Calorie target: ${safeCalorieTarget} kcal/day (low-calorie warning threshold: ${calorieFloorApplied} kcal/day), ${Math.round(Number(body.proteinTarget) || 120)}g protein/day
- 7-day averages (logged days): ${Math.round(Number(body.avgCalories) || 0)} kcal/day, ${Math.round(Number(body.avgProtein) || 0)}g protein/day
- Food logged on ${Math.round(Number(body.foodDaysLogged) || 0)}/7 days; protein goal hit on ${Math.round(Number(body.proteinHitDays) || 0)}/7 days
- Workouts completed: ${Math.round(Number(body.workoutsCompleted) || 0)}
- Latest weight: ${body.latestWeightKg ?? 'not logged'} kg (change: ${body.weightDeltaKg ?? 0} kg)
- Client check-in note: ${String(body.checkInNotes || 'None').slice(0, 400)}

Return JSON with:
1) summary: 2-3 clear sentences reviewing consistency and nutrition habits without medical claims.
2) wins: 2-3 short specific wins based only on the numbers above.
3) focusAreas: 2 practical improvements for next week (e.g. protein swaps like paneer/eggs/dal/curd, or logging consistency; never below ${calorieFloorApplied} kcal/day).
4) coachTip: 1 crisp check-in question or habit action for the coming week.`;

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            wins: { type: Type.ARRAY, items: { type: Type.STRING } },
            focusAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
            coachTip: { type: Type.STRING },
          },
          required: ['summary', 'wins', 'focusAreas', 'coachTip'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}') as {
      summary?: string;
      wins?: string[];
      focusAreas?: string[];
      coachTip?: string;
    };
    const usage = { model, ...estimateGeminiCost(response.usageMetadata) };

    res.json({
      isAiGenerated: true,
      disclaimer: 'AI-generated, not medical advice',
      calorieFloorApplied,
      isMinor,
      weekStart,
      weekEnd,
      summary: String(parsed.summary || 'Weekly metrics summarized.').slice(0, 800),
      wins: Array.isArray(parsed.wins) ? parsed.wins.slice(0, 4).map((s) => String(s).slice(0, 200)) : [],
      focusAreas: Array.isArray(parsed.focusAreas)
        ? parsed.focusAreas.slice(0, 4).map((s) => String(s).slice(0, 200))
        : [],
      coachTip: String(parsed.coachTip || '').slice(0, 300),
      generatedAt: new Date().toISOString(),
      usage,
      limits,
    });
  } catch (error) {
    console.error('AI weekly summary error:', error);
    const message = error instanceof Error ? error.message : 'Failed to generate weekly summary.';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    // TEMPORARY DEV HOSTING: serves re-encoded 720p demo loops without bundling into dist/
    app.use(
      '/__dev-clips',
      express.static(path.resolve(__dirname, 'dev-media/exercises'), {
        maxAge: '1d',
        fallthrough: false,
      })
    );
    app.use(
      '/__dev-clips',
      (
        _err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(404).json({ error: 'Exercise clip not found in temporary dev media directory.' });
      }
    );
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
          'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
        );
        res.type('application/javascript').send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Calotrix server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
