import crypto from 'node:crypto';
import type { AppLimitsConfig, UserProfile } from '../../src/types/calotrix.ts';
import {
  commitFirestoreWritesRest,
  fetchFirestoreDocRest,
  firestoreDocResourceName,
  parseFirestoreBool,
  parseFirestoreString,
  parseFirestoreTimestampIso,
} from '../config/firebaseRest.ts';

export type BillingPlanId = 'yearly' | 'monthly';

export interface BillingPlanDefinition {
  id: BillingPlanId;
  name: string;
  amountInr: number;
  amountPaise: number;
  periodDays: number;
  trialDays: number;
  currency: 'INR';
  savingsLabel: string;
}

export const PRO_PLANS: Record<BillingPlanId, BillingPlanDefinition> = {
  yearly: {
    id: 'yearly',
    name: 'Calotrix Pro Annual',
    amountInr: 2999,
    amountPaise: 299900,
    periodDays: 365,
    trialDays: 7,
    currency: 'INR',
    savingsLabel: 'SAVE 37%',
  },
  monthly: {
    id: 'monthly',
    name: 'Calotrix Pro Monthly',
    amountInr: 399,
    amountPaise: 39900,
    periodDays: 30,
    trialDays: 7,
    currency: 'INR',
    savingsLabel: 'FLEXIBLE',
  },
};

export interface EvaluatedEntitlements {
  isPro: boolean;
  proPlan: 'free' | 'monthly' | 'yearly';
  proPlanSource?: string;
  trialActive: boolean;
  trialExpired: boolean;
  trialUsed: boolean;
  trialExpiresAtIso: string | null;
  canUseAiScan: boolean;
  hasFullHistory: boolean;
  canCreatePlans: boolean;
  gatewayConfigured: boolean;
}

function toIsoStringOrNull(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === 'object') {
    const rec = raw as { seconds?: number; _seconds?: number; toDate?: () => Date };
    if (typeof rec.toDate === 'function') {
      const d = rec.toDate();
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const sec = typeof rec.seconds === 'number' ? rec.seconds : rec._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return null;
}

export function isPaymentGatewayConfigured(): boolean {
  return Boolean(
    process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim()
  );
}

export function evaluateEntitlements(params: {
  profile?: Partial<UserProfile> | null;
  limits?: AppLimitsConfig | null;
  hasActiveTrainer?: boolean;
  nowMs?: number;
}): EvaluatedEntitlements {
  const nowMs = params.nowMs ?? Date.now();
  const profile = params.profile;
  const limits = params.limits;
  const trialUsed = profile?.proTrialUsed === true;
  const trialExpiresAtIso = toIsoStringOrNull(profile?.proTrialExpiresAt);
  const trialExpiresMs = trialExpiresAtIso ? Date.parse(trialExpiresAtIso) : Number.NaN;
  const hasVerifiedPayment = Boolean(profile?.proPaymentRef && profile.proPaymentRef.trim().length > 4);
  const isAdminGrant = profile?.proPlanSource === 'admin';
  const isTrialSource =
    profile?.proPlanSource === 'trial' || (trialUsed && !hasVerifiedPayment && !isAdminGrant);

  const trialActive = Boolean(
    profile?.isPro === true &&
      isTrialSource &&
      Number.isFinite(trialExpiresMs) &&
      trialExpiresMs > nowMs
  );
  const trialExpired = Boolean(
    isTrialSource && Number.isFinite(trialExpiresMs) && trialExpiresMs <= nowMs
  );

  const effectiveIsPro = Boolean(
    profile?.isPro === true &&
      (hasVerifiedPayment ||
        isAdminGrant ||
        trialActive ||
        (!isTrialSource && !Number.isFinite(trialExpiresMs)))
  );

  // Connected clients always retain full plan creation / trainer-managed workflows per Calotrix pricing
  const freeScansUnlimited =
    limits?.freeAiScansPerWeek === null || limits?.freeAiScansPerWeek === undefined;
  const freeHistoryUnlimited =
    limits?.freeHistoryDays === null || limits?.freeHistoryDays === undefined;
  const freePlansUnlimited =
    limits?.freePlanCount === null || limits?.freePlanCount === undefined;

  return {
    isPro: effectiveIsPro,
    proPlan: effectiveIsPro ? profile?.proPlan || 'monthly' : 'free',
    ...(profile?.proPlanSource ? { proPlanSource: profile.proPlanSource } : {}),
    trialActive,
    trialExpired,
    trialUsed,
    trialExpiresAtIso,
    canUseAiScan: effectiveIsPro || freeScansUnlimited || Boolean(params.hasActiveTrainer),
    hasFullHistory: effectiveIsPro || freeHistoryUnlimited,
    canCreatePlans: effectiveIsPro || freePlansUnlimited || Boolean(params.hasActiveTrainer),
    gatewayConfigured: isPaymentGatewayConfigured(),
  };
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  const orderId = params.orderId.trim();
  const paymentId = params.paymentId.trim();
  const signature = params.signature.trim();
  const secret = params.secret.trim();
  if (!orderId || !paymentId || !signature || !secret) return false;

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  const secret = params.webhookSecret.trim();
  const provided = params.signatureHeader.trim();
  if (!secret || !provided || !params.rawBody) return false;

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export async function readBillingStatusFromRest(uid: string, authHeader?: string) {
  if (!uid || !authHeader) {
    return {
      found: false,
      entitlements: evaluateEntitlements({}),
    };
  }
  const userDoc = await fetchFirestoreDocRest('users', uid, authHeader).catch(() => ({
    exists: false,
    fields: {} as Record<string, Record<string, unknown>>,
  }));
  if (!userDoc.exists) {
    return {
      found: false,
      entitlements: evaluateEntitlements({}),
    };
  }

  const f = userDoc.fields;
  const profile: Partial<UserProfile> = {
    uid,
    isPro: parseFirestoreBool(f.isPro) === true,
    proPlan: (parseFirestoreString(f.proPlan) as UserProfile['proPlan']) || 'free',
    proTrialUsed: parseFirestoreBool(f.proTrialUsed) === true,
    proTrialExpiresAt: parseFirestoreTimestampIso(f.proTrialExpiresAt) || undefined,
    proPaymentRef: parseFirestoreString(f.proPaymentRef) || undefined,
    proPlanSource: (parseFirestoreString(f.proPlanSource) as UserProfile['proPlanSource']) || undefined,
    activeTrainerId: parseFirestoreString(f.activeTrainerId) || undefined,
  };

  return {
    found: true,
    entitlements: evaluateEntitlements({
      profile,
      hasActiveTrainer: Boolean(profile.activeTrainerId),
    }),
  };
}

export async function startServerVerifiedTrial(params: {
  uid: string;
  authHeader?: string;
  planId?: string;
  now?: Date;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const planId: BillingPlanId = params.planId === 'monthly' ? 'monthly' : 'yearly';
  if (!params.authHeader) {
    return { statusCode: 401, body: { error: 'Authentication required.' } };
  }

  const current = await readBillingStatusFromRest(params.uid, params.authHeader);
  if (!current.found) {
    return {
      statusCode: 404,
      body: { error: 'Complete account onboarding before starting a trial.' },
    };
  }
  if (current.entitlements.isPro && !current.entitlements.trialActive) {
    return {
      statusCode: 409,
      body: { error: 'An active Pro subscription is already enabled on this account.' },
    };
  }
  if (current.entitlements.trialUsed) {
    return {
      statusCode: 409,
      body: {
        error: 'The 7-day free trial has already been used on this account.',
        code: 'trial_already_used',
        entitlements: current.entitlements,
      },
    };
  }

  const now = params.now || new Date();
  const expiresIso = new Date(now.getTime() + PRO_PLANS[planId].trialDays * 24 * 60 * 60 * 1000).toISOString();

  const commitRes = await commitFirestoreWritesRest(
    [
      {
        update: {
          name: firestoreDocResourceName(`users/${params.uid}`),
          fields: {
            isPro: { booleanValue: true },
            proPlan: { stringValue: planId },
            proTrialUsed: { booleanValue: true },
            proTrialExpiresAt: { timestampValue: expiresIso },
            proPlanSource: { stringValue: 'trial' },
          },
        },
        updateMask: {
          fieldPaths: ['isPro', 'proPlan', 'proTrialUsed', 'proTrialExpiresAt', 'proPlanSource', 'updatedAt'],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    params.authHeader
  );

  if (!commitRes.ok) {
    return {
      statusCode: 403,
      body: {
        error: 'Could not activate 7-day trial under security policy.',
        details: commitRes.errorText?.slice(0, 200),
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      plan: PRO_PLANS[planId],
      trialExpiresAt: expiresIso,
      entitlements: evaluateEntitlements({
        profile: {
          uid: params.uid,
          isPro: true,
          proPlan: planId,
          proTrialUsed: true,
          proTrialExpiresAt: expiresIso,
          proPlanSource: 'trial',
        },
      }),
    },
  };
}

export async function createServerBillingOrder(params: {
  uid: string;
  planId?: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const planId: BillingPlanId = params.planId === 'monthly' ? 'monthly' : 'yearly';
  const plan = PRO_PLANS[planId];

  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return {
      statusCode: 503,
      body: {
        ok: false,
        configured: false,
        code: 'payment_gateway_unconfigured',
        error:
          'Live payment gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on this environment.',
        plan,
      },
    };
  }

  const receipt = `calotrix_${params.uid.slice(0, 12)}_${Date.now()}`.slice(0, 40);
  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const orderRes = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: plan.amountPaise,
      currency: plan.currency,
      receipt,
      notes: {
        uid: params.uid,
        planId: plan.id,
      },
    }),
  });

  if (!orderRes.ok) {
    const errText = await orderRes.text().catch(() => '');
    return {
      statusCode: 502,
      body: {
        ok: false,
        error: 'Payment gateway could not initialize checkout order.',
        details: errText.slice(0, 200),
      },
    };
  }

  const orderJson = (await orderRes.json()) as {
    id: string;
    amount: number;
    currency: string;
    receipt: string;
  };
  return {
    statusCode: 200,
    body: {
      ok: true,
      configured: true,
      keyId,
      orderId: orderJson.id,
      amountPaise: orderJson.amount,
      amountInr: plan.amountInr,
      currency: orderJson.currency,
      plan,
    },
  };
}

export async function verifyBillingPayment(params: {
  uid: string;
  planId?: string;
  orderId?: string;
  paymentId?: string;
  signature?: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keySecret) {
    return {
      statusCode: 503,
      body: {
        ok: false,
        verified: false,
        code: 'payment_gateway_unconfigured',
        error: 'Live payment verification requires RAZORPAY_KEY_SECRET configured on the server.',
      },
    };
  }

  const planId: BillingPlanId = params.planId === 'monthly' ? 'monthly' : 'yearly';
  const orderId = (params.orderId || '').trim();
  const paymentId = (params.paymentId || '').trim();
  const signature = (params.signature || '').trim();

  if (!orderId || !paymentId || !signature) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        verified: false,
        error: 'orderId, paymentId, and payment signature are required.',
      },
    };
  }

  const valid = verifyRazorpayPaymentSignature({
    orderId,
    paymentId,
    signature,
    secret: keySecret,
  });

  if (!valid) {
    return {
      statusCode: 403,
      body: {
        ok: false,
        verified: false,
        code: 'invalid_payment_signature',
        error: 'Payment signature verification failed. Entitlement not granted.',
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      verified: true,
      uid: params.uid,
      plan: PRO_PLANS[planId],
      paymentRef: paymentId,
      orderId,
      verifiedAt: new Date().toISOString(),
    },
  };
}

export async function processRazorpayWebhookEvent(params: {
  rawBody: string;
  signatureHeader?: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
  if (!webhookSecret) {
    return {
      statusCode: 503,
      body: {
        ok: false,
        code: 'webhook_secret_unconfigured',
        error: 'RAZORPAY_WEBHOOK_SECRET is not configured on the server.',
      },
    };
  }
  const sig = (params.signatureHeader || '').trim();
  const valid = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: sig,
    webhookSecret,
  });
  if (!valid) {
    return {
      statusCode: 403,
      body: {
        ok: false,
        code: 'invalid_webhook_signature',
        error: 'Invalid Razorpay webhook signature.',
      },
    };
  }

  let parsed: {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          amount?: number;
          currency?: string;
          status?: string;
          notes?: { uid?: string; planId?: string };
        };
      };
    };
  };
  try {
    parsed = JSON.parse(params.rawBody || '{}');
  } catch {
    return { statusCode: 400, body: { ok: false, error: 'Malformed webhook JSON payload.' } };
  }

  const eventName = typeof parsed.event === 'string' ? parsed.event : 'unknown';
  const paymentEntity = parsed.payload?.payment?.entity;
  const uid = typeof paymentEntity?.notes?.uid === 'string' ? paymentEntity.notes.uid.trim() : '';
  const planId: BillingPlanId = paymentEntity?.notes?.planId === 'monthly' ? 'monthly' : 'yearly';
  const paymentId = typeof paymentEntity?.id === 'string' ? paymentEntity.id.trim() : '';

  return {
    statusCode: 200,
    body: {
      ok: true,
      received: true,
      event: eventName,
      ...(uid ? { uid } : {}),
      ...(paymentId ? { paymentId } : {}),
      planId,
    },
  };
}
